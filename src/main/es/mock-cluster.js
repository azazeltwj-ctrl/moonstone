/**
 * 内存版 ES 集群模拟器（demo 模式）：
 * - 「演示集群」连接不发起任何网络请求，全部端点在本模块内存应答；
 *   esRequest 顶部按 cfg.demo 分流（采集器/探针/设置/控制台全链生效）
 * - 数据形态对齐真实 ES 7/8/9 JSON（_cat/_cluster/_nodes/_stats/_search/_field_caps/_snapshot…）
 * - 活性：当日日志索引持续 ingest、节点 cpu/heap 平滑抖动、search/indexing 计数器递增——
 *   采集器差分、仪表盘趋势、告警状态机在 demo 里全部真实运转
 * - 集群 uuid 固定：SQLite 分区 cid 跨重启稳定，demo 的观测历史可积累
 */

const CLUSTER_NAME = 'moonstone-demo'
const CLUSTER_UUID = 'demo-4d3m0-uuid-9f2a-7c1b-m00n5t0ne01'
const VERSION = '9.1.0'
const LUCENE = '10.2.1'

const NODE_DEFS = [
  { id: 'NdA1-demo-es01', name: 'es-demo-01', roles: ['master', 'data', 'ingest'], ip: '10.20.30.11', heapMax: 4 << 30, cpuBase: 14, heapBase: 46, diskUsed: 0.58 },
  { id: 'NdB2-demo-es02', name: 'es-demo-02', roles: ['data', 'ingest'], ip: '10.20.30.12', heapMax: 4 << 30, cpuBase: 10, heapBase: 41, diskUsed: 0.61 },
  { id: 'NdC3-demo-es03', name: 'es-demo-03', roles: ['master', 'data'], ip: '10.20.30.13', heapMax: 8 << 30, cpuBase: 8, heapBase: 52, diskUsed: 0.49 }
]

const GB = 1 << 30
const MB = 1 << 20

function hashSeed(name) {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0
  return Math.abs(h)
}

/* ── 文档样例：blogs/orders/users 可浏览可检索；其余索引为统计口径（无文档载荷） ── */

const BLOG_TITLES = [
  ['分片分配的常见误区', '王岚', ['shards', 'ops'], 1284, '2026-11-21T09:12:00Z',
    '分片分配不是越多越好。主分片在创建时定型，副本数才是日常调节的旋钮——先把水位线和限速想清楚，再动 reroute。'],
  ['用 field_caps 构建字段树', '陈拓', ['field_caps', 'mapping'], 943, '2026-11-23T14:30:00Z',
    'field_caps 一次请求就能拿到全量字段与类型双层映射，text 与 keyword 的聚合差异在这里一目了然。'],
  ['本地时序 vs 远端 TSDB', '李澈', ['metrics', 'sqlite'], 2210, '2026-11-25T08:05:00Z',
    '运维台自己的指标为什么要落本地 SQLite？因为排障时最不缺的就是网络故障——观测数据要跟诊断工具同生共死。'],
  ['hot threads 阅读指南', '王岚', ['hot_threads', 'diagnosis'], 1667, '2026-11-27T19:48:00Z',
    '先看 CPU 占用最长的线程栈，再对照 thread_pool 的 rejected 计数；线程名后缀的编号会告诉你它在哪个阶段打转。'],
  ['forcemerge 的时机', '陈拓', ['forcemerge', 'ops'], 720, '2026-11-28T11:22:00Z',
    ' forcemerge 只对不再写入的段有意义。滚动索引合并到 1 段要挑写入低谷期，max_num_segments=1 不是免费午餐。'],
  ['告警恢复为什么重要', '李澈', ['alerts', 'ops'], 1533, '2026-11-29T16:40:00Z',
    '只报不恢复的告警会训练团队忽视它。FIRING 与 RESOLVED 成对出现，值班人员才敢在深夜关闭弹窗。'],
  ['快照仓库的校验习惯', '王岚', ['snapshot', 'backup'], 604, '2026-11-30T10:15:00Z',
    '快照不是备份的终点：定期 restore 演练 + verify 校验，才构成可信的恢复能力。'],
  ['ES7 到 9 的迁移清单', '陈拓', ['upgrade', 'es8', 'es9'], 3120, '2026-12-01T13:00:00Z',
    'expand_wildcards 的默认值变化、type 的彻底移除、_cat 参数的收紧——三件事踩过坑的人都会写进清单。'],
  ['磁盘水位线的联动设计', '李澈', ['watermark', 'ops'], 890, '2026-12-02T09:35:00Z',
    'low/high/flood_stage 三级水位线要和告警阈值联动：low 告警、high 迁移、flood 只读，各司其职。'],
  ['查询语义设计的取舍', '王岚', ['query', 'ux'], 1105, '2026-12-03T08:20:00Z',
    'A:B 包含、A::B 精确、and·or 组合——运维台的查询语法宁可少而确定，不要多而含糊。']
]

const ORDER_STATUS = ['paid', 'shipped', 'delivered', 'refunded', 'pending']
const CITIES = ['上海', '北京', '广州', '深圳', '成都', '杭州', '武汉', '西安']
const SKU_POOL = ['SKU-A1001', 'SKU-A1002', 'SKU-B2001', 'SKU-B2002', 'SKU-C3001', 'SKU-D4001']

/* 日志样例池：级别/服务/消息模板，genLogDocs 按天生成 40 条可浏览文档 */
const LOG_LEVELS = ['INFO', 'INFO', 'INFO', 'WARN', 'ERROR', 'DEBUG']
const LOG_SERVICES = ['checkout-api', 'payment-worker', 'search-gateway', 'ingest-beat', 'user-center']
const LOG_MESSAGES = [
  ['请求处理完成', 'request handled in %dms'],
  ['下游超时重试', 'downstream timeout, retrying (attempt %d)'],
  ['队列消费堆积', 'queue lag detected: %d messages behind'],
  ['缓存穿透告警', 'cache penetration on key %d'],
  ['慢查询记录', 'slow query took %dms'],
  ['连接池回收', 'connection pool recycled %d idle sockets']
]

function genLogDocs(spec) {
  const seed = hashSeed(spec.name)
  const list = []
  const dayMs = Date.parse(spec.name.replace('logs-app-', '').replace('logs-slow-', '').replace(/\./g, '-') + 'T00:00:00Z')
  for (let i = 0; i < 40; i++) {
    const r = (n) => (Math.abs(seed * 9301 + n * 49297) % 233280) / 233280
    const lvl = LOG_LEVELS[Math.floor(r(i) * LOG_LEVELS.length)]
    const [zh, en] = LOG_MESSAGES[Math.floor(r(i + 7) * LOG_MESSAGES.length)]
    const arg = Math.floor(r(i + 13) * 480) + 12
    const ts = new Date((dayMs > 0 ? dayMs : Date.now() - 864e5) + Math.floor(r(i + 3) * 864e5)).toISOString()
    list.push({
      _id: spec.name + '-' + String(i + 1).padStart(4, '0'),
      _source: {
        '@timestamp': ts,
        level: lvl,
        service: LOG_SERVICES[Math.floor(r(i + 11) * LOG_SERVICES.length)],
        message: (zh + ' · ' + en).replace('%d', String(arg)),
        trace_id: Math.floor(r(i + 5) * 0xffffffff).toString(16).padStart(8, '0') + Math.floor(r(i + 17) * 0xffff).toString(16).padStart(4, '0'),
        duration_ms: lvl === 'ERROR' ? 800 + Math.floor(r(i) * 4200) : Math.floor(r(i + 2) * 380)
      }
    })
  }
  return list
}

function genProductDocs() {
  const titles = ['机械键盘 87 键', '27 寸 4K 显示器', '人体工学椅', '无线充电板', 'USB-C 扩展坞', '降噪耳机', '桌面升降架', '磁吸线缆收纳']
  return titles.map((t, i) => ({
    _id: 'SKU-' + SKU_POOL[i % SKU_POOL.length] + '-' + i,
    _source: { sku: SKU_POOL[i % SKU_POOL.length], title: t, price: 12900 + i * 3600, stock: 12 + (i % 7) * 9, tags: i % 2 ? ['外设', '桌面'] : ['办公', '热销'] }
  }))
}

