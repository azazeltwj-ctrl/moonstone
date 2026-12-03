import { esRequest } from './es/client.js'
import { insertSamples, rollupArchives, lastSampleTs } from './db.js'
import { evaluate, onSampleError, onSampleOk } from './alerts.js'
import { autoCaptureIfNeeded, listTasks } from './probes.js'
import { getSettings } from './settings.js'

/**
 * 采集调度与差分引擎（03-架构 §3.2 / 04-设计 §2、§5.1）：
 * - 独立 timer（默认 15s），失败退避 ×2 上限 5min，恢复回归正常节律
 * - 差分：completed/total 类累计值 Δ/Δt 得速率；计数回退（重启）丢弃该周期；断链重新起算
 * - 每周期一个事务批量写库
 */

const BASE_INTERVAL = 15000
const MAX_INTERVAL = 5 * 60000
const STATUS_NUM = { green: 0, yellow: 1, red: 2 }

let timer = null
let interval = BASE_INTERVAL
let running = false
let inflight = false
let clusterId = null
let connRef = null
let lastError = ''
let lastOkTs = null
let failStreak = 0
let latestSample = null   // 最近一轮采集快照（供告警引擎求值与 /metrics 端点）

let prevCluster = null   // { ts, query, indexing, mergeMs, refreshMs, flushMs }
let prevIndexTotals = null // { ts, totals: { idx: indexTotal } }
let procsCache = {}      // { nodeId: allocated_processors }
let prevProcCpu = {}     // { name: { ts, totalMs } }  process.cpu 差分（os.percent=-1 的兜底口径）
let prevTp = {}          // { name: { ts, rejected: { pool: 累计值 } } }  线程池拒绝差分（M1 注册表键）
let prevGc = {}          // { name: { ts, youngMs, oldMs } }  GC 停顿占比差分（ΔGC耗时/墙钟）

/* ── 节点指标独立采集（频率可设，与主周期解耦） ── */
let nodesTimer = null
let nodesIntervalMs = 10000
let latestNodes = []
let latestNodesTs = null
let nodesInflight = false

function req(path) {
  return esRequest({ ...connRef, method: 'GET', path, timeoutMs: 12000 })
}

function sumIndices(nodes) {
  let query = 0, indexing = 0, queryMs = 0, indexMs = 0, mergeMs = 0, refreshMs = 0, flushMs = 0
  for (const n of Object.values(nodes || {})) {
    const ind = n.indices || {}
    query += (ind.search && ind.search.query_total) || 0
    queryMs += (ind.search && ind.search.query_time_in_millis) || 0
    indexing += (ind.indexing && ind.indexing.index_total) || 0
    indexMs += (ind.indexing && ind.indexing.index_time_in_millis) || 0
    mergeMs += (ind.merges && ind.merges.total_time_in_millis) || 0
    refreshMs += (ind.refresh && ind.refresh.total_time_in_millis) || 0
    flushMs += (ind.flush && ind.flush.total_time_in_millis) || 0
  }
  return { query, indexing, queryMs, indexMs, mergeMs, refreshMs, flushMs }
}

function rate(cur, prev, dt) {
  if (cur < prev) return null                 // 计数回退（重启）丢弃该周期
  return Math.max(0, (cur - prev) / dt)
}

