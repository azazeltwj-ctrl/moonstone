import { esRequest } from './es/client.js'
import { insertHotThreadSnapshot, insertTaskSnapshot, listTaskSnapshots, querySeries } from './db.js'
import { findMetric } from './metrics-registry.js'
import { trayNotify } from './notifier.js'

/**
 * 运行时探针（04-设计 §4）：hot_threads 采样（自动+手动）、_tasks 视图、插件清单。
 * 自动触发由 alerts.js 在 CPU 过热时调用（probes 内部限流：每节点 5min 最多 1 次）。
 */
let connRef = null
let probeCid = null    // 当前连接的集群分区 id：probes 的观测表读写必须挂分区（多集群模型补漏）
const lastAutoTs = {}

export function setProbeConn(conn, cid) {
  connRef = conn
  probeCid = cid ?? null
  pluginsCache = null   // 换连接失效（插件清单按连接会话缓存）
}

/* ── 插件清单（B2）：_nodes/plugins 会话缓存，分词类识别 ── */
let pluginsCache = null
const CN_ANALYZERS = ['ik', 'hanlp', 'pinyin', 'stconvert', 'smartcn', 'thai', 'vietnamese', 'kuromoji', 'polish', 'icu', 'phonetic', 'lemmagen']

/** listPlugins(nodeName?)：返回 { nodes: {name: plugins[]}, analyzers: 集群去重分词器合集 }。
 *  插件行：{ name, component, version, desc, isAnalysis, tag }。tag=中文分词/内置分析 等。 */
export async function listPlugins() {
  if (pluginsCache) return pluginsCache
  const r = await esRequest({ ...connRef, method: 'GET', path: '/_nodes/plugins' })
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  const nodes = {}
  const analyzerSet = new Set()
  for (const [nodeId, info] of Object.entries(r.data.nodes || {})) {
    // 格式差异：ES 7.x 每节点=插件数组；ES 8/9 每节点=节点对象（name/plugins 字段）。以 name 作键。
    const list = Array.isArray(info) ? info : ((info && info.plugins) || [])
    const nodeName = (Array.isArray(info) ? nodeId : (info && info.name)) || nodeId
    nodes[nodeName] = list.map((p) => {
      const comp = (p.component || p.name || '').toLowerCase()
      const short = comp.replace(/^analysis-/, '')
      const isAnalysis = comp.startsWith('analysis-')
      const tag = isAnalysis ? (CN_ANALYZERS.includes(short) ? '中文分词' : '分析') : ''
      return {
        name: p.name || p.component,
        component: p.component || p.name,
        version: p.version || '',
        desc: (p.description || '').slice(0, 80),
        isAnalysis,
        tag,
        short
      }
    })
  }
  // 集群级分词器合集（B4 向导地基）：只收确定注册为全局 analyzer 的名字——
  // 插件 short 名本身不一定是 analyzer（ik/icu 只提供 tokenizer），盲加会导致 /_analyze 报错
  const ANALYZER_OF = {
    ik: ['ik_max_word', 'ik_smart'], icu: ['icu_tokenizer'], pinyin: ['pinyin'],
    stconvert: ['stconvert'], smartcn: ['smartcn'], hanlp: ['hanlp']
  }
  for (const list of Object.values(nodes)) {
    for (const p of list) {
      if (!p.isAnalysis) continue
      for (const a of ANALYZER_OF[p.short] || []) analyzerSet.add(a)
    }
  }
  // 内置 analyzer 永远可用（无 ik 的集群也能试分词）
  for (const a of ['standard', 'keyword']) analyzerSet.add(a)
  pluginsCache = { nodes, analyzers: [...analyzerSet].sort() }
  return pluginsCache
}

/** 节点名 → 插件列表（_nodes/plugins 的 key 是 uuid，需 info 映射） */
export async function nodePlugins(nodeName) {
  const all = await listPlugins()
  if (!nodeName) return all
  if (all.nodes[nodeName]) return { node: nodeName, plugins: all.nodes[nodeName], analyzers: all.analyzers }
  return { node: nodeName, plugins: [], analyzers: all.analyzers }
}