function seedDocs() {
  const now = Date.now()
  const blogs = BLOG_TITLES.map(([title, author, tags, views, published, body], i) => ({
    _id: `blog-${i + 1}`,
    _source: { title, author, tags, views, published, body, lang: 'zh' }
  }))
  const orders = []
  for (let i = 1; i <= 24; i++) {
    const items = []
    const n = 1 + (i % 3)
    for (let k = 0; k < n; k++) {
      items.push({ sku: SKU_POOL[(i + k) % SKU_POOL.length], qty: 1 + ((i * 7 + k * 3) % 5), price: 5900 + ((i * 131 + k * 977) % 24000) })
    }
    const ts = new Date(now - i * 3.6e6 - (i % 7) * 864e5).toISOString()
    orders.push({
      _id: `SO-2026${String(10000 + i)}`,
      _source: {
        order_no: `SO-2026${String(10000 + i)}`,
        status: ORDER_STATUS[i % ORDER_STATUS.length],
        amount: items.reduce((s, it) => s + it.qty * it.price, 0),
        items,
        customer: { name: ['周航', '吴悦', '郑一鸣', '冯晓', '高帆', '孙黎'][i % 6], city: CITIES[i % CITIES.length] },
        created_at: ts,
        channel: i % 3 === 0 ? 'web' : (i % 3 === 1 ? 'app' : 'mini')
      }
    })
  }
  const users = []
  for (let i = 1; i <= 8; i++) {
    users.push({
      _id: `u-${i}`,
      _source: {
        name: ['周航', '吴悦', '郑一鸣', '冯晓', '高帆', '孙黎', '林岸', '方棠'][i - 1],
        email: `user${i}@demo.local`,
        age: 24 + i * 3,
        city: CITIES[i % CITIES.length],
        created: new Date(now - i * 864e5 * 30).toISOString(),
        active: i % 4 !== 0
      }
    })
  }
  return { blogs, orders, users }
}

/* ── 索引/映射规格 ── */

function dayStr(offsetDays) {
  const d = new Date(Date.now() - offsetDays * 864e5)
  return d.toISOString().slice(0, 10).replace(/-/g, '.')
}

function buildIndexSpecs() {
  const specs = []
  for (let d = 5; d >= 0; d--) {
    const day = dayStr(d)
    const docs = d === 0 ? 96400 : (40000 + (5 - d) * 22000 + (d % 3) * 5000)
    specs.push({ name: `logs-app-${day}`, health: 'green', status: 'open', pri: 1, rep: 1, docs, deleted: Math.round(docs * 0.02), avgBytes: 1900, created: Date.now() - d * 864e5, live: d === 0 })
  }
  for (let d = 1; d >= 0; d--) {
    const day = dayStr(d)
    specs.push({ name: `logs-slow-${day}`, health: 'green', status: 'open', pri: 1, rep: 1, docs: d === 0 ? 3100 : 8200, deleted: 40, avgBytes: 2400, created: Date.now() - d * 864e5, live: d === 0, rate: 3 })
  }
  specs.push({ name: `logs-app-${dayStr(6)}`, health: 'green', status: 'closed', pri: 1, rep: 1, docs: 91000, deleted: 1800, avgBytes: 1900, created: Date.now() - 6 * 864e5, live: false })
  specs.push({ name: 'orders', health: 'green', status: 'open', pri: 3, rep: 1, docs: 86200, deleted: 1200, avgBytes: 1500, created: Date.now() - 120 * 864e5, live: false })
  specs.push({ name: 'users', health: 'green', status: 'open', pri: 1, rep: 1, docs: 8, deleted: 0, avgBytes: 320, created: Date.now() - 200 * 864e5, live: false })
  specs.push({ name: 'products', health: 'green', status: 'open', pri: 1, rep: 0, docs: 512, deleted: 12, avgBytes: 540, created: Date.now() - 150 * 864e5, live: false })
  specs.push({ name: 'blogs', health: 'green', status: 'open', pri: 1, rep: 1, docs: 10, deleted: 0, avgBytes: 1200, created: Date.now() - 14 * 864e5, live: false })
  specs.push({ name: '.monitoring-moonstone-demo-9', health: 'green', status: 'open', pri: 1, rep: 0, docs: 4200, deleted: 96, avgBytes: 260, created: Date.now() - 30 * 864e5, live: false })
  return specs
}

const MAPPINGS = {
  logsBase: () => ({
    properties: {
      '@timestamp': { type: 'date' },
      level: { type: 'keyword' },
      service: { type: 'keyword' },
      message: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      trace_id: { type: 'keyword' },
      duration_ms: { type: 'long' }
    }
  }),
  orders: () => ({
    properties: {
      order_no: { type: 'keyword' },
      status: { type: 'keyword' },
      amount: { type: 'long' },
      channel: { type: 'keyword' },
      created_at: { type: 'date' },
      items: {
        type: 'nested',
        properties: { sku: { type: 'keyword' }, qty: { type: 'long' }, price: { type: 'long' } }
      },
      customer: {
        properties: { name: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } }, city: { type: 'keyword' } }
      }
    }
  }),
  users: () => ({
    properties: {
      name: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      email: { type: 'keyword' },
      age: { type: 'long' },
      city: { type: 'keyword' },
      created: { type: 'date' },
      active: { type: 'boolean' }
    }
  }),
  products: () => ({
    properties: {
      sku: { type: 'keyword' },
      title: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      price: { type: 'long' },
      stock: { type: 'long' },
      tags: { type: 'keyword' }
    }
  }),
  blogs: () => ({
    properties: {
      title: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      author: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      tags: { type: 'keyword' },
      views: { type: 'long' },
      published: { type: 'date' },
      body: { type: 'text' },
      lang: { type: 'keyword' }
    }
  }),
  monitoring: () => ({
    properties: {
      '@timestamp': { type: 'date' },
      metric: { type: 'keyword' },
      value: { type: 'double' }
    }
  })
}

function mappingFor(spec) {
  if (spec.name === 'orders') return MAPPINGS.orders()
  if (spec.name === 'users') return MAPPINGS.users()
  if (spec.name === 'blogs') return MAPPINGS.blogs()
  if (spec.name === 'products') return MAPPINGS.products()
  if (spec.name.startsWith('.monitoring')) return MAPPINGS.monitoring()
  return MAPPINGS.logsBase()
}

/* ── 可变模拟状态 ── */

const docs = seedDocs()

function poolFor(spec) {
  if (spec.name === 'orders') return docs.orders
  if (spec.name === 'users') return docs.users
  if (spec.name === 'blogs') return docs.blogs
  if (spec.name === 'products') return genProductDocs()
  if (spec.name.startsWith('logs-app-') || spec.name.startsWith('logs-slow-')) return genLogDocs(spec)
  return null
}

const indices = new Map()
for (const spec of buildIndexSpecs()) {
  indices.set(spec.name, {
    ...spec,
    aliases: spec.name === 'orders' ? ['orders-current'] : [],
    settings: { 'index.number_of_shards': String(spec.pri), 'index.number_of_replicas': String(spec.rep) },
    mappings: mappingFor(spec),
    pool: poolFor(spec)
  })
}
const repositories = new Map([
  ['demo-fs-backup', { type: 'fs', settings: { location: '/var/backups/moonstone-demo', compress: 'true' } }]
])
const snapshots = new Map([
  ['demo-fs-backup', [
    { id: 'snap-2026.11.30', uuid: 'snapU1-demo', status: 'SUCCESS', indices: 14, total: 58, failed: 0 },
    { id: 'snap-2026.12.02', uuid: 'snapU2-demo', status: 'SUCCESS', indices: 14, total: 58, failed: 0 }
  ]]
])

/* 持久设置（含 drain 的 exclude._name）——平铺点号键 */
const persistent = {}
const transient = {}

const taskDefs = [
  { tid: 'NdA1-demo-es01:94210', nodeId: 'NdA1-demo-es01', action: 'indices:admin/forcemerge[s]', type: 'transport', desc: 'forcemerge logs-app-*', base: 4.2 * 60e3, cancellable: true },
  { tid: 'NdB2-demo-es02:77301', nodeId: 'NdB2-demo-es02', action: 'indices:data/write/bulk[s]', type: 'transport', desc: 'bulk ingest logs-app', base: 9.4e3, cancellable: true }
]
const tasks = new Map(taskDefs.map((t) => [t.tid, { ...t, startedAt: Date.now() - t.base }]))

/* 活性引擎：节点 cpu/heap 随机游走 + 计数器 + 当日日志 ingest */
const sim = {
  lastTick: Date.now(),
  nodes: NODE_DEFS.map((n) => ({ ...n, cpu: n.cpuBase, heap: n.heapBase, qps: 90 })),
  queryTotal: {}, indexTotal: {}, ingestBase: {}
}
for (const n of NODE_DEFS) { sim.queryTotal[n.id] = 3.2e6 + hashSeed(n.id) % 9e5; sim.indexTotal[n.id] = 1.8e6 + hashSeed(n.id) % 4e5 }

const AVGBYTES_LOG = 1900