async function collectOnce() {
  const now = Date.now()
  const rows = []
  const rates = { qpsSearch: null, qpsIndex: null, merge: null, refresh: null, flush: null, latQ: null, latI: null }

  // ① 集群健康（离散状态转数值）
  const h = await req('/_cluster/health')
  if (!h.ok) throw new Error(h.error || ('HTTP ' + h.status))
  rows.push({ cluster_id: clusterId, ts: now, scope: 'cluster', scope_id: '', metric: 'health_status', value: STATUS_NUM[h.data.status] ?? null })
  // 未分配分片 gauge（M1 Shards & Queue 面板；主分片口径另有 unassigned_primary 供告警）
  rows.push({ cluster_id: clusterId, ts: now, scope: 'cluster', scope_id: '', metric: 'shards_unassigned', value: h.data.unassigned_shards ?? null })

  // ② 节点指标：独立采集（collectNodes），此处不再重复拉取

  // ③ 集群级差分（QPS / 延迟 / merge-refresh-flush 耗时速率）——自拉计数器，与节点采集解耦
  const nodesIdx = await req('/_nodes/stats/indices')
  if (nodesIdx.ok && nodesIdx.data && nodesIdx.data.nodes) {
    const sums = sumIndices(nodesIdx.data.nodes)
    if (prevCluster) {
      const dt = (now - prevCluster.ts) / 1000
      if (dt > 0 && sums.query >= prevCluster.query && sums.indexing >= prevCluster.indexing && sums.mergeMs >= prevCluster.mergeMs) {
        rates.qpsSearch = rate(sums.query, prevCluster.query, dt)
        rates.qpsIndex = rate(sums.indexing, prevCluster.indexing, dt)
        if (rates.qpsSearch != null) rows.push({ cluster_id: clusterId, ts: now, scope: 'cluster', scope_id: '', metric: 'qps_search', value: Math.round(rates.qpsSearch * 10) / 10 })
        if (rates.qpsIndex != null) rows.push({ cluster_id: clusterId, ts: now, scope: 'cluster', scope_id: '', metric: 'qps_index', value: Math.round(rates.qpsIndex * 10) / 10 })
        const dQ = sums.query - prevCluster.query
        const dI = sums.indexing - prevCluster.indexing
        if (dQ > 0) { rates.latQ = Math.round(((sums.queryMs - prevCluster.queryMs) / dQ) * 10) / 10; rows.push({ cluster_id: clusterId, ts: now, scope: 'cluster', scope_id: '', metric: 'latency_query_ms', value: rates.latQ }) }
        if (dI > 0) { rates.latI = Math.round(((sums.indexMs - prevCluster.indexMs) / dI) * 10) / 10; rows.push({ cluster_id: clusterId, ts: now, scope: 'cluster', scope_id: '', metric: 'latency_index_ms', value: rates.latI }) }
        rates.merge = rate(sums.mergeMs - prevCluster.mergeMs, 0, dt)
        rates.refresh = rate(sums.refreshMs - prevCluster.refreshMs, 0, dt)
        rates.flush = rate(sums.flushMs - prevCluster.flushMs, 0, dt)
        if (rates.merge != null && sums.mergeMs >= prevCluster.mergeMs) rows.push({ cluster_id: clusterId, ts: now, scope: 'cluster', scope_id: '', metric: 'merge_time_s', value: Math.round(rates.merge * 100) / 100 })
        if (rates.refresh != null && sums.refreshMs >= prevCluster.refreshMs) rows.push({ cluster_id: clusterId, ts: now, scope: 'cluster', scope_id: '', metric: 'refresh_time_s', value: Math.round(rates.refresh * 100) / 100 })
        if (rates.flush != null && sums.flushMs >= prevCluster.flushMs) rows.push({ cluster_id: clusterId, ts: now, scope: 'cluster', scope_id: '', metric: 'flush_time_s', value: Math.round(rates.flush * 100) / 100 })
      }
    }
    prevCluster = { ts: now, ...sums }
  }

  // ④ 索引写入速率（_stats per-index 计数器差分，只存活跃索引）
  const idxRates = {}
  const st = await req('/_stats/indexing?filter_path=indices.*.primaries.indexing')
  if (st.ok && st.data && st.data.indices) {
    const totals = {}
    for (const [idx, info] of Object.entries(st.data.indices)) {
      const it = info.primaries && info.primaries.indexing
      totals[idx] = it ? it.index_total : 0
    }
    if (prevIndexTotals) {
      const dt = (now - prevIndexTotals.ts) / 1000
      if (dt > 0) {
        for (const [idx, total] of Object.entries(totals)) {
          const prev = prevIndexTotals.totals[idx]
          if (prev == null || total < prev) { prevIndexTotals.totals[idx] = total; continue }
          const r = (total - prev) / dt
          if (r > 0) { idxRates[idx] = Math.round(r * 10) / 10; rows.push({ cluster_id: clusterId, ts: now, scope: 'index', scope_id: idx, metric: 'index_rate', value: idxRates[idx] }) }
        }
      }
    }
    prevIndexTotals = { ts: now, totals }
  }

  insertSamples(rows)
  lastOkTs = now
  lastError = ''

  // ⑤ 组装快照 → 异常原因分析 → 告警引擎求值 + CPU 过热自动抓取热点（04-设计 §3/§4.2）
  const unassigned = h.data.unassigned_shards || 0
  const unassignedPrimary = h.data.unassigned_primary_shards || 0
  const reasons = []
  if (h.data.status !== 'green') {
    if (unassigned > 0) {
      const nodeCount = (latestNodes || []).length
      reasons.push(unassignedPrimary > 0
        ? `${unassignedPrimary} 个主分片未分配——数据完整性受损，优先处理`
        : `${unassigned} 个副本分片未分配${nodeCount <= 1 ? '（单节点集群的副本无法分配到其他节点，集群降级为 yellow 属预期；如需 green 可将索引副本数临时置 0）' : '——常见原因：磁盘水位超限、节点离线或分配过滤器'}`)
    }
    const hot = [...latestNodes].sort((a, b) => (b.diskPct || 0) - (a.diskPct || 0))[0]
    if (hot && hot.diskPct >= 85) reasons.push(`节点 ${hot.name} 磁盘水位 ${hot.diskPct}% 超过高水位——ES 会停止分配新分片`)
  }
  latestSample = {
    ts: now,
    health: h.data,
    unassignedPrimary,
    unassigned,
    nodeCount: (latestNodes || []).length,
    reasons,
    nodes: latestNodes,
    rates,
    idxRates
  }
  try {
    evaluate(latestSample)
    for (const n of latestNodes) autoCaptureIfNeeded(n.name, n.cpuPct)
  } catch (e) {
    lastError = 'alerts: ' + e.message
  }
  return rows.length
}

