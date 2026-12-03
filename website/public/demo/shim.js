/**
 * Moonstone 在线体验 shim（官网 /demo 专用）：
 * - 在浏览器里实现 window.obsidian 全量 IPC 契约，让「真实渲染器产物」无需 Electron 即可运行；
 *   数据引擎复用 ./mock-cluster.js（与客户端 demo 同源，端点级内存模拟）
 * - 放置于渲染器 index.html 的 module script 之前（ESM 按文档序执行，保证先于应用引导）
 * - shape 来源：src/main/{db,collector,probes,settings,outbound,updater}.js 与 es/data.js 的返回形状；
 *   查询语义 v3（buildQuery 等）为冻结面——改动必须与 src/main/es/data.js 双边同步
 * - 诚实边界：只支持内置演示集群；真实集群连接仅客户端可用
 */
import { mockEsRequest } from './mock-cluster.js'

const DEMO_URL = 'http://demo.moonstone.local:9200'
const DEMO_UUID = 'demo-4d3m0-uuid-9f2a-7c1b-m00n5t0ne01'
const APP_VERSION = '0.1.0-alpha.1'

const DEMO_PROFILE = {
  clusterName: 'moonstone-demo',
  version: '9.1.0',
  adapter: 'v8',
  status: 'green',
  clusterUuid: DEMO_UUID,
  demo: true
}

const DEMO_ENTRY = {
  id: 1,
  name: 'moonstone-demo（内置演示）',
  url: DEMO_URL,
  authType: 'basic',
  username: 'demo',
  tlsMode: 'default',
  hasCredential: true,
  savedAt: Date.now() - 8 * 3600e3,
  clusterName: 'moonstone-demo',
  version: '9.1.0',
  adapter: 'v8',
  clusterUuid: DEMO_UUID
}

/* ── 指标注册表（与 src/main/metrics-registry.js 同步） ── */
const TP_POOLS = ['search', 'write', 'merge']
const poolMetrics = (kind, unit, zh, alert) => TP_POOLS.map((pool) => ({
  key: `threadpool_${kind}_${pool}`, scope: 'both', label: `${pool} ${zh}`, unit, kind, pool, alert
}))
const METRICS = [
  { key: 'qps_search', scope: 'cluster', label: 'Search Rate（查询速率）', unit: 'ops/s', kind: 'rate' },
  { key: 'qps_index', scope: 'cluster', label: 'Indexing Rate（写入速率）', unit: 'ops/s', kind: 'rate' },
  { key: 'latency_query_ms', scope: 'cluster', label: 'Query Latency（查询延迟·窗口均值）', unit: 'ms', kind: 'avg' },
  { key: 'latency_index_ms', scope: 'cluster', label: 'Index Latency（写入延迟·窗口均值）', unit: 'ms', kind: 'avg' },
  ...poolMetrics('rejected', '次/周期', 'Rejected（线程池拒绝）', { op: '>', threshold: 0, forCycles: 1 }),
  { key: 'shards_unassigned', scope: 'cluster', label: 'Unassigned Shards（未分配分片）', unit: '个', kind: 'gauge' },
  { key: 'shards_unassigned_primary', scope: 'cluster', label: 'Unassigned Primaries（未分配主分片）', unit: '个', kind: 'gauge', alert: { op: '>', threshold: 0, forCycles: 1 } },
  { key: 'threadpool_queue_write', scope: 'both', label: 'write Queue（写入队列积压）', unit: '个', kind: 'gauge' },
  { key: 'threadpool_queue_search', scope: 'both', label: 'search Queue（查询队列积压）', unit: '个', kind: 'gauge' },
  { key: 'threadpool_queue_merge', scope: 'both', label: 'merge Queue（合并队列积压）', unit: '个', kind: 'gauge' },
  { key: 'cpu_percent', scope: 'node', label: 'CPU（节点 CPU）', unit: '%', kind: 'gauge', alert: { op: '>', threshold: 90, forCycles: 2 } },
  { key: 'heap_percent', scope: 'node', label: 'Heap（堆内存使用率）', unit: '%', kind: 'gauge', alert: { op: '>', threshold: 85, forCycles: 2 } },
  { key: 'disk_percent', scope: 'node', label: 'Disk（磁盘使用率）', unit: '%', kind: 'gauge', alert: { op: '>', threshold: 85, forCycles: 1 } },
  { key: 'non_heap_bytes', scope: 'node', label: 'Non-Heap（堆外内存）', unit: 'bytes', kind: 'gauge' },
  { key: 'breaker_max_pct', scope: 'both', label: 'Breaker Max（断路器最大占比）', unit: '%', kind: 'gauge', alert: { op: '>', threshold: 80, forCycles: 2 } },
  { key: 'gc_old_ratio', scope: 'node', label: 'Old GC Pause（老年代停顿占比）', unit: '%', kind: 'gauge', remark: 'ΔGC耗时/采集墙钟，占比持续走高是堆压力先导' },
  { key: 'gc_young_ratio', scope: 'node', label: 'Young GC Pause（年轻代停顿占比）', unit: '%', kind: 'gauge' },
  { key: 'merge_time_s', scope: 'cluster', label: 'Merge Time（合并耗时）', unit: 's/s', kind: 'rate' },
  { key: 'refresh_time_s', scope: 'cluster', label: 'Refresh Time（刷新耗时）', unit: 's/s', kind: 'rate' },
  { key: 'flush_time_s', scope: 'cluster', label: 'Flush Time（落盘耗时）', unit: 's/s', kind: 'rate' },
  { key: 'health_status', scope: 'cluster', label: 'Health（集群健康 0绿/1黄/2红）', unit: '', kind: 'gauge', alert: { op: '>=', threshold: 1, forCycles: 2 } }
]