function tick() {
  const now = Date.now()
  let dt = (now - sim.lastTick) / 1000
  if (dt <= 0) return
  if (dt > 300) dt = 300   // 长空闲后不追帧，只走一步
  sim.lastTick = now
  const win = Math.max(1, dt)
  for (const n of sim.nodes) {
    // 平滑随机游走（欧纳斯坦-乌伦贝克简化版）
    n.cpuTarget = n.cpuTarget || n.cpuBase
    if (Math.random() < 0.25) n.cpuTarget = Math.max(3, Math.min(78, n.cpuBase + (Math.random() - 0.42) * 26))
    n.cpu += (n.cpuTarget - n.cpu) * 0.35 + (Math.random() - 0.5) * 3
    n.cpu = Math.max(2, Math.min(92, Math.round(n.cpu * 10) / 10))
    n.heapTarget = n.heapTarget || n.heapBase
    if (Math.random() < 0.2) n.heapTarget = Math.max(30, Math.min(72, n.heapBase + (Math.random() - 0.45) * 14))
    n.heap += (n.heapTarget - n.heap) * 0.25 + (Math.random() - 0.5) * 1.2
    n.heap = Math.max(28, Math.min(85, Math.round(n.heap * 10) / 10))
    n.qps = Math.max(20, Math.min(320, n.qps + (Math.random() - 0.48) * 30))
    const qDelta = Math.round(n.qps * win)
    sim.queryTotal[n.id] += qDelta
  }
  // 当日日志索引 ingest
  const today = dayStr(0)
  for (const [name, ix] of indices) {
    if (!ix.live || ix.status !== 'open') continue
    // docs.count 恒为整数（ES 语义）：小数速率取整，否则总览会出现 664,580.407 这类假数
    const rate = ix.rate ? Math.round(ix.rate * win) : Math.round((150 + Math.random() * 260) * win / 15)
    ix.docs += rate
    ix.storeBytes = Math.round(ix.docs * (ix.avgBytes || AVGBYTES_LOG))
    const host = primaryNodeOf(name)
    if (host) sim.indexTotal[host.id] += rate
  }
  for (const [name, ix] of indices) {
    if (ix.storeBytes == null) ix.storeBytes = Math.round(ix.docs * (ix.avgBytes || AVGBYTES_LOG))
    if (ix.priStoreBytes == null) ix.priStoreBytes = Math.round(ix.storeBytes / (1 + (ix.status === 'open' ? ix.rep : 0)))
  }
}

function primaryNodeOf(indexName) {
  const nodes = sim.nodes
  return nodes[hashSeed(indexName) % nodes.length]
}

function shardNodeOf(indexName, shardNum, prirep) {
  const nodes = sim.nodes
  const base = hashSeed(indexName) + shardNum * 2
  const i = prirep === 'p' ? base % nodes.length : (base + 1) % nodes.length
  return nodes[i]
}

/* ── 形状工具 ── */

function humanBytes(b) {
  if (b == null) return null
  if (b < 1024) return String(b) + 'b'
  if (b < MB) return (b / 1024).toFixed(1) + 'kb'
  if (b < GB) return (b / MB).toFixed(1) + 'mb'
  return (b / GB).toFixed(1) + 'gb'
}

function ok(data, status = 200, text) {
  return { status, data: data === undefined ? {} : data, text }
}

function notFound(type, id, index) {
  return {
    status: 404,
    data: { error: { type, id, index, reason: (index ? 'no such index [' + index + ']' : '[' + id + '] not found') } }
  }
}

function catRow(row, h) {
  if (!h) return row
  const keys = h.split(',').map((s) => s.trim()).filter(Boolean)
  const out = {}
  for (const k of keys) out[k] = row[k] !== undefined ? row[k] : (k.endsWith('.reason') ? null : null)
  return out
}

function catIndicesRows(qs) {
  const h = qs.get('h') || null
  const rows = []
  for (const [name, ix] of indices) {
    const closed = ix.status === 'closed'
    rows.push(catRow({
      health: ix.health,
      status: ix.status,
      index: name,
      uuid: 'u' + hashSeed(name).toString(16),
      pri: String(ix.pri),
      rep: String(ix.rep),
      'docs.count': closed ? null : String(ix.docs),
      'docs.deleted': closed ? null : String(ix.deleted),
      'store.size': closed ? null : humanBytes(ix.storeBytes),
      'pri.store.size': closed ? null : humanBytes(ix.priStoreBytes),
      'creation.date': String(ix.created),
      'creation.date.string': new Date(ix.created).toISOString()
    }, h))
  }
  return rows
}

function catShardsRows(qs) {
  const h = qs.get('h') || null
  const rows = []
  for (const [name, ix] of indices) {
    if (ix.status === 'closed') continue   // 关闭索引不出分片行（ES8+ 语义），demo 保持干净绿
    for (let s = 0; s < ix.pri; s++) {
      rows.push(catRow(shardRow(name, s, 'p', ix), h))
      if (ix.rep > 0) {
        for (let r = 0; r < ix.rep; r++) rows.push(catRow(shardRow(name, s, 'r', ix, r), h))
      }
    }
  }
  return rows
}

function shardRow(index, shard, prirep, ix, repIdx = 0) {
  const node = shardNodeOf(index, shard, prirep)
  const bytes = prirep === 'p' ? ix.priStoreBytes : Math.round(ix.priStoreBytes * (0.94 + (hashSeed(index + shard + repIdx) % 12) / 100))
  return {
    index,
    shard: String(shard + (prirep === 'r' && repIdx ? repIdx : 0)),
    prirep,
    state: 'STARTED',
    docs: prirep === 'p' ? String(Math.round(ix.docs / ix.pri)) : String(Math.round(ix.docs / ix.pri * 0.97)),
    store: humanBytes(bytes),
    ip: node.ip,
    node: node.name,
    'unassigned.reason': null
  }
}

function catNodesRows() {
  return sim.nodes.map((n) => ({
    ip: n.ip,
    'heap.percent': String(Math.round(n.heap)),
    'ram.percent': String(52 + (hashSeed(n.name) % 14)),
    cpu: String(Math.round(n.cpu)),
    'disk.used_percent': (n.diskUsed * 100).toFixed(1),
    'load.1m': (0.4 + (hashSeed(n.name) % 90) / 100).toFixed(2),
    'node.role': n.roles.includes('master') ? (n.roles.includes('ingest') ? 'dim' : 'dm') : 'di',
    master: n.name === 'es-demo-01' ? '*' : '-',
    name: n.name,
    id: n.id,
    'http.publish_address': n.ip + ':9200'
  }))
}