function schedule() {
  if (timer) clearTimeout(timer)
  timer = setTimeout(async () => {
    if (!running) return
    if (!inflight) {
      inflight = true
      try {
        await collectOnce()
        failStreak = 0
        interval = BASE_INTERVAL
        onSampleOk()      // 采集恢复：解除告警挂起重新求值（否则 FIRING 永不 resolve）
      } catch (err) {
        lastError = err.message
        failStreak += 1
        interval = Math.min(BASE_INTERVAL * 2 ** failStreak, MAX_INTERVAL)   // 失败退避 ×2 上限 5min
        onSampleError()   // 数据中断：告警挂起（不误报恢复，04-设计 §3.4）
      } finally {
        inflight = false
      }
    }
    if (running) schedule()
  }, interval)
}

/** 节点指标独立采集：拉 stats+info，process CPU 差分兜底 os=-1，写库并缓存快照 */
async function collectNodes() {
  if (nodesInflight || !running) return
  nodesInflight = true
  try {
    const now = Date.now()
    // thread_pool/breaker 为 M1 新增段（拒绝/队列/断路器占比，注册表键 threadpool_*、breaker_max_pct）
    const nodes = await req('/_nodes/stats/os,jvm,fs,process,thread_pool,breaker')
    if (!nodes.ok || !nodes.data || !nodes.data.nodes) return
    const missing = Object.keys(nodes.data.nodes).filter((id) => procsCache[id] == null)
    if (missing.length) {
      // 每节点核数：_cluster/stats 的 nodes.os（ES 有效）优先，OpenSearch 该处为空 → 兜底 _nodes/info 的 os.allocated_processors
      const cst = await req('/_cluster/stats')
      const osInfo = cst.ok && cst.data && cst.data.nodes && cst.data.nodes.os
      const procsTotal = osInfo && (osInfo.allocated_processors || osInfo.available_processors)
      if (procsTotal) {
        for (const id of missing) procsCache[id] = procsTotal
      } else {
        const info = await req('/_nodes/os')
        if (info.ok && info.data && info.data.nodes) {
          for (const [id, n] of Object.entries(info.data.nodes)) {
            const c = n.os && (n.os.allocated_processors || n.os.available_processors)
            if (c) procsCache[id] = c
          }
        }
      }
    }
    const rows = []
    const snap = []
    const cluAgg = {   // cluster scope 聚合（注册表 scope:'both' 的另一半）：Σ 拒绝与队列、max 断路器
      rejected: {}, queue: {}, breakerMax: null
    }
    for (const [id, n] of Object.entries(nodes.data.nodes)) {
      const diskT = n.fs && n.fs.total ? n.fs.total.total_in_bytes : 0
      const diskF = n.fs && n.fs.total ? n.fs.total.available_in_bytes : 0
      const push = (metric, v) => { if (v != null) rows.push({ cluster_id: clusterId, ts: now, scope: 'node', scope_id: n.name, metric, value: v }) }
      const osPct = n.os && n.os.cpu && n.os.cpu.percent >= 0 ? n.os.cpu.percent : null
      let procPct = null
      const totalMs = n.process && n.process.cpu ? n.process.cpu.total_in_millis : null
      const procs = procsCache[id]
      if (totalMs != null && prevProcCpu[n.name] && procs) {
        const dtP = (now - prevProcCpu[n.name].ts) / 1000
        if (dtP > 0 && totalMs >= prevProcCpu[n.name].totalMs) {
          procPct = Math.min(100, Math.round(((totalMs - prevProcCpu[n.name].totalMs) / (dtP * procs * 10)) * 10) / 10)
        }
      }
      if (totalMs != null) prevProcCpu[n.name] = { ts: now, totalMs }
      const cpuPct = osPct != null ? osPct : procPct
      push('cpu_percent', cpuPct)
      push('heap_percent', n.jvm && n.jvm.mem ? n.jvm.mem.heap_used_percent : null)
      push('non_heap_bytes', n.jvm && n.jvm.mem ? n.jvm.mem.non_heap_used_in_bytes : null)
      push('disk_percent', diskT ? Math.round((1 - diskF / diskT) * 1000) / 10 : null)

      // ── M1 扩采集：线程池拒绝（差分）/队列（gauge）——重点池 search/write/merge ──
      const tp = n.thread_pool || {}
      const tpPrev = prevTp[n.name] || { ts: now, rejected: {} }
      const rejectedCur = {}
      const rejectedSnap = {}
      const queueSnap = {}
      for (const pool of ['search', 'write', 'merge']) {
        const p = tp[pool] || {}
        const rej = typeof p.rejected === 'number' ? p.rejected : null
        if (rej != null) {
          rejectedCur[pool] = rej
          const prev = tpPrev.rejected[pool]
          if (prev != null && rej >= prev) {
            const d = rej - prev
            rejectedSnap[pool] = d
            push(`threadpool_rejected_${pool}`, d)
            cluAgg.rejected[pool] = (cluAgg.rejected[pool] || 0) + d
          }
        }
        if (typeof p.queue === 'number') {
          queueSnap[pool] = p.queue
          push(`threadpool_queue_${pool}`, p.queue)
          cluAgg.queue[pool] = (cluAgg.queue[pool] || 0) + p.queue
        }
      }
      prevTp[n.name] = { ts: now, rejected: rejectedCur }

      // ── M1 扩采集：断路器最大占比（estimated/limit，各断路器取 max）──
      let breakerMax = null
      for (const b of Object.values(n.breakers || {})) {
        if (b && b.limit_size_in_bytes > 0 && typeof b.estimated_size_in_bytes === 'number') {
          const pct = Math.round((b.estimated_size_in_bytes / b.limit_size_in_bytes) * 1000) / 10
          if (pct > breakerMax) breakerMax = pct
        }
      }
      if (breakerMax != null) {
        push('breaker_max_pct', breakerMax)
        if (cluAgg.breakerMax == null || breakerMax > cluAgg.breakerMax) cluAgg.breakerMax = breakerMax
      }

      // ── M1 扩采集：GC 停顿占比（Δcollection_time/采集墙钟，jvm.gc.collectors 段）──
      const gcC = n.jvm && n.jvm.gc && n.jvm.gc.collectors ? n.jvm.gc.collectors : null
      const youngMs = gcC && gcC.young ? gcC.young.collection_time_in_millis : null
      const oldMs = gcC && gcC.old ? gcC.old.collection_time_in_millis : null
      const gcPrev = prevGc[n.name]
      let gcOldRatio = null, gcYoungRatio = null
      if (gcPrev) {
        const dtG = now - gcPrev.ts
        if (dtG > 0) {
          if (oldMs != null && oldMs >= gcPrev.oldMs) gcOldRatio = Math.round(((oldMs - gcPrev.oldMs) / dtG) * 1000) / 10
          if (youngMs != null && youngMs >= gcPrev.youngMs) gcYoungRatio = Math.round(((youngMs - gcPrev.youngMs) / dtG) * 1000) / 10
        }
      }
      prevGc[n.name] = { ts: now, youngMs: youngMs ?? 0, oldMs: oldMs ?? 0 }
      push('gc_old_ratio', gcOldRatio)
      push('gc_young_ratio', gcYoungRatio)

      snap.push({
        name: n.name,
        ip: n.ip || null,
        roles: Array.isArray(n.roles) ? n.roles : [],   // M1：_nodes/stats 节点头自带 roles（C2 角色展示）
        cpuPct,
        heapPct: n.jvm && n.jvm.mem ? n.jvm.mem.heap_used_percent : null,
        diskPct: diskT ? Math.round((1 - diskF / diskT) * 1000) / 10 : null,
        load1m: n.os && n.os.cpu && n.os.cpu.load_average && n.os.cpu.load_average['1m'] != null
          ? Math.round(n.os.cpu.load_average['1m'] * 100) / 100 : null,
        cores: procsCache[id] || null,
        heapUsedBytes: n.jvm && n.jvm.mem ? n.jvm.mem.heap_used_in_bytes : null,
        heapMaxBytes: n.jvm && n.jvm.mem ? n.jvm.mem.heap_max_in_bytes : null,
        nonHeapBytes: n.jvm && n.jvm.mem ? n.jvm.mem.non_heap_used_in_bytes : null,
        // 磁盘可用/总量（fs 段缺失时 diskT=0 视为无数据）
        diskAvailBytes: diskT ? diskF : null,
        diskTotalBytes: diskT || null,
        // M1 快照扩展（/metrics 端点与节点卡展示用）
        rejectedSearch: rejectedSnap.search ?? null,
        rejectedWrite: rejectedSnap.write ?? null,
        rejectedMerge: rejectedSnap.merge ?? null,
        queueSearch: queueSnap.search ?? null,
        queueWrite: queueSnap.write ?? null,
        queueMerge: queueSnap.merge ?? null,
        breakerMaxPct: breakerMax,
        gcOldRatio,
        gcYoungRatio
      })
    }
    // cluster scope 聚合行：与 node scope 同键不同 scope（注册表 scope:'both' 语义）
    for (const pool of ['search', 'write', 'merge']) {
      if (cluAgg.rejected[pool] != null) rows.push({ cluster_id: clusterId, ts: now, scope: 'cluster', scope_id: '', metric: `threadpool_rejected_${pool}`, value: cluAgg.rejected[pool] })
      if (cluAgg.queue[pool] != null) rows.push({ cluster_id: clusterId, ts: now, scope: 'cluster', scope_id: '', metric: `threadpool_queue_${pool}`, value: cluAgg.queue[pool] })
    }
    if (cluAgg.breakerMax != null) rows.push({ cluster_id: clusterId, ts: now, scope: 'cluster', scope_id: '', metric: 'breaker_max_pct', value: cluAgg.breakerMax })
    insertSamples(rows)
    // 节点顺序按名字固定排序（此前按 CPU 降序，CPU 变化导致节点卡在页面上乱串）
    latestNodes = snap.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
    latestNodesTs = now
  } catch (err) {
    lastError = err.message
  } finally {
    nodesInflight = false
  }
}