/** 栈帧 → 人话操作标签（按业务栈帧关键词，匹配顺序即优先级） */
const OP_TAGS = [
  { re: /action\.search|search\.internal|SearchService|SearchPhaseController|AbstractSearchAsyncAction|Lucene.*search|QueryPhase/i, label: '搜索请求' },
  { re: /action\.bulk|TransportShardBulkAction|InternalEngine\.index|DocumentsWriter|indexing|IndexShard.*apply|action\.update|action\.delete/i, label: '写入索引' },
  { re: /index\.merge|SegmentMerger|IndexWriter\.merge|MergePolicy|ConcurrentMergeScheduler/i, label: '段合并' },
  { re: /engine.*refresh|ReferenceManager|SegmentInfos|refreshNeeded/i, label: '索引刷新' },
  { re: /flush|Translog.*Snapshot|Lucene.*commit|fsync/i, label: '落盘/Flush' },
  { re: /indices\.recovery|PeerRecoveryTarget|RecoverySourceHandler|RestoreService/i, label: '分片恢复' },
  { re: /snapshot|SnapshotsService|BlobStoreRepository/i, label: '快照' },
  { re: /transport\.|netty|TcpTransport|OutboundHandler/i, label: '网络传输' },
  { re: /cluster\.service|PublishClusterState|ClusterApplier|gateway|NodeJoin/i, label: '集群状态' },
  { re: /monitor\.jvm|IndexingMemory|RetentionLease/i, label: '后台维护' }
]
const IDLE_RE = /Unsafe\.park|LockSupport|LinkedTransferQueue|ThreadPoolExecutor\.getTask|ArrayBlockingQueue\.take|Object\.wait/i

/** 从业务栈帧提取涉及的索引（IndexShard[[idx][n]] / indices[idx] 形态），最多 2 个 */
function extractIndices(frames) {
  const out = []
  for (const f of frames) {
    const re = /\[([A-Za-z0-9_.\-]{1,120})\]\[\d+\]/g
    let m
    while ((m = re.exec(f))) {
      if (!out.includes(m[1]) && !/^\d/.test(m[1])) out.push(m[1])
      if (out.length >= 2) return out
    }
  }
  return out
}

/** 线程栈 → 正在干什么（无业务帧视为空闲等待） */
function classifyThread(frames) {
  const biz = frames.filter((f) => /org\.elasticsearch\.|org\.apache\.lucene\./.test(f))
  if (!biz.length) return { label: frames.some((f) => IDLE_RE.test(f)) ? '空闲等待' : 'JVM 内部', indices: [] }
  for (const t of OP_TAGS) {
    if (biz.some((f) => t.re.test(f))) return { label: t.label, indices: extractIndices(biz) }
  }
  return { label: 'ES 内部操作', indices: extractIndices(biz) }
}

/** hot_threads 文本 → 结构化。兼容 ES 7.x 旧标题与 8/9 新标题（[cpu=a%, other=b%] 段）。
 *  每线程：占比/耗时/池/人话标签/涉及索引/快照共享率（n==m 视为持续活跃）+ 前 30 帧。 */