function nodeStats(node, ts) {
  const q = sim.queryTotal[node.id] || 0
  const ix = sim.indexTotal[node.id] || 0
  const diskTotal = 512e9
  const diskAvail = Math.round(diskTotal * (1 - node.diskUsed))
  const heapUsed = Math.round(node.heap / 100 * node.heapMax)
  return {
    name: node.name,
    transport_address: node.ip + ':9300',
    host: node.ip,
    ip: node.ip,
    roles: node.roles,
    attributes: { 'xpack.installed': 'true' },
    timestamp: ts,
    uptime_in_millis: ts - 40 * 864e5,
    process: { id: 3000 + (hashSeed(node.id) % 900), refresh_interval_in_millis: 1000, open_file_descriptors: 620 + (hashSeed(node.name) % 80), cpu: { percent: Math.round(node.cpu * 0.6), total_in_millis: 8.4e8 } },
    os: {
      timestamp: ts,
      cpu: { percent: Math.round(node.cpu), load_average: { '1m': +(0.35 + node.cpu / 100).toFixed(2), '5m': +(0.3 + node.cpu / 130).toFixed(2), '15m': +(0.28 + node.cpu / 160).toFixed(2) } },
      mem: { total_in_bytes: 16 * GB, free_in_bytes: Math.round(16 * GB * 0.42), used_in_bytes: Math.round(16 * GB * 0.58), free_percent: 42, used_percent: 58 },
      swap: { total_in_bytes: 8 * GB, free_in_bytes: 6 * GB, used_in_bytes: 2 * GB }
    },
    jvm: {
      timestamp: ts,
      uptime_in_millis: ts - 40 * 864e5,
      mem: {
        heap_used_in_bytes: heapUsed,
        heap_used_percent: Math.round(node.heap),
        heap_max_in_bytes: node.heapMax,
        heap_committed_in_bytes: node.heapMax,
        non_heap_used_in_bytes: 420 * MB,
        non_heap_committed_in_bytes: 486 * MB,
        pools: { young: { used_in_bytes: Math.round(heapUsed * 0.3), max_in_bytes: Math.round(node.heapMax * 0.3) }, old: { used_in_bytes: Math.round(heapUsed * 0.7), max_in_bytes: Math.round(node.heapMax * 0.75) } }
      },
      threads: { count: 82, peak_count: 96 },
      gc: { collectors: { young: { collection_count: 1420, collection_time_in_millis: 9600 }, old: { collection_count: 38, collection_time_in_millis: 4100 } } },
      buffer_pools: { mapped: { count: 120, used_in_bytes: 310 * MB, total_capacity_in_bytes: 620 * MB }, direct: { count: 46, used_in_bytes: 64 * MB, total_capacity_in_bytes: 64 * MB } }
    },
    fs: {
      timestamp: ts,
      total: { total_in_bytes: diskTotal, free_in_bytes: Math.round(diskTotal * 0.38), available_in_bytes: diskAvail },
      data: [{ path: '/var/lib/elasticsearch', total_in_bytes: diskTotal, free_in_bytes: Math.round(diskTotal * 0.38), available_in_bytes: diskAvail }],
      io_stats: {}
    },
    thread_pool: {
      search: { threads: 13, queue: 0, active: Math.round(node.qps / 60), rejected: 0, size: 13 },
      write: { threads: 8, queue: 0, active: 1, rejected: 0, size: 8 },
      get: { threads: 8, queue: 0, active: 0, rejected: 0 },
      flush: { threads: 2, queue: 0, active: 0, rejected: 0 },
      forcemerge: { threads: 1, queue: 0, active: node.name === 'es-demo-01' ? 1 : 0, rejected: 0 },
      refresh: { threads: 2, queue: 0, active: 0, rejected: 0 },
      management: { threads: 4, queue: 0, active: 1, rejected: 0 },
      generic: { threads: 8, queue: 0, active: 0, rejected: 0 }
    },
    breaker: {
      request: { limit_size_in_bytes: Math.round(node.heapMax * 0.6), limit_size: humanBytes(node.heapMax * 0.6), estimated_size_in_bytes: 48 * MB, estimated_size: '48.0mb', overhead: 1, tripped: 0 },
      fielddata: { limit_size_in_bytes: Math.round(node.heapMax * 0.2), estimated_size_in_bytes: 6 * MB, overhead: 1.03, tripped: 0 },
      'in_flight_requests': { limit_size_in_bytes: Math.round(node.heapMax * 0.8), estimated_size_in_bytes: 2 * MB, overhead: 1, tripped: 0 },
      parent: { limit_size_in_bytes: Math.round(node.heapMax * 0.95), estimated_size_in_bytes: 56 * MB, overhead: 1, tripped: 0 }
    },
    http: { current_open: 18, total_opened: 2.4e5 + (hashSeed(node.id) % 9e4) },
    indices: {
      docs: { count: totalDocsFor(node), deleted: Math.round(totalDocsFor(node) * 0.02) },
      shard_stats: { indexing_time_in_millis: 3.4e5 },
      store: { size_in_bytes: Math.round(totalStoreFor(node)), total_data_set_size_in_bytes: Math.round(totalStoreFor(node)), reserved_in_bytes: 0 },
      indexing: { index_total: ix, index_time_in_millis: Math.round(ix * 1.4), index_current: 2, delete_total: Math.round(ix * 0.01), delete_time_in_millis: Math.round(ix * 0.1), throttle_time_in_millis: 0, is_throttled: false, nothing: 0 },
      search: {
        open_contexts: 2, query_total: q, query_time_in_millis: Math.round(q * 2.1), query_current: 1,
        fetch_total: Math.round(q * 0.12), fetch_time_in_millis: Math.round(q * 0.4), fetch_current: 0,
        scroll_total: 240, scroll_current: 0, suggest_total: 0
      },
      merges: { current: 0, current_docs: 0, total: 940, total_time_in_millis: 8.2e5 },
      refresh: { total: 6200, total_time_in_millis: 3.1e5, listeners: 1 },
      flush: { total: 340, periodic: 120, total_time_in_millis: 9.4e4 }
    }
  }
}

function totalDocsFor(node) {
  let sum = 0
  for (const [, ix] of indices) if (ix.status === 'open') sum += ix.docs
  return Math.round(sum / sim.nodes.length)
}
function totalStoreFor(node) {
  let sum = 0
  for (const [, ix] of indices) if (ix.status === 'open') sum += ix.storeBytes
  return Math.round(sum / sim.nodes.length)
}

function healthData() {
  let pri = 0, act = 0
  for (const [, ix] of indices) {
    if (ix.status !== 'open') continue
    pri += ix.pri
    act += ix.pri * (1 + ix.rep)
  }
  return {
    cluster_name: CLUSTER_NAME,
    status: 'green',
    timed_out: false,
    number_of_nodes: sim.nodes.length,
    number_of_data_nodes: sim.nodes.length,
    active_primary_shards: pri,
    active_shards: act,
    relocating_shards: 0,
    initializing_shards: 0,
    unassigned_shards: 0,
    delayed_unassigned_shards: 0,
    number_of_pending_tasks: 0,
    task_max_waiting_in_queue_millis: 0,
    active_shards_percent_as_number: 100
  }
}

function flatSettings(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? prefix + '.' + k : k
    if (v && typeof v === 'object' && !Array.isArray(v)) flatSettings(v, key, out)
    else out[key] = String(v)
  }
  return out
}

const DEFAULTS_FLAT = {
  'cluster.name': CLUSTER_NAME,
  'cluster.max_shards_per_node': '3000',
  'cluster.routing.allocation.disk.watermark.low': '85%',
  'cluster.routing.allocation.disk.watermark.low.max_headroom': '30GB',
  'cluster.routing.allocation.disk.watermark.high': '90%',
  'cluster.routing.allocation.disk.watermark.high.max_headroom': '150GB',
  'cluster.routing.allocation.disk.watermark.flood_stage': '95%',
  'cluster.routing.allocation.disk.watermark.flood_stage.max_headroom': '30GB',
  'cluster.routing.allocation.cluster_concurrent_rebalance': '2',
  'indices.recovery.max_bytes_per_sec': '250mb',
  'indices.recovery.max_concurrent_file_chunks': '2',
  'action.auto_create_index': 'true',
  'action.destructive_requires_name': 'true',
  'xpack.security.enabled': 'true'
}

function clusterSettingsResponse() {
  const pf = flatSettings(persistent, '', {})
  const tf = flatSettings(transient, '', {})
  return { persistent: pf, transient: tf, defaults: DEFAULTS_FLAT }
}

function mergeDeep(target, patch) {
  for (const [k, v] of Object.entries(patch || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if (!target[k] || typeof target[k] !== 'object') target[k] = {}
      mergeDeep(target[k], v)
    } else if (v === null || v === 'null') delete target[k]
    else target[k] = v
  }
}

function tasksResponse(qs) {
  const nodesOut = {}
  for (const n of sim.nodes) {
    const nodeTasks = {}
    for (const [tid, t] of tasks) {
      if (t.nodeId !== n.id) continue
      nodeTasks[tid] = {
        node: n.id,
        id: Number(tid.split(':')[1]) || 0,
        type: t.type,
        action: t.action,
        description: t.desc,
        start_time_in_millis: t.startedAt,
        running_time_in_nanos: (Date.now() - t.startedAt) * 1e6,
        cancellable: t.cancellable,
        cancelled: false,
        headers: {},
        children: []
      }
    }
    if (qs.has('detailed') || Object.keys(nodeTasks).length) {
      nodesOut[n.id] = { name: n.name, transport_address: n.ip + ':9300', host: n.ip, ip: n.ip, roles: n.roles, attributes: {}, tasks: nodeTasks }
    }
  }
  return { _nodes: { total: sim.nodes.length, successful: sim.nodes.length, failed: 0 }, cluster_name: CLUSTER_NAME, nodes: nodesOut }
}

function fieldCapsFor(spec) {
  const fields = {}
  const walk = (props, prefix) => {
    for (const [k, def] of Object.entries(props || {})) {
      const path = prefix ? prefix + '.' + k : k
      if (def.properties && def.type !== 'nested') { walk(def.properties, path); continue }
      const entry = { type: def.type, searchable: true, aggregatable: def.type !== 'text', indices: [spec.name] }
      if (def.type === 'nested') { entry.type = 'nested'; walk(def.properties, path); continue }
      fields[path] = { [def.type]: entry }
      if (def.type === 'text' && def.fields && def.fields.keyword) {
        fields[path].keyword = { type: 'keyword', searchable: true, aggregatable: true, indices: [spec.name] }
        fields[path + '.keyword'] = { keyword: { type: 'keyword', searchable: true, aggregatable: true, indices: [spec.name] } }
      }
    }
  }
  walk(spec.mappings.properties, '')
  return { indices: [spec.name], fields }
}

/* ── 查询子集求值：match/term/terms/range/exists/bool/match_phrase/nested/match_all ── */

function getByPath(obj, path) {
  let o = obj
  for (const p of path.split('.')) {
    if (o == null) return undefined
    o = o[p]
  }
  return o
}

function eqLike(actual, wanted, field) {
  if (actual === undefined || actual === null) return false
  if (Array.isArray(actual)) return actual.some((a) => eqLike(a, wanted, field))
  if (typeof actual === 'number') return Number(wanted) === actual
  if (typeof actual === 'boolean') return String(actual) === String(wanted)
  const a = String(actual).toLowerCase()
  const w = String(wanted).toLowerCase()
  return field && field.includes('.keyword') ? a === w : a === w || a.includes(w)
}