function scheduleNodes() {
  if (nodesTimer) clearTimeout(nodesTimer)
  nodesTimer = setTimeout(async () => {
    if (running) {
      await collectNodes()
      if (running) scheduleNodes()
    }
  }, nodesIntervalMs)
}

export function startNodesCollector(ms) {
  nodesIntervalMs = ms || nodesIntervalMs
  if (nodesTimer) clearTimeout(nodesTimer)
  collectNodes()
  nodesTimer = setInterval(() => {
    if (running) collectNodes()
  }, nodesIntervalMs)
}
export function setNodesInterval(ms) {
  nodesIntervalMs = ms
  if (ms <= 0) {   // 0=关闭节点资源采集，防 setInterval(0) 风暴
    if (nodesTimer) { clearTimeout(nodesTimer); clearInterval(nodesTimer); nodesTimer = null }
    return
  }
  if (running) startNodesCollector(ms)
}
export function getLatestNodes() {
  return { nodes: latestNodes, ts: latestNodesTs }
}
export function getLatestSample() {
  return latestSample
}

export function startCollector(cid, conn) {
  stopCollector()
  clusterId = cid
  connRef = conn
  running = true
  interval = BASE_INTERVAL
  prevCluster = null
  prevIndexTotals = null
  prevTp = {}
  prevGc = {}
  failStreak = 0
  schedule()
  startNodesCollector(nodesIntervalMs)
  startTaskSnapshots()
}