/* ── 时序合成：15s 步长，正弦基线 + 确定性噪声（同 key+scopeId 形态稳定，刷新不跳变） ── */
function hashStr(s) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}
function noise(seed, t) {
  // 确定性伪噪声：多正弦叠加，值域 -1..1
  const s = seed % 997
  return 0.6 * Math.sin(t / 43000 + s) + 0.3 * Math.sin(t / 11000 + s * 2.7) + 0.1 * Math.sin(t / 2300 + s * 5.1)
}
const WAVE_BASE = {
  qps_search: 96, qps_index: 62, latency_query_ms: 9, latency_index_ms: 14,
  threadpool_rejected_search: 0.4, threadpool_rejected_write: 0.3, threadpool_rejected_merge: 0.1,
  threadpool_queue_search: 1.2, threadpool_queue_write: 0.8, threadpool_queue_merge: 0.2,
  shards_unassigned: 0, shards_unassigned_primary: 0,
  cpu_percent: 13, heap_percent: 47, disk_percent: 58, non_heap_bytes: 440e6,
  breaker_max_pct: 14, gc_old_ratio: 2.4, gc_young_ratio: 6.2,
  merge_time_s: 3.2, refresh_time_s: 5.1, flush_time_s: 1.4, health_status: 0
}
function waveOf(key, scopeId, spanMs, fromTs, toTs) {
  const meta = METRICS.find((m) => m.key === key)
  const seed = hashStr(key + '|' + (scopeId || ''))
  const nodeOffset = scopeId ? (hashStr(scopeId) % 9) - 4 : 0
  const base = (WAVE_BASE[key] != null ? WAVE_BASE[key] : 20) + (meta && meta.scope === 'node' ? nodeOffset : 0)
  const amp = Math.max(base * 0.18, 0.6)
  const STEP = 15000
  const end = Number.isFinite(Number(toTs)) ? Number(toTs) : Date.now()
  const start = Number.isFinite(Number(fromTs)) ? Number(fromTs) : end - spanMs
  const ts = []
  const values = []
  const period = 8.5 * 60000 + (seed % 9) * 60000
  for (let t = Math.ceil(start / STEP) * STEP; t <= end; t += STEP) {
    const v = base + amp * Math.sin(t / period + (seed % 628) / 100) + noise(seed, t) * amp * 0.5
    const r = key === 'non_heap_bytes' ? Math.round(v) : Math.round(v * 100) / 100
    ts.push(t)
    values.push(Math.max(0, r))
  }
  return { ts, values }
}

/* ── 节点快照（与 collector.getLatestNodes 的行形状一致） ── */
const NODE_DEFS = [
  { name: 'es-demo-01', ip: '10.20.30.11', roles: ['master', 'data', 'ingest'], heapMax: 4 << 30, diskTotal: 512e9 },
  { name: 'es-demo-02', ip: '10.20.30.12', roles: ['data', 'ingest'], heapMax: 4 << 30, diskTotal: 512e9 },
  { name: 'es-demo-03', ip: '10.20.30.13', roles: ['master', 'data'], heapMax: 8 << 30, diskTotal: 512e9 }
]
const r1 = (v) => Math.round(v * 10) / 10
function nodeRow(def, now) {
  const seed = hashStr(def.name)
  const cpu = Math.max(2, Math.min(80, 13 + (seed % 7) - 3 + noise(seed, now) * 7))
  const heap = Math.max(28, Math.min(75, 47 + (seed % 9) - 4 + noise(seed + 7, now) * 5))
  const disk = Math.min(92, 58 + (seed % 5) - 2 + noise(seed + 13, now / 20) * 1.2)
  return {
    name: def.name,
    ip: def.ip,
    roles: def.roles,
    cpuPct: r1(cpu),
    heapPct: Math.round(heap),
    diskPct: r1(disk),
    load1m: r1(0.3 + cpu / 90),
    cores: 8,
    heapUsedBytes: Math.round(heap / 100 * def.heapMax),
    heapMaxBytes: def.heapMax,
    nonHeapBytes: 440e6 + (seed % 40) * 1e6,
    diskAvailBytes: Math.round(def.diskTotal * (1 - disk / 100)),
    diskTotalBytes: def.diskTotal,
    rejectedSearch: Math.max(0, Math.round(noise(seed + 3, now) * 2)),
    rejectedWrite: Math.max(0, Math.round(noise(seed + 5, now) * 2)),
    rejectedMerge: 0,
    queueSearch: Math.max(0, Math.round(noise(seed + 9, now) * 4)),
    queueWrite: Math.max(0, Math.round(noise(seed + 11, now) * 3)),
    queueMerge: 0,
    breakerMaxPct: r1(12 + noise(seed + 17, now) * 6),
    gcOldRatio: r1(Math.max(0.4, 2.4 + noise(seed + 19, now) * 1.8)),
    gcYoungRatio: r1(6.2 + noise(seed + 23, now) * 2)
  }
}
function nodeRows() {
  const now = Date.now()
  return NODE_DEFS.map((d) => nodeRow(d, now))
}