function rangeMatch(actual, range) {
  if (actual === undefined || actual === null) return false
  const num = typeof actual === 'number' ? actual : Date.parse(actual)
  const val = (v) => (typeof actual === 'number' ? Number(v) : Date.parse(v))
  if (Number.isNaN(num)) return false
  if (range.gte !== undefined && num < val(range.gte)) return false
  if (range.gt !== undefined && num <= val(range.gt)) return false
  if (range.lte !== undefined && num > val(range.lte)) return false
  if (range.lt !== undefined && num >= val(range.lt)) return false
  return true
}

function evalQuery(query, doc, nestedPath) {
  if (!query || query.match_all) return true
  for (const [key, def] of Object.entries(query)) {
    switch (key) {
      case 'match':
      case 'match_phrase':
        for (const [f, v] of Object.entries(def)) {
          const target = nestedPath && f.startsWith(nestedPath + '.') ? getByPath(doc._source, f) : getByPath(doc._source, f)
          if (!eqLike(target, typeof v === 'object' ? v.query : v, f)) return false
        }
        break
      case 'term':
        for (const [f, v] of Object.entries(def)) {
          const actual = getByPath(doc._source, f)
          const wanted = typeof v === 'object' ? v.value : v
          if (Array.isArray(actual)) { if (!actual.some((a) => String(a).toLowerCase() === String(wanted).toLowerCase())) return false }
          else if (actual === undefined || actual === null || String(actual).toLowerCase() !== String(wanted).toLowerCase()) return false
        }
        break
      case 'terms':
        for (const [f, list] of Object.entries(def)) {
          const actual = getByPath(doc._source, f)
          const lw = (list || []).map((x) => String(x).toLowerCase())
          if (!lw.includes(String(actual).toLowerCase())) return false
        }
        break
      case 'range':
        for (const [f, range] of Object.entries(def)) {
          if (!rangeMatch(getByPath(doc._source, f), range)) return false
        }
        break
      case 'exists':
        if (getByPath(doc._source, def.field) === undefined) return false
        break
      case 'must_not':
        if ((def.bool ? [def] : Array.isArray(def) ? def : [def]).some((q) => evalQuery(q, doc))) return false
        break
      case 'bool': {
        const all = (arr) => (arr || []).every((q) => evalQuery(q, doc, nestedPath))
        const any = (arr) => (!arr || arr.length === 0 || arr.some((q) => evalQuery(q, doc, nestedPath)))
        if (!all(def.must) || !all(def.filter)) return false
        if (!any(def.should)) return false
        if ((def.must_not || []).some((q) => evalQuery(q, doc, nestedPath))) return false
        break
      }
      case 'nested': {
        const path = def.path
        const arr = getByPath(doc._source, path)
        if (!Array.isArray(arr) || !arr.length) return false
        // 元素整体替换 path 父节点（保留兄弟字段），getByPath('items.sku') 才能解析到元素内字段
        if (!arr.some((el) => {
          const merged = { ...doc._source, [path]: el }
          const sub = { _id: doc._id, _source: merged }
          return evalQuery(def.query, sub, path)
        })) return false
        break
      }
      case 'match_all':
        break
      default:
        break   // 未知子句宽松放行（demo 不做严格校验）
    }
  }
  return true
}

function searchDocs(spec, method, qs, body) {
  let list = spec.pool ? [...spec.pool] : []
  const q = qs.get('q')
  let query = body && body.query
  if (!query && q) {
    // q=field:value 精确字段；裸词 = 任意字段包含（lucene-lite）
    if (q.includes(':')) {
      const [f, ...rest] = q.split(':')
      query = { term: { [f]: rest.join(':').replace(/^"|"$/g, '') } }
    }
  }
  const bare = (!body || !body.query) && q && !q.includes(':') ? q.toLowerCase() : null
  if (query) list = list.filter((d) => evalQuery(query, d))
  else if (bare != null) {
    list = list.filter((d) => JSON.stringify(d._source).toLowerCase().includes(bare))
  }
  if (body && Array.isArray(body.sort) && body.sort.length) {
    const [s] = body.sort
    const [f, dir] = typeof s === 'string' ? [s, 'asc'] : [Object.keys(s)[0], Object.values(s)[0].order || 'asc']
    list = [...list].sort((a, b) => {
      const av = getByPath(a._source, f), bv = getByPath(b._source, f)
      const c = av === bv ? 0 : (av > bv ? 1 : -1)
      return dir === 'desc' ? -c : c
    })
  }
  const from = Number((body && body.from) || qs.get('from') || 0)
  const size = Number((body && body.size) || qs.get('size') || 10)
  const page = list.slice(from, from + size)
  // hits.total：match_all 对齐索引统计口径（pool 只是可浏览子集）；带过滤条件用过滤后真实命中数
  const total = spec.pool ? (query || bare != null ? list.length : spec.docs) : list.length
  const shardTotal = spec.pri * (spec.rep + 1)
  const out = {
    took: 6 + Math.round(Math.random() * 40),
    timed_out: false,
    _shards: { total: shardTotal, successful: shardTotal, skipped: 0, failed: 0 },
    hits: {
      total: { value: total, relation: 'eq' },
      max_score: total ? 2.3 : null,
      hits: page.map((d) => ({
        _index: spec.name,
        _id: d._id,
        _score: 2.3,
        _source: d._source
      }))
    }
  }
  const aggs = (body && (body.aggs || body.aggregations)) || null
  if (aggs) {
    const aggOut = {}
    for (const key of Object.keys(aggs)) {
      aggOut[key] = { doc_count: list.length, buckets: [] }
    }
    out.aggregations = aggOut
  }
  return out
}

function snapshotRows(repo) {
  return (snapshots.get(repo) || []).map((s) => ({
    id: s.id,
    repository: repo,
    status: s.status,
    start_epoch: String(Math.round(Date.parse(s.id.replace('snap-', '')) / 1000)),
    start_time: '08:00:00',
    end_epoch: String(Math.round(Date.parse(s.id.replace('snap-', '')) / 1000) + 1420),
    end_time: '08:23:40',
    duration: '23m 40s',
    indices: String(s.indices),
    successful_shards: String(s.total - s.failed),
    failed_shards: String(s.failed),
    total_shards: String(s.total),
    reason: null
  }))
}

/* ── 路由主体 ── */