/* 权威任务快照节律（60s）：ES 原生无任务历史索引，任务账本（probes.taskLedger）全靠
   这份周期落库的 task_snapshots 差分重建——不依赖 UI 是否打开（渲染端的徽标轮询只是补充） */
let taskTimer = null
function startTaskSnapshots() {
  if (taskTimer) clearInterval(taskTimer)
  taskTimer = setInterval(() => { listTasks().catch(() => {}) }, 60e3)
}

export function stopCollector() {
  running = false
  if (timer) clearTimeout(timer)
  timer = null
  if (nodesTimer) clearTimeout(nodesTimer)
  nodesTimer = null
  if (taskTimer) clearInterval(taskTimer)
  taskTimer = null
  prevCluster = null
  prevIndexTotals = null
  prevProcCpu = {}
  prevTp = {}
  prevGc = {}
  latestNodes = []
  lastError = ''
}

export function collectorStatus() {
  return {
    running,
    interval,
    lastOkTs,
    lastError,
    failStreak,
    lastSampleTs: clusterId != null ? lastSampleTs(clusterId) : null
  }
}

/** 归档滚动定时（5 分钟增量，幂等）+ 启动即跑一次——1m 层尽快有数据，中长跨度即时可用；保留期随设置 */
let rollupTimer = null
export function startRollup() {
  rollupArchives(getSettings().retentionDays)
  if (!rollupTimer) rollupTimer = setInterval(() => rollupArchives(getSettings().retentionDays), 300e3)
}
export function stopRollup() {
  if (rollupTimer) clearInterval(rollupTimer)
  rollupTimer = null
}