export function parseHotThreads(raw) {
  const nodes = []
  const segs = raw.split(/(?=::: \{)/)
  const TITLE_RE = /^\s*([\d.]+)%\s*(?:\[cpu=([\d.]+)%, other=([\d.]+)%\]\s*)?\(([\d.]+)(m?s) out of ([\d.msk ]+)\) cpu usage by thread '([^']*)'/g
  for (const seg of segs) {
    const nm = seg.match(/::: \{([^}]+)\}/)
    if (!nm) continue
    const node = nm[1].trim()
    const lines = seg.split('\n')
    const threads = []
    let cur = null
    for (const ln of lines) {
      TITLE_RE.lastIndex = 0
      const t = TITLE_RE.exec(ln)
      if (t) {
        const thread = t[7]
        const pool = (thread.match(/\][^\[]*\[([^\]]+)\]\[T#\d+\]$/) || [])[1] || (thread.startsWith('elasticsearch[') ? 'unknown' : 'jvm')
        cur = { pct: parseFloat(t[1]), cpuPct: t[2] != null ? parseFloat(t[2]) : null, otherPct: t[3] != null ? parseFloat(t[3]) : null, ms: parseFloat(t[4]), msUnit: t[5], interval: t[6].trim(), thread, pool, snapshots: null, label: '', indices: [], frames: [] }
        threads.push(cur)
        continue
      }
      if (!cur) continue
      const sm = ln.match(/^\s*(\d+)\/(\d+) snapshots sharing/)
      if (sm) { cur.snapshots = { shared: +sm[1], total: +sm[2] }; continue }
      if (threads.length > 1 && /^\s*[\d.]+%\s*(\[|\()/.test(ln)) { cur = null; continue }
      const frame = ln.trim()
      if (frame && !frame.startsWith('Hot threads') && cur.frames.length < 30) cur.frames.push(frame.replace(/^at\s+/, '').replace(/^[a-z0-9_.]+@[\d.]+\//, ''))
    }
    for (const t of threads) {
      const c = classifyThread(t.frames)
      t.label = c.label
      t.indices = c.indices
      t.persistent = t.snapshots ? t.snapshots.shared === t.snapshots.total : null
    }
    const byPool = {}
    for (const t of threads) byPool[t.pool] = Math.round(((byPool[t.pool] || 0) + t.pct) * 10) / 10
    nodes.push({
      node,
      threads,
      pools: Object.entries(byPool).sort((a, b) => b[1] - a[1]).map(([pool, pct]) => ({ pool, pct }))
    })
  }
  return { nodes }
}

/** 抓取 hot_threads（trigger: auto | manual；opts: threads/snapshots），落快照并返回结构化。
 *  ignore_idle_threads=false：空闲集群默认参数会过滤掉全部线程（实测仅剩 441B 头部），
 *  空闲线程也要进明细列表（标签"空闲等待"），否则空闲时抓热点一片空白。
 *  node 指定时用 /_nodes/{name}/hot_threads 只抓该节点（否则返回全集群所有节点段）。
 *  opts.meta（M4 钻取）合入 parsed_json.drillRef——不加速度列即与触发点关联。 */
export async function captureHotThreads(node, trigger, opts = {}) {
  const q = `?threads=${opts.threads || 10}&snapshots=${opts.snapshots || 5}&interval=${opts.interval || '500ms'}&ignore_idle_threads=false`
  const target = node && node !== '*' ? '/' + encodeURIComponent(node) : ''
  const r = await esRequest({ ...connRef, method: 'GET', path: '/_nodes' + target + '/hot_threads' + q })
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  const parsed = parseHotThreads(r.text)
  // probeCid 未就绪不落库：无归属分区时写 cluster_id=1 会污染首集群数据
  const id = probeCid == null ? null : insertHotThreadSnapshot(probeCid, {
    node: node || '*', ts: Date.now(), trigger, raw: r.text,
    parsed: JSON.stringify(opts.meta ? { ...parsed, drillRef: opts.meta } : parsed)
  })
  return { id, parsed }
}

/** 自动触发入口（alerts 调用）：CPU ≥70% 且该节点 5min 内未抓过 */
export function autoCaptureIfNeeded(nodeName, cpuPct) {
  if (cpuPct == null || cpuPct < 70) return
  const now = Date.now()
  if (lastAutoTs[nodeName] && now - lastAutoTs[nodeName] < 5 * 60000) return
  lastAutoTs[nodeName] = now
  captureHotThreads(nodeName, 'auto').catch(() => { /* 抓取失败不阻塞告警 */ })
}

/** 从 task description 提取目标索引 */
function extractIndex(desc) {
  if (!desc) return null
  const m = desc.match(/indices\[([^\]]+)\]/) || desc.match(/\[([^\][]{1,100})\]\[\d+\]/)
  return m ? m[1] : null
}

/** 运行中任务列表（running_time 倒序） */
export async function listTasks() {
  const r = await esRequest({
    ...connRef, method: 'GET',
    path: '/_tasks?detailed=true&actions=*search*,*write*,*bulk*,*forcemerge*,*flush*,*refresh*'
  })
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  const tasks = []
  for (const n of Object.values(r.data.nodes || {})) {
    for (const [taskId, t] of Object.entries(n.tasks || {})) {
      tasks.push({
        taskId,
        node: n.name,
        action: t.action,
        description: (t.description || '').slice(0, 160),
        index: extractIndex(t.description),
        runningMs: Math.round((t.running_time_in_nanos || 0) / 1e6),
        cancellable: t.cancellable !== false
      })
    }
  }
  tasks.sort((a, b) => b.runningMs - a.runningMs)
  if (probeCid != null) insertTaskSnapshot(probeCid, Date.now(), JSON.stringify(tasks.slice(0, 50)))
  return tasks
}

export async function cancelTask(taskId) {
  const r = await esRequest({ ...connRef, method: 'POST', path: `/_tasks/${encodeURIComponent(taskId)}/_cancel` })
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  trayNotify('任务已取消', taskId, 'info')
  return true
}

/** 任务账本（快照差分重建）：ES 原生无任务历史（/_tasks 纯内存态，.tasks 只存
 *  wait_for_completion=false 的异步结果且取走即删），「什么时间执行了什么」只能本地记账。
 *  按 taskId 聚合 task_snapshots：firstSeen/lastSeen/最终 runningMs（快照里是当次真实
 *  running_time，非估算）。诚实边界：只记 Moonstone 在线期间、运行 ≥1 个采样周期的任务，
 *  秒级任务不可见；「已结束」无法区分完成/取消（ES 不回传终态）。 */
export function taskLedger(spanMs) {
  const snaps = listTaskSnapshots(probeCid ?? 0, Date.now() - spanMs)   // ?? 0：未连接时空序列（0 不命中任何分区）
  const lastTs = snaps.length ? snaps[snaps.length - 1].ts : 0
  const byId = new Map()
  for (const s of snaps) {
    let list = []
    try { list = JSON.parse(s.tasks_json || '[]') } catch { continue }
    for (const t of list) {
      const prev = byId.get(t.taskId)
      if (!prev) {
        byId.set(t.taskId, { taskId: t.taskId, action: t.action || '', node: t.node || '', index: t.index || '', firstSeen: s.ts, lastSeen: s.ts, runningMs: t.runningMs || 0 })
      } else {
        prev.lastSeen = s.ts
        if ((t.runningMs || 0) > prev.runningMs) prev.runningMs = t.runningMs
      }
    }
  }
  const items = [...byId.values()].map((x) => ({
    ...x,
    // 出现在最新快照 = 最后一次采样窗口内仍在运行（若恰在窗口内结束会多挂一轮，采样粒度误差）
    state: lastTs && x.lastSeen >= lastTs ? 'running' : 'ended'
  }))
  items.sort((a, b) => b.lastSeen - a.lastSeen)
  return { items, snapshots: snaps.length, since: snaps.length ? snaps[0].ts : null }
}

/** 深度分析素材（深度分析卡 B1）：断路器 + 堆外 buffer_pools + 该节点持有索引的 per-index 维度字节 */
export async function analyzeNode(nodeName) {
  const [nodesR, statsR, shardsR] = await Promise.all([
    esRequest({ ...connRef, method: 'GET', path: '/_nodes/stats/jvm,breaker' }),
    esRequest({ ...connRef, method: 'GET', path: '/_stats?level=indices&forbid_closed_indices=true' }),
    esRequest({ ...connRef, method: 'GET', path: '/_cat/shards?format=json&h=index,node' })
  ])
  if (!nodesR.ok) throw new Error(nodesR.error || 'HTTP ' + nodesR.status)
  if (!statsR.ok) throw new Error(statsR.error || 'HTTP ' + statsR.status)

  // 按 name 匹配节点（stats.nodes 的 key 是 uuid）
  const entry = Object.values(nodesR.data.nodes || {}).find((n) => n.name === nodeName)
  if (!entry) return { found: false }

  const pick = (b) => (b ? {
    limit: b.limit_size_in_bytes ?? null,
    estimated: b.estimated_size_in_bytes ?? null
  } : null)
  const bp = entry.jvm && entry.jvm.buffer_pools ? entry.jvm.buffer_pools : {}
  const pool = (p) => (p ? { used: p.used_in_bytes ?? null, capacity: p.total_capacity_in_bytes ?? null, count: p.count ?? null } : null)

  // 该节点持有分片的索引集合（shardsR 按节点过滤；node 名是节点名）
  const owned = new Set()
  for (const s of (Array.isArray(shardsR.data) ? shardsR.data : [])) {
    if (s && s.node === nodeName) owned.add(s.index)
  }

  const indices = Object.entries((statsR.data && statsR.data.indices) || {})
    .filter(([idx]) => owned.has(idx))
    .map(([idx, s]) => {
      const tot = (s && s.total) || {}
      const segMem = (tot.segments && tot.segments.memory_in_bytes) ?? null
      return {
        index: idx,
        docs: (tot.docs && tot.docs.count) ?? null,
        store: (tot.store && tot.store.size_in_bytes) ?? null,
        segMem: segMem > 0 ? segMem : null,   // ES5+ 段内存记账已移除，该字段恒 0 → 视为不可得
        queryCache: (tot.query_cache && tot.query_cache.memory_size_in_bytes) ?? null,
        fielddata: (tot.fielddata && tot.fielddata.memory_size_in_bytes) ?? null,
        pressureCurrent: (tot.indexing_pressure && tot.indexing_pressure.memory && tot.indexing_pressure.memory.current && tot.indexing_pressure.memory.current.combined_size_in_bytes) ?? null
      }
    })
    .sort((a, b) => ((b.segMem || 0) + (b.queryCache || 0) + (b.fielddata || 0) + (b.pressureCurrent || 0)) - ((a.segMem || 0) + (a.queryCache || 0) + (a.fielddata || 0) + (a.pressureCurrent || 0)))
    .slice(0, 50)

  return {
    found: true,
    node: nodeName,
    breakers: {
      parent: pick(entry.breakers && entry.breakers.parent),
      request: pick(entry.breakers && entry.breakers.request),
      fielddata: pick(entry.breakers && entry.breakers.fielddata)
    },
    // ES9 三个对外池：direct / mapped / mapped - 'non-volatile memory'（非易失映射池常态为 0）
    bufferPools: { direct: pool(bp.direct), mapped: pool(bp.mapped), mappedNvm: pool(bp["mapped - 'non-volatile memory'"]) },
    indices,
    collectedAt: Date.now()
  }
}

/* ═══ M4 分析此刻：任意图上数据点 → 三段式钻取 ═══ */

/** 归因链映射（预设引导，非自由探索）：主指标异常时回看图要叠加的关联指标 */
const DRILL_CHAIN = {
  qps_search: ['threadpool_rejected_search', 'threadpool_queue_search', 'breaker_max_pct'],
  qps_index: ['threadpool_rejected_write', 'threadpool_queue_write', 'breaker_max_pct'],
  latency_query_ms: ['threadpool_rejected_search', 'breaker_max_pct'],
  latency_index_ms: ['threadpool_rejected_write', 'threadpool_queue_write', 'breaker_max_pct'],
  threadpool_rejected_write: ['threadpool_queue_write', 'breaker_max_pct'],
  threadpool_rejected_search: ['threadpool_queue_search', 'breaker_max_pct'],
  threadpool_rejected_merge: ['threadpool_queue_merge', 'breaker_max_pct'],
  threadpool_queue_write: ['threadpool_rejected_write', 'breaker_max_pct'],
  threadpool_queue_search: ['threadpool_rejected_search', 'breaker_max_pct'],
  breaker_max_pct: ['threadpool_rejected_write', 'gc_old_ratio'],
  cpu_percent: ['gc_old_ratio', 'breaker_max_pct'],
  heap_percent: ['gc_old_ratio', 'breaker_max_pct'],
  gc_old_ratio: ['breaker_max_pct', 'threadpool_rejected_write'],
  shards_unassigned: ['breaker_max_pct']
}

/** focus 节点的"此刻"轻量快照（analyzeNode 的 per-index 版太重，钻取只要池/断路器/段/GC/HTTP） */
export async function drillSnapshot(nodeName) {
  const r = await esRequest({ ...connRef, method: 'GET', path: '/_nodes/stats/jvm,breaker,thread_pool,http,indices' })
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  const entry = Object.values((r.data && r.data.nodes) || {}).find((n) => n.name === nodeName)
  if (!entry) return { found: false }
  const tp = entry.thread_pool || {}
  const pools = ['search', 'write', 'merge', 'generic', 'flush', 'management']
    .filter((p) => tp[p])
    .map((p) => ({ name: p, active: tp[p].active ?? 0, queue: tp[p].queue ?? 0, rejected: tp[p].rejected ?? 0 }))
  const breakers = Object.entries(entry.breakers || {})
    .map(([name, b]) => ({ name, estimated: b.estimated_size_in_bytes ?? null, limit: b.limit_size_in_bytes ?? null, pct: b.limit_size_in_bytes ? Math.round((b.estimated_size_in_bytes / b.limit_size_in_bytes) * 1000) / 10 : null }))
    .sort((a, b) => (b.pct || 0) - (a.pct || 0))
  const seg = (entry.indices && entry.indices.segments) || {}
  const gc = (entry.jvm && entry.jvm.gc && entry.jvm.gc.collectors) || {}
  const http = (entry.http && entry.http.http) || {}
  return {
    found: true,
    node: nodeName,
    threadPools: pools,
    breakers,
    segments: { count: seg.count ?? null, memoryBytes: seg.memory_in_bytes ?? null },
    gc: {
      oldCount: gc.old ? gc.old.collection_count : null, oldTimeMs: gc.old ? gc.old.collection_time_in_millis : null,
      youngCount: gc.young ? gc.young.collection_count : null, youngTimeMs: gc.young ? gc.young.collection_time_in_millis : null
    },
    http: { currentOpen: http.current_open ?? null },
    collectedAt: Date.now()
  }
}

/**
 * 分析此刻：任意图上数据点 → 回看 ±5min（主指标 + 归因链关联指标，时间轴 type:'time' 免对齐）+ 此刻快照。
 * node 传空（集群面板发起）时 focus 节点=CPU 最高节点（nodes 由 IPC 层从 collector 快照传入，避免 probes↔collector 环）。
 * hot_threads 无法回溯历史（ES 物理限制），只能抓当前——渲染端文案写死，抓取结果经 captureHotThreads meta 关联触发点。
 */
export async function analyzeAt({ node, metric, ts }, nodes = []) {
  const m = findMetric(metric)
  if (!m) throw new Error('未知指标：' + metric)
  const center = Number.isFinite(Number(ts)) ? Number(ts) : Date.now()
  const fromTs = center - 5 * 60000
  const spanMs = 5 * 60000

  // focus 先解析：显式节点优先，否则 CPU 最高节点（集群面板发起）
  const explicitNode = !!node
  const focus = node || [...nodes].sort((a, b) => (b.cpuPct || 0) - (a.cpuPct || 0))[0]?.name || null

  // scope 解析：'both' 键跟随发起侧——节点页钻取=该节点线，集群面板钻取=集群聚合线（scopeId=''）
  const seriesOf = (key) => {
    const sm = findMetric(key)
    if (!sm) return null
    let scope, scopeId
    if (sm.scope === 'node') { scope = 'node'; scopeId = focus }
    else if (sm.scope === 'cluster') { scope = 'cluster'; scopeId = '' }
    else if (explicitNode) { scope = 'node'; scopeId = focus }
    else { scope = 'cluster'; scopeId = '' }
    const r = querySeries(probeCid ?? 0, { scope, scopeId, metric: key }, spanMs, fromTs)
    return { key, label: sm.label, unit: sm.unit || '', scope, ts: r.ts, values: r.values }
  }

  const main = seriesOf(metric)
  const related = (DRILL_CHAIN[metric] || []).map(seriesOf).filter(Boolean)
  const snapshot = focus ? await drillSnapshot(focus).catch(() => ({ found: false })) : { found: false }

  return {
    metric, metricLabel: m.label, unit: m.unit || '',
    node: focus, chain: DRILL_CHAIN[metric] || [],
    window: { from: fromTs, to: center },
    main, related,
    snapshot,
    collectedAt: Date.now()
  }
}