function route(method, pathname, qs, body) {
  const ts = Date.now()

  /* 根与健康 */
  if (method === 'GET' && pathname === '/') {
    return ok({
      name: 'es-demo-01',
      cluster_name: CLUSTER_NAME,
      cluster_uuid: CLUSTER_UUID,
      version: { number: VERSION, build_flavor: 'default', build_hash: 'demo1a2b3c4', build_date: '2026-10-01T00:00:00.000Z', build_snapshot: false, lucene_version: LUCENE, minimum_wire_compatibility_version: '8.0.0', minimum_index_compatibility_version: '8.0.0' },
      tagline: 'You Know, for Search'
    })
  }
  if (method === 'GET' && pathname === '/_cluster/health') {
    const fp = qs.get('filter_path') || ''
    const h = healthData()
    if (fp.includes('indices')) {
      const idxOut = {}
      for (const [name, ix] of indices) {
        if (ix.status !== 'open') continue
        idxOut[name] = { status: ix.health, shards: ix.pri * (1 + ix.rep), primaries: ix.pri, replicas: ix.pri * ix.rep, unassigned_shards: 0 }
      }
      return ok(fp === 'indices' ? { indices: idxOut } : { ...h, indices: idxOut })
    }
    return ok(h)
  }
  if (method === 'GET' && pathname === '/_cluster/stats') {
    const h = healthData()
    return ok({
      _nodes: { total: sim.nodes.length, successful: sim.nodes.length, failed: 0 },
      cluster_name: CLUSTER_NAME,
      cluster_uuid: CLUSTER_UUID,
      timestamp: ts,
      status: 'green',
      indices: { count: indices.size, shards: { total: h.active_shards, primaries: h.active_primary_shards, replicas: h.active_shards - h.active_primary_shards, index: { shards_min: 1, shards_max: 3, shards_avg: 2 } }, docs: { count: [...indices.values()].reduce((s, x) => s + (x.status === 'open' ? x.docs : 0), 0), deleted: 4200 }, store: { size_in_bytes: [...indices.values()].reduce((s, x) => s + (x.status === 'open' ? x.storeBytes : 0), 0) } },
      nodes: {
        count: { total: 3, coordinating_only: 0, data: 3, master: 2, ingest: 2 },
        versions: [VERSION],
        os: { available_processors: 24, allocated_processors: 24 },
        jvm: { max_uptime_in_millis: 40 * 864e5, versions: [{ version: '24', vm_name: 'OpenJDK 64-Bit Server VM' }], mem: { heap_used_in_bytes: 6 * GB, heap_max_in_bytes: 16 * GB } },
        fs: { total_in_bytes: 3 * 512e9, free_in_bytes: 3 * 512e9 * 0.38, available_in_bytes: 3 * 512e9 * 0.38 },
        plugins: [{ name: 'analysis-icu', component: 'org.elasticsearch.plugin.analysis.icu.AnalysisICUPlugin', version: VERSION }],
        network_types: { transport_types: { security4: 3 }, http_types: { security4: 3 } },
        discovery_types: { 'single-node': 0, 'multi-node': 3 },
        packaging_types: [{ flavor: 'default', type: 'docker', count: 3 }]
      }
    })
  }
  if (pathname === '/_cluster/settings') {
    if (method === 'GET') return ok(clusterSettingsResponse())
    if (method === 'PUT') {
      mergeDeep(persistent, body && body.persistent)
      mergeDeep(transient, body && body.transient)
      return ok({ acknowledged: true })
    }
  }
  if (method === 'GET' && pathname === '/_cluster/pending_tasks') return ok({ tasks: [] })
  if (method === 'POST' && pathname.startsWith('/_cluster/reroute')) return ok({ acknowledged: true })
  if (method === 'POST' && pathname === '/_cluster/allocation/explain') {
    return ok({ allocated: false, can_allocate: 'no', allocate_explanation: 'demo 集群当前没有未分配分片', node_allocation_decisions: [] })
  }

  /* _cat 系列 */
  if (method === 'GET' && pathname === '/_cat/indices') return ok(catIndicesRows(qs))
  if (method === 'GET' && pathname === '/_cat/nodes') return ok(catNodesRows())
  if (method === 'GET' && pathname === '/_cat/shards') return ok(catShardsRows(qs))
  if (method === 'GET' && pathname === '/_cat/aliases') {
    const rows = []
    for (const [name, ix] of indices) {
      for (const a of ix.aliases) {
        rows.push({ alias: a, index: name, filter: '-', 'routing.index': '-', 'routing.search': '-' })
      }
    }
    return ok(rows)
  }
  if (method === 'GET' && pathname === '/_cat/plugins') {
    return ok(sim.nodes.map((n) => ({ component: 'analysis-icu', name: 'ICU Analysis Plugin', description: 'ICU analysis integration', version: VERSION, node: n.name })))
  }
  if (method === 'GET' && pathname === '/_cat/repositories') {
    return ok([...repositories.entries()].map(([id, r]) => ({ id, type: r.type, settings: JSON.stringify(r.settings) })))
  }
  if (method === 'GET' && pathname.startsWith('/_cat/snapshots/')) {
    const repo = pathname.slice('/_cat/snapshots/'.length).split('/')[0] || '_all'
    const rows = repo === '_all' ? [...snapshots.keys()].flatMap(snapshotRows) : snapshotRows(repo)
    return ok(rows)
  }

  if (method === 'GET' && pathname === '/_cat/recovery') {
    // 恢复进度：4 条最近完成的 peer 恢复（demo 集群保持全绿语义，无进行中项）
    const h = qs.get('h') || null
    const now = Date.now()
    const mk = (index, shard, mins, srcNode, tgtNode, files, bytes) => ({
      index,
      shard: String(shard),
      time: mins < 60 ? Math.round(mins) + 'm' : Math.round(mins / 60) + 'h',
      type: 'peer',
      stage: 'done',
      source_host: '10.20.30.' + (11 + (hashSeed(srcNode) % 3)),
      source_node: srcNode,
      target_host: '10.20.30.' + (11 + (hashSeed(tgtNode) % 3)),
      target_node: tgtNode,
      repository: null,
      snapshot: null,
      files: String(files),
      files_recovered: String(files),
      files_percent: '100.0%',
      bytes: String(bytes),
      bytes_recovered: String(bytes),
      bytes_percent: '100.0%',
      translog: String(Math.round(bytes / 200)),
      translog_recovered: String(Math.round(bytes / 200)),
      translog_percent: '100.0%',
      start_epoch: String(Math.round((now - mins * 60000) / 1000)),
      start_time: new Date(now - mins * 60000).toISOString().slice(11, 19)
    })
    const rows = [
      mk('logs-app-' + dayStr(0), 0, 6.2, 'es-demo-01', 'es-demo-02', 1420, 214e6),
      mk('logs-app-' + dayStr(0), 0, 6.4, 'es-demo-01', 'es-demo-03', 1420, 214e6),
      mk('logs-slow-' + dayStr(0), 0, 3.1, 'es-demo-02', 'es-demo-01', 380, 58e6),
      mk('orders', 2, 41.5, 'es-demo-03', 'es-demo-02', 960, 88e6)
    ]
    if (qs.has('active_only')) return ok(rows.filter((r) => r.stage !== 'done' && r.stage !== 'synced'))
    return ok(rows.map((r) => catRow(r, h)))
  }

  /* _nodes 系列（stats 过滤参数忽略——多给不伤消费方） */
  if (method === 'GET' && pathname === '/_nodes/stats' || pathname.startsWith('/_nodes/stats/')) {
    const nodesOut = {}
    for (const n of sim.nodes) nodesOut[n.id] = nodeStats(n, ts)
    return ok({ _nodes: { total: 3, successful: 3, failed: 0 }, cluster_name: CLUSTER_NAME, nodes: nodesOut })
  }
  if (method === 'GET' && pathname === '/_nodes/plugins') {
    const nodesOut = {}
    for (const n of sim.nodes) nodesOut[n.id] = { name: n.name, component: 'analysis-icu', url: '', plugins: [{ name: 'analysis-icu', component: 'org.elasticsearch.plugin.analysis.icu.AnalysisICUPlugin', url: '', description: 'ICU analysis integration', version: VERSION, elasticsearch_version: VERSION, java_version: '17', has_native_controller: false }] }
    return ok({ _nodes: { total: 3, successful: 3, failed: 0 }, cluster_name: CLUSTER_NAME, nodes: nodesOut })
  }
  if (method === 'GET' && pathname === '/_nodes' || pathname === '/_nodes/hot_threads' || pathname.startsWith('/_nodes/') && pathname.includes('hot_threads')) {
    if (pathname.includes('hot_threads')) {
      // 真实 ES hot_threads 文本格式：parseHotThreads 依赖「(x.xms out of 500ms) cpu usage by thread '...'」行式
      const segs = sim.nodes.map((n) => {
        const threads = [
          { pct: (n.cpu * 0.9).toFixed(1), cpu: (n.cpu * 0.55).toFixed(1), other: (n.cpu * 0.35).toFixed(1), ms: (n.cpu * 9.4).toFixed(1), thread: `elasticsearch[${n.name}][search][T#1]`, pool: 'search', frames: ['org.elasticsearch.action.search.SearchTransportService$SearchActionListener.onResponse', 'org.elasticsearch.search.query.QueryPhase.execute', 'org.apache.lucene.search.IndexSearcher.search'] },
          { pct: (n.cpu * 0.42).toFixed(1), cpu: null, other: null, ms: (n.cpu * 3.1).toFixed(1), thread: `elasticsearch[${n.name}][write][T#2]`, pool: 'write', frames: ['org.elasticsearch.action.bulk.TransportBulkAction.executeBulk', 'org.elasticsearch.index.engine.InternalEngine.index'] },
          { pct: (n.cpu * 0.18).toFixed(1), cpu: null, other: null, ms: (n.cpu * 1.2).toFixed(1), thread: `elasticsearch[${n.name}][management][T#3]`, pool: 'management', frames: ['org.elasticsearch.cluster.service.MasterService.publish'] }
        ]
        const body = threads.map((t) => {
          const cpuPart = t.cpu != null ? `[cpu=${t.cpu}%, other=${t.other}%] ` : ''
          const snap = t.pool === 'search' ? '     5/10 snapshots sharing longest element\n' : ''
          const frames = t.frames.map((f) => `       at ${f}`).join('\n')
          return `   ${t.pct}% (${cpuPart}${t.ms}ms out of 500ms) cpu usage by thread '${t.thread}'\n${snap}${frames}`
        }).join('\n')
        return `::: {es-demo} [${n.name}][${n.ip}]\n   Hot threads at ${new Date(ts).toISOString()}, interval=500ms, busiestThreads=10, ignoreIdleThreads=false:\n\n${body}`
      }).join('\n\n')
      return { status: 200, data: null, text: segs }
    }
    const nodesOut = {}
    for (const n of sim.nodes) {
      nodesOut[n.id] = { name: n.name, transport_address: n.ip + ':9300', host: n.ip, ip: n.ip, version: VERSION, roles: n.roles, attributes: {}, settings: { cluster: { name: CLUSTER_NAME }, http: { port: 9200 } }, os: { pretty_name: 'Ubuntu 22.04.4 LTS', available_processors: 8 }, jvm: { version: '24', vm_vendor: 'Ubuntu' } }
    }
    return ok({ _nodes: { total: 3, successful: 3, failed: 0 }, cluster_name: CLUSTER_NAME, nodes: nodesOut })
  }

  /* _tasks */
  if (method === 'GET' && pathname === '/_tasks') return ok(tasksResponse(qs))
  if (method === 'POST' && /^\/_tasks\/[^/]+\/_cancel$/.test(pathname)) {
    const tid = decodeURIComponent(pathname.split('/')[2])
    tasks.delete(tid)
    return ok({ acknowledged: true })
  }
  if (method === 'GET' && /^\/_tasks\/[^/]+$/.test(pathname)) {
    const tid = decodeURIComponent(pathname.split('/')[2])
    const t = tasks.get(tid)
    if (!t) return notFound('resource_not_found_exception', tid)
    return ok({ completed: false, task: { node: t.nodeId, id: Number(tid.split(':')[1]), type: t.type, action: t.action, description: t.desc, start_time_in_millis: t.startedAt, running_time_in_nanos: (Date.now() - t.startedAt) * 1e6, cancellable: t.cancellable, headers: {} } })
  }

  /* _snapshot */
  if (method === 'GET' && pathname === '/_snapshot') {
    return ok(Object.fromEntries([...repositories.entries()].map(([id, r]) => [id, { type: r.type, settings: r.settings }])))
  }
  if (method === 'PUT' && /^\/_snapshot\/[^/]+$/.test(pathname)) {
    const repo = decodeURIComponent(pathname.split('/')[2])
    repositories.set(repo, { type: (body && body.type) || 'fs', settings: (body && body.settings) || { location: '/var/backups/' + repo } })
    snapshots.set(repo, [])
    return ok({ acknowledged: true })
  }
  if (method === 'DELETE' && /^\/_snapshot\/[^/]+$/.test(pathname)) {
    const repo = decodeURIComponent(pathname.split('/')[2])
    repositories.delete(repo)
    snapshots.delete(repo)
    return ok({ acknowledged: true })
  }
  if (method === 'PUT' && /^\/_snapshot\/[^/]+\/[^/]+$/.test(pathname)) {
    const [, , repo, snap] = pathname.split('/')
    const list = snapshots.get(decodeURIComponent(repo)) || []
    const openCount = [...indices.values()].filter((x) => x.status === 'open').length
    list.push({ id: decodeURIComponent(snap), uuid: 'snap' + Date.now(), status: 'SUCCESS', indices: openCount, total: healthData().active_shards, failed: 0 })
    snapshots.set(decodeURIComponent(repo), list)
    return ok({ accepted: true })
  }
  if (method === 'DELETE' && /^\/_snapshot\/[^/]+\/[^/]+$/.test(pathname)) {
    const [, , repo, snap] = pathname.split('/')
    const list = (snapshots.get(decodeURIComponent(repo)) || []).filter((s) => s.id !== decodeURIComponent(snap))
    snapshots.set(decodeURIComponent(repo), list)
    return ok({ acknowledged: true })
  }
  if (method === 'GET' && /^\/_snapshot\/[^/]+$/.test(pathname)) {
    const repo = decodeURIComponent(pathname.split('/')[2])
    const r = repositories.get(repo)
    if (!r) return notFound('repository_missing_exception', repo)
    return ok({ [repo]: { type: r.type, settings: r.settings } })
  }
  if (method === 'GET' && /^\/_snapshot\/[^/]+\/[^/]+$/.test(pathname)) {
    const repo = decodeURIComponent(pathname.split('/')[2])
    const snap = decodeURIComponent(pathname.split('/')[3])
    const list = (snapshots.get(repo) || []).filter((s) => s.id === snap || snap === '_all')
    if (!list.length) return notFound('snapshot_missing_exception', snap, repo)
    const h = healthData()
    return ok({
      snapshots: list.map((s) => ({
        snapshot: s.id, uuid: s.uuid, repository: repo, version_id: 9010099, version: VERSION,
        indices: [...indices.keys()].slice(0, s.indices), data_streams: [],
        state: s.status, start_time: s.id.replace('snap-', '') + 'T08:00:00.000Z', start_time_in_millis: Date.parse(s.id.replace('snap-', '') + 'T08:00:00Z'),
        end_time: s.id.replace('snap-', '') + 'T08:23:40.000Z', end_time_in_millis: Date.parse(s.id.replace('snap-', '') + 'T08:23:40Z'),
        duration_in_millis: 1420000, failures: [], shards: { total: s.total, failed: s.failed, successful: s.total - s.failed }
      })),
      total: list.length, remaining: 0
    })
  }

  /* 聚合级操作 */
  if (method === 'POST' && pathname === '/_aliases') {
    for (const action of ((body && body.actions) || [])) {
      if (action.add) {
        const { index, alias } = action.add
        const ix = indices.get(index)
        if (ix && alias && !ix.aliases.includes(alias)) ix.aliases.push(alias)
      }
      if (action.remove) {
        const { index, alias } = action.remove
        const ix = indices.get(index)
        if (ix) ix.aliases = ix.aliases.filter((a) => a !== alias)
      }
    }
    return ok({ acknowledged: true })
  }
  if (method === 'POST' && pathname === '/_analyze') {
    const text = (body && body.text) || ''
    const tokens = String(text).split(/\s+/).filter(Boolean).map((tk, i) => ({ token: tk.replace(/[，。,.]/g, ''), start_offset: text.indexOf(tk), end_offset: text.indexOf(tk) + tk.length, type: '<ALPHANUM>', position: i }))
    return ok({ tokens })
  }
  if (method === 'POST' && pathname === '/_reindex') {
    const created = 120
    return ok({ took: 860, timed_out: false, total: created, updated: 0, created, deleted: 0, batches: 1, version_conflicts: 0, noops: 0, retries: { bulk: 0, search: 0 }, throttled_millis: 0, requests_per_second: -1, throttled_until_millis: 0, failures: [] })
  }
  if (method === 'POST' && pathname === '/_bulk') {
    const raw = typeof body === 'string' ? body : JSON.stringify(body || '')
    const lines = raw.split('\n').filter(Boolean)
    const items = []
    for (let i = 0; i < lines.length; i += 2) {
      const head = JSON.parse(lines[i])
      const op = Object.keys(head)[0]
      const meta = head[op] || {}
      const idxName = meta._index
      const ix = idxName && indices.get(idxName)
      if (op === 'index' || op === 'create') {
        if (ix && ix.pool) {
          const src = JSON.parse(lines[i + 1])
          const id = meta._id || 'auto-' + Date.now() + '-' + items.length
          const exist = ix.pool.findIndex((d) => d._id === id)
          if (exist >= 0) ix.pool[exist] = { _id: id, _source: src }
          else ix.pool.push({ _id: id, _source: src })
          ix.docs += 1
        } else if (ix) ix.docs += 1
        items.push({ [op]: { _index: idxName, _id: meta._id || 'auto-' + items.length, _version: 1, result: 'created', _shards: { total: 2, successful: 2, failed: 0 }, status: 201 } })
      } else if (op === 'delete') {
        items.push({ delete: { _index: idxName, _id: meta._id, result: 'not_found', _shards: { total: 2, successful: 2, failed: 0 }, status: 404 } })
      }
    }
    return ok({ took: 24, errors: false, items })
  }
  if (method === 'GET' && pathname === '/_mapping' || method === 'GET' && pathname === '/_all/_mapping') {
    const out = {}
    for (const [name, ix] of indices) out[name] = { mappings: ix.mappings }
    return ok(out)
  }
  if (method === 'GET' && pathname === '/_stats' || pathname.startsWith('/_stats?') || pathname.startsWith('/_stats/')) {
    const idxOut = {}
    for (const [name, ix] of indices) {
      if (ix.status === 'closed') continue
      const shards = ix.pri * (1 + ix.rep)
      idxOut[name] = {
        uuid: 'u' + hashSeed(name).toString(16),
        health: ix.health,
        status: ix.status,
        primaries: { docs: { count: Math.round(ix.docs / ix.pri), deleted: Math.round(ix.deleted / ix.pri) }, store: { size_in_bytes: ix.priStoreBytes }, indexing: { index_total: ix.docs, is_throttled: false }, search: { query_total: ix.docs * 2, query_time_in_millis: ix.docs * 3, open_contexts: 0 }, segments: { count: 4 + (hashSeed(name) % 5), memory_in_bytes: 0 } },
        total: { docs: { count: ix.docs, deleted: ix.deleted }, store: { size_in_bytes: ix.storeBytes }, indexing: { index_total: ix.docs }, search: { query_total: ix.docs * 2 } },
        shards: { total: shards, successful: shards, failed: 0 }
      }
    }
    const totalDocs = [...indices.values()].reduce((s, x) => s + (x.status === 'open' ? x.docs : 0), 0)
    return ok({
      _shards: { total: 1, successful: 1, failed: 0 },
      _all: { primaries: { docs: { count: totalDocs, deleted: 4200 }, store: { size_in_bytes: [...indices.values()].reduce((s, x) => s + (x.status === 'open' ? x.priStoreBytes : 0), 0) } }, total: { docs: { count: totalDocs } } },
      indices: idxOut
    })
  }
  if (method === 'GET' && pathname === '/_alias') {
    const out = {}
    for (const [name, ix] of indices) {
      for (const a of ix.aliases) {
        out[a] = out[a] || { aliases: {}, indices: {} }
        out[a].indices[name] = {}
      }
    }
    return ok(out)
  }

  /* 索引级路由 */
  const idxMatch = pathname.match(/^\/([^/_][^/]*)/)
  if (idxMatch) {
    const idxName = decodeURIComponent(idxMatch[1])
    const rest = pathname.slice(idxMatch[0].length)
    const ix = indices.get(idxName)

    if (method === 'PUT' && rest === '') {
      if (ix) return ok({ acknowledged: true, shards_acknowledged: true, index: idxName })
      const s = (body && body.settings) || {}
      const pri = Number(s['index.number_of_shards'] || (s.index && s.index.number_of_shards) || 1)
      const rep = Number(s['index.number_of_replicas'] || (s.index && s.index.number_of_replicas) || 1)
      indices.set(idxName, { name: idxName, health: 'green', status: 'open', pri, rep, docs: 0, deleted: 0, avgBytes: 0, created: Date.now(), live: false, aliases: [], settings: { 'index.number_of_shards': String(pri), 'index.number_of_replicas': String(rep) }, mappings: (body && body.mappings) || { properties: {} } })
      return ok({ acknowledged: true, shards_acknowledged: true, index: idxName })
    }
    if (method === 'DELETE' && rest === '') {
      if (!ix) return notFound('index_not_found_exception', idxName, idxName)
      indices.delete(idxName)
      return ok({ acknowledged: true })
    }
    if (method === 'GET' && rest === '') {
      if (!ix) return notFound('index_not_found_exception', idxName, idxName)
      return ok({ [idxName]: { aliases: Object.fromEntries(ix.aliases.map((a) => [a, {}])), mappings: ix.mappings, settings: { index: { ...ix.settings, uuid: 'u' + hashSeed(idxName).toString(16), version: { created: '9010099' } } } } })
    }
    if (!ix) return notFound('index_not_found_exception', idxName, idxName)

    if (rest === '/_mapping' && method === 'GET') return ok({ [idxName]: { mappings: ix.mappings } })
    if (rest === '/_mapping' && method === 'PUT') {
      mergeDeep(ix.mappings.properties, (body && body.properties) || {})
      return ok({ acknowledged: true })
    }
    if (rest === '/_field_caps' && method === 'GET') return ok(fieldCapsFor(ix))
    if (rest === '/_settings' && method === 'GET') return ok({ [idxName]: { settings: { index: ix.settings } } })
    if (rest === '/_settings' && method === 'PUT') {
      const flat = {}
      flatSettings(body, 'index', flat)
      Object.assign(ix.settings, flat)
      return ok({ acknowledged: true })
    }
    if (rest === '/_search' || rest.startsWith('/_search')) {
      if (ix.status === 'closed') return { status: 400, data: { error: { type: 'index_closed_exception', reason: 'closed', index: idxName } } }
      return ok(searchDocs(ix, method, qs, body))
    }
    if (rest === '/_count') {
      const list = ix.pool ? ix.pool.filter((d) => evalQuery(body && body.query, d)) : []
      return ok({ count: list.length, _shards: { total: ix.pri, successful: ix.pri, skipped: 0, failed: 0 } })
    }
    if (rest === '/_refresh' || rest === '/_flush') return ok({ _shards: { total: ix.pri * (1 + ix.rep), successful: ix.pri * (1 + ix.rep), failed: 0 } })
    if (rest === '/_forcemerge') return ok({ _shards: { total: ix.pri * (1 + ix.rep), successful: ix.pri * (1 + ix.rep), failed: 0 } })
    if (rest === '/_cache/clear') return ok({ _shards: { total: ix.pri * (1 + ix.rep), successful: ix.pri * (1 + ix.rep), failed: 0 } })
    if (rest === '/_close') { ix.status = 'closed'; return ok({ acknowledged: true, shards_acknowledged: true }) }
    if (rest === '/_open') { ix.status = 'open'; return ok({ acknowledged: true, shards_acknowledged: true }) }
    if (rest === '/_alias' && method === 'GET') return ok({ [idxName]: { aliases: Object.fromEntries(ix.aliases.map((a) => [a, {}])) } })
    if (rest === '/_delete_by_query' && method === 'POST') {
      const removed = ix.pool ? ix.pool.filter((d) => evalQuery(body && body.query, d)).length : Math.round(ix.docs * 0.1)
      if (ix.pool) ix.pool = ix.pool.filter((d) => !evalQuery(body && body.query, d))
      ix.docs = Math.max(0, ix.docs - removed)
      ix.deleted += removed
      return ok({ took: 420, timed_out: false, total: removed, deleted: removed, batches: 1, version_conflicts: 0, noops: 0, retries: { bulk: 0, search: 0 }, failures: [] })
    }
    if (rest === '/_doc' && method === 'POST' || rest.startsWith('/_doc/') && method === 'PUT' || rest.startsWith('/_doc/') && method === 'POST') {
      const id = rest.startsWith('/_doc/') ? decodeURIComponent(rest.slice(6)) : 'auto-' + Date.now()
      if (ix.pool) {
        const exist = ix.pool.findIndex((d) => d._id === id)
        const src = body || {}
        if (exist >= 0) ix.pool[exist] = { _id: id, _source: src }
        else ix.pool.push({ _id: id, _source: src })
      }
      ix.docs += 1
      return ok({ _index: idxName, _id: id, _version: 1, result: 'created', _shards: { total: 1 + ix.rep, successful: 1 + ix.rep, failed: 0 }, _seq_no: 1, _primary_term: 1, status: 201 })
    }
    if (rest.startsWith('/_doc/') && method === 'GET') {
      const id = decodeURIComponent(rest.slice(6))
      if (ix.pool) {
        const d = ix.pool.find((x) => x._id === id)
        if (d) return ok({ _index: idxName, _id: id, _version: 1, found: true, _source: d._source })
      }
      return { status: 404, data: { _index: idxName, _id: id, found: false } }
    }
    if (rest.startsWith('/_update/') && method === 'POST') {
      const id = decodeURIComponent(rest.slice(9))
      if (ix.pool && body && body.doc) {
        const d = ix.pool.find((x) => x._id === id)
        if (d) Object.assign(d._source, body.doc)
      }
      return ok({ _index: idxName, _id: id, _version: 2, result: 'updated', _shards: { total: 1 + ix.rep, successful: 1 + ix.rep, failed: 0 }, status: 200 })
    }
    if (rest.startsWith('/_analyze')) {
      const text = (body && body.text) || ''
      const tokens = String(text).split(/\s+/).filter(Boolean).map((tk, i) => ({ token: tk, start_offset: i, end_offset: i + tk.length, type: '<ALPHANUM>', position: i }))
      return ok({ tokens })
    }
    return ok({ acknowledged: true })   // 其余索引级子操作宽松应答
  }

  /* 兜底：未知端点给空对象（demo 不追求全量覆盖） */
  return ok({})
}