/* ── mock ES 传输（端点级内存模拟，与客户端 demo 引擎同源） ── */
async function es(req) {
  try {
    const r = await mockEsRequest({ url: DEMO_URL, ...req })
    return { ok: r.ok, status: r.status, costMs: r.costMs, data: r.data, text: r.text }
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

/* ── 数据查询语义 v3（与 src/main/es/data.js 双边同步——冻结面） ── */
const NUM_TYPES = new Set(['long', 'integer', 'short', 'byte', 'double', 'float', 'half_float', 'scaled_float', 'unsigned_long'])
const DATE_TYPES = new Set(['date', 'date_nanos'])
const BOOL_TYPES = new Set(['boolean'])
const TEXT_TYPES = new Set(['text', 'annotated_text', 'match_only_text'])
function kindOf(type) {
  if (NUM_TYPES.has(type)) return 'num'
  if (DATE_TYPES.has(type)) return 'date'
  if (BOOL_TYPES.has(type)) return 'bool'
  if (TEXT_TYPES.has(type)) return 'text'
  return 'kw'
}
const GROUP = { num: '数值', text: '文本', date: '日期', bool: '布尔', kw: '文本' }
const OK_NAME = /^[A-Za-z0-9_.@*-]+$/
const OK_FIELD = /^[A-Za-z0-9_.@]+$/
const PREFERRED_DATE = ['@timestamp', 'timestamp', 'time', '@ingested', 'ts']

function clauseKind(kinds, f) { return (kinds && kinds[f]) ? kindOf(String(kinds[f])) : null }
function nestedRoot(kinds, f) {
  if (!kinds || typeof kinds !== 'object') return null
  let cur = f
  for (;;) {
    const d = cur.lastIndexOf('.')
    if (d <= 0) return null
    cur = cur.slice(0, d)
    if (String(kinds[cur]) === 'nested') return cur
  }
}
function containsClause(f, v, kind) {
  if (kind === 'text') {
    return { bool: { minimum_should_match: 1, should: [
      { match: { [f]: v } },
      { wildcard: { [`${f}.keyword`]: { value: `*${v}*` } } }
    ] } }
  }
  if (kind === 'kw') return { wildcard: { [f]: { value: `*${v}*` } } }
  return { match: { [f]: v } }
}
function exactClause(f, v, kind) {
  if (kind === 'text') {
    return { bool: { minimum_should_match: 1, should: [
      { term: { [`${f}.keyword`]: v } },
      { term: { [f]: v } }
    ] } }
  }
  return { term: { [f]: v } }
}
const TERM_RE = /^([\w.@]+)(::|:)(.+)$/
function parseTerm(t, kinds) {
  const m = TERM_RE.exec(t)
  const f = m && m[1]
  if (!f || !OK_FIELD.test(f)) {
    throw new Error(`条件「${t}」不合语法：语义查询仅支持 字段:值（包含）/ 字段::值（等于）/ and / or；原生 DSL 请以 { 开头`)
  }
  const v = m[3].replace(/^"(.*)"$/, '$1')
  const kind = clauseKind(kinds, f)
  const q = m[2] === '::' ? exactClause(f, v, kind) : containsClause(f, v, kind)
  const root = nestedRoot(kinds, f)
  return root ? { __nested: root, q } : { q }
}
function wrapGroup(terms) {
  const out = []
  const slots = new Map()
  for (const t of terms) {
    if (!t.__nested) { out.push(t.q); continue }
    if (!slots.has(t.__nested)) { const s = { __slot: true, root: t.__nested, arr: [] }; slots.set(t.__nested, s); out.push(s) }
    slots.get(t.__nested).arr.push(t.q)
  }
  return out.map((x) => (x.__slot
    ? { nested: { path: x.root, query: x.arr.length === 1 ? x.arr[0] : { bool: { must: x.arr } } } }
    : x))
}
function parseDsl(s) {
  let dsl
  try { dsl = JSON.parse(s) } catch (e) {
    try { dsl = JSON.parse('{' + s + '}') } catch { throw new Error(`DSL 解析失败：${e.message}`) }
  }
  if (!dsl || typeof dsl !== 'object' || Array.isArray(dsl)) throw new Error('DSL 必须是 JSON 对象（query 主体），如 {"term":{"_id":"1"}}')
  if (JSON.stringify(dsl).length > 8192) throw new Error('DSL 超过 8KB 上限')
  return dsl
}
function buildQuery(q, kinds = {}, mode = 'semantic') {
  const s = String(q || '').trim()
  if (!s) return { match_all: {} }
  if (mode === 'dsl') return parseDsl(s)
  if (s.startsWith('{')) throw new Error('「{…}」是 DSL 语法——请把查询模式切换为 DSL 查询')
  const parts = s.split(/\s+or\s+/i)
    .map((g) => g.split(/\s+and\s+/i).map((t) => parseTerm(t.trim(), kinds)))
    .map(wrapGroup)
    .filter((arr) => arr.length)
  if (!parts.length) return { match_all: {} }
  const single = (arr) => (arr.length === 1 ? arr[0] : { bool: { must: arr } })
  return parts.length === 1 ? single(parts[0]) : { bool: { should: parts.map(single), minimum_should_match: 1 } }
}

async function dataFieldCaps(index) {
  const name = String(index || '').trim()
  if (!name || !OK_NAME.test(name)) throw new Error('索引名不合法')
  const res = await es({ method: 'GET', path: `/${encodeURIComponent(name)}/_field_caps?fields=*` })
  if (res.status >= 300) throw new Error(`field_caps ${res.status}`)
  const fields = (res.data && res.data.fields) || {}
  const META_KEEP = new Set(['_id', '_index'])
  const CONTAINER = new Set(['nested', 'object'])
  const list = []
  const byName = new Map()
  for (const [f, caps] of Object.entries(fields)) {
    if (!OK_FIELD.test(f)) continue
    const types = [...new Set(Object.values(caps).map((c) => String((c && c.type) || '?')))]
    if (f.startsWith('_')) {
      if (META_KEEP.has(f)) list.push({ f, ty: types[0], g: 'meta', agg: false })
      continue
    }
    const it = { f, ty: types[0], g: GROUP[kindOf(types[0])] || '文本', agg: Object.values(caps).every((c) => c.aggregatable !== false) }
    list.push(it)
    byName.set(f, it)
  }
  const subTy = new Map()
  for (const it of list) {
    const d = it.f.lastIndexOf('.')
    if (d <= 0) continue
    let cur = it.f.slice(0, d)
    let anc = null
    for (;;) {
      anc = byName.get(cur)
      if (anc) break
      const d2 = cur.lastIndexOf('.')
      if (d2 <= 0) break
      cur = cur.slice(0, d2)
    }
    if (!anc) continue
    if (CONTAINER.has(anc.ty)) {
      if (!anc.kids) anc.kids = []
      anc.kids.push(it)
      it.__kid = true
    } else {
      subTy.set(anc.f, it.ty)
    }
  }
  const top = list.filter((it) => !it.__kid)
  for (const it of top) if (subTy.has(it.f)) it.sub = subTy.get(it.f)
  top.sort((a, b) => (a.g === '日期' ? 0 : 1) - (b.g === '日期' ? 0 : 1) || a.f.localeCompare(b.f))
  const dates = top.filter((x) => kindOf(x.ty) === 'date')
  const dateField = PREFERRED_DATE.map((p) => dates.find((d) => d.f === p)).find(Boolean) || dates[0] || null
  return { ok: true, index: name, fields: top, dateField: dateField ? dateField.f : null }
}

async function dataSearch(req = {}) {
  const name = String(req.index || '').trim()
  if (!name || !OK_NAME.test(name)) throw new Error('索引名不合法')
  const size = req.aggOnly ? 0 : Math.max(1, Math.min(200, Math.round(Number(req.size) || 50)))
  const from = Math.max(0, Math.round(Number(req.from) || 0))
  if (from + size > 10000) throw new Error('from+size 超过 10000 上限，请收窄时间范围或返回前页')
  const must = []
  const q = String(req.query || '').trim()
  if (q) must.push(buildQuery(q, req.kinds, req.mode))
  const filter = []
  const chips = Array.isArray(req.filters) ? req.filters.slice(0, 20) : []
  for (const c of chips) {
    const f = String((c && c.f) || '').trim()
    const v = String((c && c.v) ?? '')
    if (!f || !v || !OK_FIELD.test(f)) continue
    const root = nestedRoot(req.kinds, f)
    const qc = { match: { [f]: v } }
    filter.push(root ? { nested: { path: root, query: qc } } : qc)
  }
  const range = (req.range && typeof req.range === 'object') ? req.range : null
  const dateField = OK_FIELD.test(String(req.dateField || '')) ? String(req.dateField) : null
  if (range && dateField) {
    const r = {}
    const gte = Number(range.gte), lte = Number(range.lte)
    if (Number.isFinite(gte)) r.gte = gte
    if (Number.isFinite(lte)) r.lte = lte
    if (Object.keys(r).length) filter.push({ range: { [dateField]: { ...r, format: 'epoch_millis' } } })
  }
  let query = { match_all: {} }
  if (must.length || filter.length) {
    query = { bool: {} }
    if (must.length) query.bool.must = must
    if (filter.length) query.bool.filter = filter
  }
  const body = { from, size, track_total_hits: true, query }
  const sort = (req.sort && typeof req.sort === 'object') || null
  const sortF = sort ? String(req.sort.f || '').trim() : ''
  if (sortF && OK_FIELD.test(sortF)) {
    body.sort = [{ [sortF]: { order: Number(req.sort.dir) < 0 ? 'desc' : 'asc' } }]
  }
  const interval = String(req.interval || '').trim()
  if (dateField && range && /^[0-9]+[smhd]$/.test(interval)) {
    const gte = Number(range.gte), lte = Number(range.lte)
    body.aggs = {
      h: {
        date_histogram: { field: dateField, fixed_interval: interval, min_doc_count: 0 },
        ...(Number.isFinite(gte) && Number.isFinite(lte) ? { extended_bounds: { min: gte, max: lte } } : {})
      }
    }
  }
  if (req.aggs && typeof req.aggs === 'object' && !Array.isArray(req.aggs)) {
    try {
      const s = JSON.stringify(req.aggs)
      if (s.length <= 8192) { body.aggs = JSON.parse(s); if (req.aggOnly) body.size = 0 }
    } catch { /* 非法 aggs 忽略 */ }
  }
  const res = await es({ method: 'POST', path: `/${encodeURIComponent(name)}/_search`, body })
  if (res.status >= 300) {
    const err = new Error(`search ${res.status}`)
    err.badRequest = res.status < 500
    throw err
  }
  const d = res.data || {}
  const hits = d.hits || {}
  const total = typeof hits.total === 'object' ? (hits.total.value || 0) : (hits.total || 0)
  return {
    ok: true,
    total,
    took: Number.isFinite(d.took) ? d.took : null,
    hits: (hits.hits || []).map((h) => ({ _id: h._id, _index: h._index, _score: h._score, _source: h._source || {} })),
    buckets: (((d.aggregations || {}).h || {}).buckets || [])
      .map((b) => ({ t: Number(b.key), c: Number(b.doc_count) }))
      .filter((b) => Number.isFinite(b.t) && Number.isFinite(b.c)),
    aggs: req.aggs ? (d.aggregations || null) : null
  }
}

async function listSysIndices() {
  const h = await es({ method: 'GET', path: '/_cluster/health?level=indices&filter_path=indices' })
  if (h.status >= 300) throw new Error(`health ${h.status}`)
  const st = await es({ method: 'GET', path: '/_stats?filter_path=indices.*.total.docs.count' })
  const docsMap = (st.data && st.data.indices) || {}
  const out = []
  for (const [idx, info] of Object.entries((h.data && h.data.indices) || {})) {
    if (!idx.startsWith('.')) continue
    const d = docsMap[idx] && docsMap[idx].total && docsMap[idx].total.docs ? docsMap[idx].total.docs.count : 0
    out.push({ index: idx, health: info.status || '—', 'docs.count': String(d) })
  }
  out.sort((a, b) => a.index.localeCompare(b.index))
  return out
}

/* ── 探针形状（与 src/main/probes.js 双边同步——冻结面） ── */
function extractIndex(desc) {
  const m = /(?:indices?\s+|index\s+)?([a-z0-9_.@*-,]+(?:\s*,\s*[a-z0-9_.@*-,]+)*)$/i.exec(String(desc || '').trim())
  return m ? m[1].replace(/\s+/g, '') : ''
}
async function probesListTasks() {
  const r = await es({ method: 'GET', path: '/_tasks?detailed=true&actions=*search*,*write*,*bulk*,*forcemerge*,*flush*,*refresh*' })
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
  return tasks
}
const OP_TAGS = [
  { re: /action\.search|SearchService|QueryPhase|IndexSearcher/i, label: '搜索请求' },
  { re: /action\.bulk|TransportShardBulkAction|InternalEngine\.index|indexing/i, label: '写入索引' },
  { re: /forcemerge|MergePolicy|LogByteSizeMergePolicy/i, label: '段合并' },
  { re: /flush|Fsync/i, label: '落盘刷新' },
  { re: /refresh/i, label: '段刷新' },
  { re: /cluster\.service|publish/i, label: '集群状态发布' }
]
function classifyThread(t) {
  const hay = t.frames.join(' ')
  for (const tag of OP_TAGS) if (tag.re.test(hay)) return tag.label
  return t.pool || 'JVM 内部'
}
async function captureHotThreads(node, opts = {}) {
  const q = `?threads=${opts.threads || 10}&snapshots=${opts.snapshots || 5}&interval=${opts.interval || '500ms'}&ignore_idle_threads=false`
  const target = node && node !== '*' ? '/' + encodeURIComponent(node) : ''
  const r = await es({ method: 'GET', path: '/_nodes' + target + '/hot_threads' + q })
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  const raw = r.text || ''
  // 解析（与 probes.parseHotThreads 同逻辑的精简版：线程行 + 快照 + 帧收集）
  const nodes = []
  const segs = raw.split(/(?=::: \{)/)
  const TITLE_RE = /^\s*([\d.]+)%\s*(?:\[cpu=([\d.]+)%, other=([\d.]+)%\]\s*)?\(([\d.]+)(m?s) out of ([\d.msk ]+)\) cpu usage by thread '([^']*)'/g
  for (const seg of segs) {
    const nm = seg.match(/::: \{([^}]+)\}/)
    if (!nm) continue
    const nodeName = nm[1].trim()
    const lines = seg.split('\n')
    const threads = []
    let cur = null
    for (const ln of lines) {
      TITLE_RE.lastIndex = 0
      const t = TITLE_RE.exec(ln)
      if (t) {
        const thread = t[7]
        const pool = (thread.match(/\][^\[]*\[([^\]]+)\]\[T#\d+\]$/) || [])[1] || 'jvm'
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
    for (const t of threads) t.label = classifyThread(t)
    if (threads.length) nodes.push({ node: nodeName, threads })
  }
  return { id: Date.now(), parsed: { nodes, capturedAt: Date.now(), raw } }
}
async function nodesDeep(nodeName) {
  const r = await es({ method: 'GET', path: '/_nodes/stats/jvm,os,fs,thread_pool,breaker,http,indices,process' })
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  const entry = Object.values(r.data.nodes || {}).find((n) => n.name === nodeName)
  if (!entry) throw new Error('未找到节点 ' + nodeName)
  const jvm = entry.jvm || {}
  const mem = jvm.mem || {}
  const gc = jvm.gc || {}
  const collectors = Object.entries(gc.collectors || {}).map(([k, v]) => ({ name: k, count: v.collection_count, timeMs: v.collection_time_in_millis }))
  const tps = Object.entries(entry.thread_pool || {})
    .filter(([k]) => ['write', 'search', 'get', 'merge', 'refresh', 'flush', 'generic', 'management'].includes(k))
    .map(([k, v]) => ({ name: k, active: v.active, queue: v.queue, rejected: v.rejected, completed: v.completed }))
  const breakers = Object.entries(entry.breaker || {}).map(([k, v]) => ({ name: k, sizeBytes: v.estimated_size_in_bytes, limitBytes: v.limit_size_in_bytes, pct: v.overhead != null && v.limit_size_in_bytes ? Math.round((v.estimated_size_in_bytes / v.limit_size_in_bytes) * 1000) / 10 : null }))
  const segs = entry.indices && entry.indices.segments ? entry.indices.segments : {}
  return {
    ok: true,
    data: {
      jvm: { heapUsed: mem.heap_used_in_bytes, heapMax: mem.heap_max_in_bytes, nonHeap: mem.non_heap_used_in_bytes },
      gc: collectors,
      threadPools: tps,
      breakers,
      http: entry.http ? { currentOpen: entry.http.current_open, totalOpened: entry.http.total_opened } : null,
      io: entry.fs && entry.fs.io ? entry.fs.io : null,
      segments: { count: segs.count, memoryBytes: segs.memory_in_bytes },
      docs: entry.indices && entry.indices.docs ? { count: entry.indices.docs.count, deleted: entry.indices.docs.deleted } : null,
      store: entry.indices && entry.indices.store ? entry.indices.store.size_in_bytes : null
    }
  }
}
async function probesAnalyzeNode(nodeName) {
  const [nodesR, statsR, shardsR] = await Promise.all([
    es({ method: 'GET', path: '/_nodes/stats/jvm,breaker' }),
    es({ method: 'GET', path: '/_stats?level=indices&forbid_closed_indices=true' }),
    es({ method: 'GET', path: '/_cat/shards?format=json&h=index,node' })
  ])
  if (!nodesR.ok || !statsR.ok) throw new Error('stats 拉取失败')
  const entry = Object.values(nodesR.data.nodes || {}).find((n) => n.name === nodeName)
  if (!entry) return { found: false }
  const pick = (b) => (b ? { limit: b.limit_size_in_bytes ?? null, estimated: b.estimated_size_in_bytes ?? null } : null)
  const bp = entry.jvm && entry.jvm.buffer_pools ? entry.jvm.buffer_pools : {}
  const pool = (p) => (p ? { used: p.used_in_bytes ?? null, capacity: p.total_capacity_in_bytes ?? null, count: p.count ?? null } : null)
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
        segMem: segMem > 0 ? segMem : null,
        queryCache: (tot.query_cache && tot.query_cache.memory_size_in_bytes) ?? null,
        fielddata: (tot.fielddata && tot.fielddata.memory_size_in_bytes) ?? null,
        pressureCurrent: (tot.indexing_pressure && tot.indexing_pressure.memory && tot.indexing_pressure.memory.current && tot.indexing_pressure.memory.current.combined_size_in_bytes) ?? null
      }
    })
  return {
    found: true,
    node: nodeName,
    jvm: { heapUsed: (entry.jvm && entry.jvm.mem ? entry.jvm.mem.heap_used_in_bytes : null), heapMax: (entry.jvm && entry.jvm.mem ? entry.jvm.mem.heap_max_in_bytes : null), nonHeap: (entry.jvm && entry.jvm.mem ? entry.jvm.mem.non_heap_used_in_bytes : null) },
    breakers: {
      parent: pick(entry.breaker && entry.breaker.parent),
      request: pick(entry.breaker && entry.breaker.request),
      fielddata: pick(entry.breaker && entry.breaker.fielddata)
    },
    bufferPools: { direct: pool(bp.direct), mapped: pool(bp.mapped), mappedNvm: pool(bp["mapped - 'non-volatile memory'"]) },
    indices,
    collectedAt: Date.now()
  }
}
const DRILL_CHAIN = {
  qps_search: ['threadpool_rejected_search', 'threadpool_queue_search', 'breaker_max_pct'],
  qps_index: ['threadpool_rejected_write', 'threadpool_queue_write', 'breaker_max_pct'],
  latency_query_ms: ['threadpool_rejected_search', 'breaker_max_pct'],
  latency_index_ms: ['threadpool_rejected_write', 'threadpool_queue_write', 'breaker_max_pct'],
  threadpool_rejected_write: ['threadpool_queue_write', 'breaker_max_pct'],
  threadpool_rejected_search: ['threadpool_queue_search', 'breaker_max_pct'],
  threadpool_queue_write: ['threadpool_rejected_write', 'breaker_max_pct'],
  threadpool_queue_search: ['threadpool_rejected_search', 'breaker_max_pct'],
  breaker_max_pct: ['threadpool_rejected_write', 'gc_old_ratio'],
  cpu_percent: ['gc_old_ratio', 'breaker_max_pct'],
  heap_percent: ['gc_old_ratio', 'breaker_max_pct'],
  gc_old_ratio: ['breaker_max_pct', 'threadpool_rejected_write'],
  shards_unassigned: ['breaker_max_pct']
}
async function drillsAnalyzeAt({ node, metric, ts } = {}) {
  const m = METRICS.find((x) => x.key === metric)
  if (!m) throw new Error('未知指标：' + metric)
  const center = Number.isFinite(Number(ts)) ? Number(ts) : Date.now()
  const fromTs = center - 5 * 60000
  const spanMs = 5 * 60000
  const explicitNode = !!node
  const rows = nodeRows()
  const focus = node || [...rows].sort((a, b) => (b.cpuPct || 0) - (a.cpuPct || 0))[0]?.name || null
  const seriesOf = (key) => {
    const sm = METRICS.find((x) => x.key === key)
    if (!sm) return null
    let scope, scopeId
    if (sm.scope === 'node') { scope = 'node'; scopeId = focus }
    else if (sm.scope === 'cluster') { scope = 'cluster'; scopeId = '' }
    else if (explicitNode) { scope = 'node'; scopeId = focus }
    else { scope = 'cluster'; scopeId = '' }
    const r = waveOf(key, scopeId, spanMs, fromTs)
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
async function drillSnapshot(nodeName) {
  const r = await es({ method: 'GET', path: '/_nodes/stats/jvm,breaker,thread_pool,http,indices' })
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  const entry = Object.values((r.data && r.data.nodes) || {}).find((n) => n.name === nodeName)
  if (!entry) return { found: false }
  const tp = entry.thread_pool || {}
  const pools = ['search', 'write', 'merge', 'generic', 'flush', 'management']
    .filter((p) => tp[p])
    .map((p) => ({ name: p, active: tp[p].active ?? 0, queue: tp[p].queue ?? 0, rejected: tp[p].rejected ?? 0 }))
  const breakers = Object.entries(entry.breaker || {})
    .map(([name, b]) => ({ name, estimated: b.estimated_size_in_bytes ?? null, limit: b.limit_size_in_bytes ?? null, pct: b.limit_size_in_bytes ? Math.round((b.estimated_size_in_bytes / b.limit_size_in_bytes) * 1000) / 10 : null }))
    .sort((a, b) => (b.pct || 0) - (a.pct || 0))
  const seg = (entry.indices && entry.indices.segments) || {}
  return {
    found: true,
    node: nodeName,
    threadPools: pools,
    breakers,
    segments: { count: seg.count ?? null, memoryBytes: seg.memory_in_bytes ?? null },
    collectedAt: Date.now()
  }
}
async function probesListPlugins() {
  const r = await es({ method: 'GET', path: '/_nodes/plugins' })
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  const nodes = {}
  const analyzerSet = new Set(['ik_max_word', 'ik_smart'])
  for (const [nodeId, info] of Object.entries(r.data.nodes || {})) {
    const list = Array.isArray(info) ? info : ((info && info.plugins) || [])
    const nodeName = (Array.isArray(info) ? nodeId : (info && info.name)) || nodeId
    nodes[nodeName] = list.map((p) => {
      const comp = (p.component || p.name || '').toLowerCase()
      const short = comp.replace(/^analysis-/, '')
      const isAnalysis = comp.startsWith('analysis-')
      const tag = isAnalysis ? (analyzerSet.has(short) ? '中文分词' : '分析') : ''
      return { name: p.name || p.component, component: p.component || p.name, version: p.version || '', desc: (p.description || '').slice(0, 80), isAnalysis, tag, short }
    })
  }
  return { nodes, analyzers: [...analyzerSet] }
}

/* ── 集群设置（与 cluster-settings.js 形状一致） ── */
const SETTINGS_WHITELIST = [
  { key: 'cluster.routing.allocation.disk.watermark.low', label: '低水位线（low）', desc: '磁盘用量低于此值才继续分配分片', group: 'watermark' },
  { key: 'cluster.routing.allocation.disk.watermark.high', label: '高水位线（high）', desc: '超过此值开始把分片迁往其他节点', group: 'watermark' },
  { key: 'cluster.routing.allocation.disk.watermark.flood_stage', label: '洪水位（flood_stage）', desc: '超过此值索引被加只读块——建议与告警联动', group: 'watermark' },
  { key: 'cluster.routing.allocation.cluster_concurrent_rebalance', label: '并发再平衡数', desc: '集群分片再平衡的并发度', group: 'recovery' },
  { key: 'indices.recovery.max_bytes_per_sec', label: '恢复限速', desc: '分片恢复限速——节点摘除前可临时调大', group: 'recovery' }
]
const EXCLUDE_KEY = 'cluster.routing.allocation.exclude._name'
function flatOf(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? prefix + '.' + k : k
    if (v && typeof v === 'object' && !Array.isArray(v)) flatOf(v, key, out)
    else out[key] = String(v)
  }
  return out
}
async function getClusterSettings() {
  const r = await es({ method: 'GET', path: '/_cluster/settings?include_defaults=true&flat_settings=true' })
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  const d = r.data || {}
  const flat = { ...(d.defaults || {}), ...(d.transient || {}), ...(d.persistent || {}) }
  const fields = SETTINGS_WHITELIST.map((w) => ({
    ...w,
    value: flat[w.key] != null ? String(flat[w.key]) : null,
    overridden: (d.persistent || {})[w.key] != null
  }))
  const root = await es({ method: 'GET', path: '/' })
  const cname = root.ok && root.data ? (root.data.cluster_name ?? null) : null
  return {
    fields,
    statics: [{ key: 'cluster.name', label: '集群名（elasticsearch.yml）', value: cname }],
    excludeName: flat[EXCLUDE_KEY] != null ? String(flat[EXCLUDE_KEY]) : '',
    flat,
    rawAt: Date.now()
  }
}
function setDeep(obj, dotted, value) {
  const parts = dotted.split('.')
  let o = obj
  for (let i = 0; i < parts.length - 1; i++) {
    if (typeof o[parts[i]] !== 'object' || o[parts[i]] === null) o[parts[i]] = {}
    o = o[parts[i]]
  }
  o[parts[parts.length - 1]] = value
}

/* ── 告警内存态（与 db.DEFAULT_RULES 同源种子） ── */
const alertState = {
  seq: 100,
  rules: [
    { id: 1, cluster_id: 1, type: 'health_status', op: '>=', threshold: 1, for_cycles: 2, enabled: 1 },
    { id: 2, cluster_id: 1, type: 'heap_percent', op: '>', threshold: 85, for_cycles: 2, enabled: 1 },
    { id: 3, cluster_id: 1, type: 'disk_percent', op: '>', threshold: 85, for_cycles: 2, enabled: 1 },
    { id: 4, cluster_id: 1, type: 'shards_unassigned_primary', op: '>', threshold: 0, for_cycles: 1, enabled: 1 }
  ],
  events: [
    {
      id: 91, type: 'heap_percent', state: 'resolved', cycles: 3,
      ts_start: Date.now() - 26 * 3600e3, ts_end: Date.now() - 25.6 * 3600e3,
      detail: JSON.stringify({ reason: ['es-demo-02 heap 87% > 85%，持续 2 周期触发', '3 个周期后回落至 71% 恢复'], cpu: { node: 'es-demo-02', pct: 34 }, threadPools: { mergeTimeS: 2.1, qpsSearch: 88 }, nodes: [{ name: 'es-demo-02', cpu: 34, heap: 71, disk: 61 }], topWriters: [] })
    },
    {
      id: 92, type: 'disk_percent', state: 'resolved', cycles: 1,
      ts_start: Date.now() - 3.4 * 86400e3, ts_end: Date.now() - 3.3 * 86400e3,
      detail: JSON.stringify({ reason: ['es-demo-03 disk 86.2% > 85%'], cpu: { node: 'es-demo-03', pct: 11 }, threadPools: { mergeTimeS: 0, qpsSearch: 0 }, nodes: [{ name: 'es-demo-03', cpu: 11, heap: 52, disk: 86.2 }], topWriters: [] })
    }
  ]
}

/* ── 应用设置 / 外发渠道（内存态） ── */
const appSettings = {
  closeToTray: true, autoStart: false, trayClick: 'show', retentionDays: 30,
  notify: { onFiring: true, onResolved: true, dnd: false }
}
const outboundState = { seq: 10, channels: [], log: [] }

/* ── window.obsidian ── */
const ONLY_DEMO = '在线体验仅支持内置演示集群——下载客户端即可连接你的真实集群'

const api = {
  surface: 'browser',

  /* 连接域 */
  connTest: async (form) => {
    if (!form || !/^https?:\/\//i.test(String(form.url || ''))) return { ok: false, error: '集群地址需要以 http:// 或 https:// 开头' }
    return { ok: false, error: ONLY_DEMO }
  },
  connConnect: async (form) => ({ ok: false, error: ONLY_DEMO }),
  connReconnect: async () => ({ ok: true, data: { ...DEMO_PROFILE } }),
  connList: async () => ({ ok: true, entries: [{ ...DEMO_ENTRY }] }),
  connReconnectEntry: async (id) => (String(id) === String(DEMO_ENTRY.id)
    ? { ok: true, data: { ...DEMO_PROFILE } }
    : { ok: false, error: '该连接记录不存在' }),
  connBookUpdate: async () => ({ ok: true, entries: [{ ...DEMO_ENTRY }] }),
  connProbeEntry: async () => ({ ok: true, data: { status: 'green', clusterName: 'moonstone-demo', version: '9.1.0' } }),
  connLast: async () => ({ url: DEMO_URL, authType: 'basic', username: 'demo', tlsMode: 'default', hasCredential: true, savedAt: DEMO_ENTRY.savedAt }),
  connDisconnect: async () => ({ ok: true }),
  connClearSaved: async () => ({ ok: true }),

  /* ES 数据面（引擎同源） */
  esRequest: (req) => es(req),

  /* 时序 / 采集 / 节点 */
  metricsHistory: async ({ defs, spanMs, fromTs, toTs }) => {
    const ft = Number.isFinite(Number(fromTs)) ? Number(fromTs) : Date.now() - spanMs
    const tt = Number.isFinite(Number(toTs)) ? Number(toTs) : undefined
    const series = (defs || []).map((d) => ({ ...d, ...waveOf(d.metric, d.scopeId || '', spanMs, ft, tt) }))
    return { ok: true, series }
  },
  metricsRegistry: async () => ({ ok: true, metrics: METRICS }),
  metricsTopIndices: async ({ spanMs, n, fromTs, toTs }) => {
    const ft = Number.isFinite(Number(fromTs)) ? Number(fromTs) : Date.now() - spanMs
    const tt = Number.isFinite(Number(toTs)) ? Number(toTs) : undefined
    const tops = ['logs-app-' + new Date().toISOString().slice(0, 10).replace(/-/g, '.'), 'orders', 'logs-slow-' + new Date().toISOString().slice(0, 10).replace(/-/g, '.'), 'blogs', '.monitoring-moonstone-demo-9'].slice(0, n || 5)
    return { ok: true, series: tops.map((idx) => ({ idx, ...waveOf('qps_index', idx, spanMs, ft, tt) })) }
  },
  collectorStatus: async () => ({ running: true, interval: 15000, lastOkTs: Date.now() - 8000, lastError: '', failStreak: 0, lastSampleTs: Date.now() - 8000 }),
  nodesSetInterval: async () => ({ ok: true }),
  nodesLatest: async () => ({ ok: true, nodes: nodeRows(), ts: Date.now() }),
  nodesDeep: async (name) => nodesDeep(name),

  /* 集群设置 / 摘除 */
  clusterSettings: async () => ({ ok: true, data: await getClusterSettings() }),
  clusterSettingsSave: async (entries) => {
    const flatResp = await es({ method: 'GET', path: '/_cluster/settings?include_defaults=true&flat_settings=true' })
    if (!flatResp.ok) throw new Error('settings 拉取失败')
    const d = flatResp.data || {}
    const flat = { ...(d.defaults || {}), ...(d.transient || {}), ...(d.persistent || {}) }
    const persistent = {}
    for (const e of entries || []) {
      if (!SETTINGS_WHITELIST.some((w) => w.key === e.key)) throw new Error('非白名单字段：' + e.key)
      if (e.value == null || String(e.value).trim() === '') throw new Error(e.key + ' 的值不能为空')
      setDeep(persistent, e.key, String(e.value).trim())
      const m = e.key.match(/^(cluster\.routing\.allocation\.disk\.watermark\.(?:low|high|flood_stage))$/)
      if (m && flat[e.key + '.max_headroom'] != null) {
        const parts = m[1].split('.')
        let o = persistent
        for (const p of parts.slice(0, -1)) { if (typeof o[p] !== 'object' || o[p] === null) o[p] = {}; o = o[p] }
        o[parts[parts.length - 1] + '.max_headroom'] = String(flat[e.key + '.max_headroom'])
      }
    }
    if (!Object.keys(persistent).length) throw new Error('没有需要保存的修改')
    const r = await es({ method: 'PUT', path: '/_cluster/settings', body: { persistent } })
    if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
    return { ok: true, acknowledged: true }
  },
  clusterPendingTasks: async () => ({ ok: true, tasks: [] }),
  clusterDrain: async ({ node, throttle }) => {
    const s = await getClusterSettings()
    const list = (s.excludeName || '').split(',').map((x) => x.trim()).filter(Boolean)
    if (!list.includes(node)) list.push(node)
    const persistent = { [EXCLUDE_KEY]: list.join(',') }
    if (throttle) persistent['indices.recovery.max_bytes_per_sec'] = '80mb'
    await es({ method: 'PUT', path: '/_cluster/settings', body: { persistent } })
    return { ok: true, excluded: list.join(','), throttle: !!throttle }
  },
  clusterUndrain: async ({ node }) => {
    const s = await getClusterSettings()
    const list = (s.excludeName || '').split(',').map((x) => x.trim()).filter(Boolean).filter((x) => x !== node)
    await es({ method: 'PUT', path: '/_cluster/settings', body: { persistent: { [EXCLUDE_KEY]: list.length ? list.join(',') : null } } })
    return { ok: true, excluded: list.join(',') }
  },

  /* 告警 */
  alertsList: async () => ({ ok: true, events: alertState.events, firing: alertState.events.filter((x) => x.state === 'firing').length }),
  alertsDetail: async (id) => {
    const ev = alertState.events.find((x) => String(x.id) === String(id))
    return ev ? { ok: true, data: { ...ev, detail: ev.detail ? JSON.parse(ev.detail) : null } } : { ok: false, error: '事件不存在' }
  },
  alertsRules: async () => ({ ok: true, rules: alertState.rules }),
  alertsRuleToggle: async ({ id, enabled }) => {
    const r = alertState.rules.find((x) => String(x.id) === String(id))
    if (r) r.enabled = enabled ? 1 : 0
    return { ok: true }
  },
  alertsRuleSave: async (rule) => {
    if (rule && rule.id != null) {
      const r = alertState.rules.find((x) => String(x.id) === String(rule.id))
      if (r) Object.assign(r, rule, { id: r.id })
      return { ok: true, id: r.id }
    }
    const id = ++alertState.seq
    alertState.rules.push({ cluster_id: 1, enabled: 1, ...rule, id })
    return { ok: true, id }
  },
  alertsRuleDelete: async (id) => {
    alertState.rules = alertState.rules.filter((x) => String(x.id) !== String(id))
    return { ok: true }
  },

  /* 探针 / 任务 */
  hotThreads: async (node, opts) => ({ ok: true, data: await captureHotThreads(node || '*', opts || {}) }),
  analyzeNode: async (name) => ({ ok: true, data: await probesAnalyzeNode(name) }),
  analyzeAt: async (payload) => ({ ok: true, data: await drillsAnalyzeAt(payload || {}) }),
  nodePlugins: async (name) => {
    const all = await probesListPlugins()
    if (!name) return { ok: true, data: all }
    if (all.nodes[name]) return { ok: true, data: { node: name, plugins: all.nodes[name], analyzers: all.analyzers } }
    return { ok: true, data: { node: name, plugins: [], analyzers: all.analyzers } }
  },
  pluginsAll: async () => ({ ok: true, data: await probesListPlugins() }),
  tasksList: async () => ({ ok: true, tasks: await probesListTasks() }),
  tasksLedger: async (spanMs) => {
    const tasks = await probesListTasks()
    const now = Date.now()
    const items = tasks.map((t) => ({ taskId: t.taskId, action: t.action || '', node: t.node || '', index: t.index || '', firstSeen: now - Math.min(t.runningMs, 300e3) * 1e3, lastSeen: now, runningMs: t.runningMs, state: 'running' }))
    return { ok: true, items, snapshots: 8, since: now - Math.min(Number(spanMs) || 86400e3, 8 * 3600e3) }
  },
  taskCancel: async (taskId) => {
    await es({ method: 'POST', path: `/_tasks/${encodeURIComponent(taskId)}/_cancel` })
    return { ok: true }
  },

  /* 数据查询 */
  dataMapping: async (index) => dataFieldCaps(index),
  dataSearch: async (req) => dataSearch(req),
  dataSysIndices: async () => ({ ok: true, entries: await listSysIndices() }),

  /* 应用设置 */
  settingsGet: async () => ({ ok: true, settings: JSON.parse(JSON.stringify(appSettings)), dbSize: 218432512 }),
  settingsSet: async (patch) => {
    Object.assign(appSettings, patch || {})
    if (patch && patch.notify) appSettings.notify = { ...appSettings.notify, ...(patch.notify || {}) }
    return { ok: true, settings: JSON.parse(JSON.stringify(appSettings)) }
  },

  /* 外发渠道 */
  outboundList: async () => ({ ok: true, channels: outboundState.channels }),
  outboundSave: async (ch) => {
    const id = ch && ch.id != null ? ch.id : ++outboundState.seq
    const view = {
      id,
      name: (ch && ch.name) || '渠道',
      type: (ch && ch.type) || 'webhook',
      enabled: Boolean((ch && ch.enabled) ?? true),
      urlMasked: 'https://***',
      hasSecret: true,
      atMobiles: (ch && ch.atMobiles) || '',
      keyword: (ch && ch.keyword) || '',
      lastOk: null, lastError: null, lastAt: null,
      savedAt: Date.now()
    }
    const idx = outboundState.channels.findIndex((x) => String(x.id) === String(id))
    if (idx >= 0) outboundState.channels[idx] = view
    else outboundState.channels.push(view)
    return { ok: true, id, channels: outboundState.channels }
  },
  outboundDelete: async (id) => {
    outboundState.channels = outboundState.channels.filter((x) => String(x.id) !== String(id))
    return { ok: true, channels: outboundState.channels }
  },
  outboundTest: async () => ({ ok: true }),
  outboundLog: async () => ({ ok: true, rows: outboundState.log }),

  /* 应用 / 更新（在线体验无更新通道，Releases 真跳转） */
  appInfo: async () => ({ ok: true, version: APP_VERSION, electron: 'browser-demo', platform: 'browser' }),
  appCheckUpdate: async () => ({ ok: true, current: APP_VERSION, available: false, version: null, notes: '' }),
  appDownloadUpdate: async () => ({ ok: false, error: '在线体验不支持下载更新——请使用桌面客户端' }),
  appInstallUpdate: async () => ({ ok: false, error: '在线体验不支持安装更新——请使用桌面客户端' }),
  appOpenReleases: () => { try { window.open('https://github.com/moonstone-ops/moonstone/releases', '_blank', 'noopener') } catch { /* 忽略 */ } },

  /* 事件 / 窗口（浏览器下窗口钮已隐藏，保底 no-op） */
  onAlertChanged: (cb) => { void cb; return {} },
  onWinMaximize: (cb) => { void cb; return {} },
  winMinimize: async () => ({ ok: true }),
  winToggleMaximize: async () => ({ ok: true }),
  winClose: async () => ({ ok: true })
}

if (typeof window !== 'undefined') {
  window.obsidian = api
  // 未设置过主题时默认深色（与官网气质一致；用户可在应用内右上角切换，选择照常持久化）
  try { if (!localStorage.getItem('ob-theme')) localStorage.setItem('ob-theme', 'obsidian') } catch { /* 无痕环境忽略 */ }
}
export default api