const MIN_LATENCY = 6
const MAX_LATENCY = 34

/** demo 请求入口：与 esRequest 同形状应答（真实延迟感 6-34ms） */
export function mockEsRequest(cfg) {
  tick()
  const started = Date.now()
  const method = (cfg.method || 'GET').toUpperCase()
  let pathname = '/'
  let qs = new URLSearchParams()
  try {
    const base = new URL(cfg.url || 'http://demo.moonstone.local:9200')
    const full = base.pathname.replace(/\/$/, '') + (cfg.path || '/')
    const qi = full.indexOf('?')
    pathname = qi >= 0 ? full.slice(0, qi) : full
    qs = new URLSearchParams(qi >= 0 ? full.slice(qi + 1) : '')
  } catch { /* demo url 恒有效，兜底走默认 */ }
  let body = cfg.body
  // 字符串 body 尝试转对象；POST 的 ndjson（_bulk）保持原始字符串
  if (typeof body === 'string' && body && method !== 'POST') {
    try { body = JSON.parse(body) } catch { /* 非 JSON 字符串原样传 */ }
  }
  let res
  try {
    res = route(method, pathname, qs, body)
  } catch (err) {
    return Promise.reject(new Error('演示集群内部错误：' + err.message))
  }
  const latency = MIN_LATENCY + Math.round(Math.random() * (MAX_LATENCY - MIN_LATENCY))
  const cost = Math.max(1, Date.now() - started)
  return new Promise((resolve) => setTimeout(() => {
    const status = res.status || 200
    // text 兜底：真实传输层从 HTTP 体累积文本，模拟器从 data 序列化（控制台/导出消费 text）
    const text = res.text != null ? res.text : (res.data !== null && res.data !== undefined ? JSON.stringify(res.data) : '')
    resolve({ ok: status >= 200 && status < 300, status, costMs: cost + latency, data: res.data, text })
  }, latency))
}
