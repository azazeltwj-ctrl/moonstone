<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { useClusterStore } from '../stores/cluster.js'
import { useUiStore } from '../stores/ui.js'
import CodeJson from '../components/CodeJson.vue'
import Modal from '../components/Modal.vue'

/** REST 控制台（PRD F3）：多 Tab · API 目录补全（方法感知+索引上下文+参数提示）·
 *  分类模板抽屉 · 历史持久化/搜索/重发/cURL · body 字段补全 · 响应行号折叠/raw 切换 */
const cs = useClusterStore()
const ui = useUiStore()

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'HEAD']
const LS_TABS = 'ob-console-tabs'
const LS_ACTIVE = 'ob-console-active'
const LS_HIST = 'ob-console-hist'

let seq = Date.now()
const newTab = (over = {}) => ({
  id: ++seq, method: 'GET', path: '/', body: '', resp: null, busy: false, ...over
})

const tabs = ref(loadTabs())
const activeId = ref(loadActive())
function loadTabs() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_TABS) || 'null')
    if (Array.isArray(arr) && arr.length) return arr.map((t) => ({ ...newTab(), ...t, busy: false, resp: null }))
  } catch {}
  return [newTab()]
}
function loadActive() {
  const v = Number(localStorage.getItem(LS_ACTIVE))
  return tabs.value.some((t) => t.id === v) ? v : tabs.value[0].id
}
function persist() {
  try {
    localStorage.setItem(LS_TABS, JSON.stringify(tabs.value.map(({ resp, busy, ...rest }) => rest)))
    localStorage.setItem(LS_ACTIVE, String(activeId.value))
  } catch {}
}
watch(tabs, persist, { deep: true })
watch(activeId, () => persist())

const active = computed(() => tabs.value.find((t) => t.id === activeId.value) || tabs.value[0])
function addTab() { tabs.value.push(newTab()); activeId.value = tabs.value[tabs.value.length - 1].id }
function closeTab(id) {
  const i = tabs.value.findIndex((t) => t.id === id)
  tabs.value.splice(i, 1)
  if (!tabs.value.length) addTab()
  else if (activeId.value === id) activeId.value = tabs.value[Math.max(0, i - 1)].id
}

/* 激活 Tab 自动滚入可视区（tab 条横向滚动、滚动条隐藏） */
function scrollActiveTab() {
  nextTick(() => {
    document.querySelector('.ctab.on')?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' })
  })
}
watch(activeId, scrollActiveTab)

/* ── API 目录（ES 7/8/9 通用；{index} 段在动态补全时替换为真实索引/别名） ── */
const API_DIR = [
  // cat 系列
  { m: 'GET', p: '/_cat/indices?format=json&v', d: '索引列表' },
  { m: 'GET', p: '/_cat/nodes?format=json&v', d: '节点列表' },
  { m: 'GET', p: '/_cat/shards?format=json&v', d: '分片分布' },
  { m: 'GET', p: '/_cat/shards?format=json&h=index,shard,prirep,state,unassigned.reason', d: '分片与未分配原因' },
  { m: 'GET', p: '/_cat/aliases?format=json&v', d: '别名' },
  { m: 'GET', p: '/_cat/allocation?format=json&v', d: '分片分配统计' },
  { m: 'GET', p: '/_cat/health?v', d: '健康速览' },
  { m: 'GET', p: '/_cat/thread_pool/search?format=json&v', d: 'search 线程池' },
  { m: 'GET', p: '/_cat/thread_pool/write?format=json&v', d: 'write 线程池' },
  { m: 'GET', p: '/_cat/segments?format=json&v', d: '段统计' },
  { m: 'GET', p: '/_cat/recovery?format=json&v', d: '恢复进度' },
  { m: 'GET', p: '/_cat/repositories?format=json&v', d: '快照仓库' },
  { m: 'GET', p: '/_cat/templates?format=json&v', d: '索引模板' },
  { m: 'GET', p: '/_cat/plugins?format=json&v', d: '插件' },
  { m: 'GET', p: '/_cat/pending_tasks?v', d: 'pending 任务' },
  { m: 'GET', p: '/_cat/count?v', d: '全库文档计数' },
  // 集群与节点
  { m: 'GET', p: '/', d: '集群身份' },
  { m: 'GET', p: '/_cluster/health', d: '健康' },
  { m: 'GET', p: '/_cluster/health?level=indices', d: '健康（含索引级）' },
  { m: 'GET', p: '/_cluster/stats', d: '集群统计' },
  { m: 'GET', p: '/_cluster/settings?include_defaults=true&flat_settings=true', d: '集群设置' },
  { m: 'PUT', p: '/_cluster/settings', d: '更新集群设置', body: '{\n  "persistent": {\n    "indices.recovery.max_bytes_per_sec": "80mb"\n  }\n}' },
  { m: 'GET', p: '/_cluster/pending_tasks', d: 'pending 任务' },
  { m: 'POST', p: '/_cluster/reroute', d: '分片路由', body: '{}' },
  { m: 'POST', p: '/_cluster/allocation/explain', d: '未分配原因' },
  { m: 'GET', p: '/_nodes', d: '节点信息' },
  { m: 'GET', p: '/_nodes/stats', d: '节点统计' },
  { m: 'GET', p: '/_nodes/hot_threads?type=cpu', d: '热点线程' },
  { m: 'GET', p: '/_tasks?detailed=true', d: '运行中任务' },
  // 索引管理
  { m: 'PUT', p: '/{index}', d: '创建索引', body: '{\n  "settings": {\n    "number_of_shards": 1,\n    "number_of_replicas": 1\n  }\n}' },
  { m: 'GET', p: '/{index}', d: '索引详情' },
  { m: 'DELETE', p: '/{index}', d: '删除索引', body: '' },
  { m: 'POST', p: '/_aliases', d: '别名操作', body: '{\n  "actions": [\n    { "add": { "index": "logs-2026.12.03", "alias": "logs-current" } }\n  ]\n}' },
  { m: 'GET', p: '/_resolve/index/{pattern}', d: '解析索引/别名' },
  // 文档与查询
  { m: 'GET', p: '/{index}/_search', d: '检索（URI q）' },
  { m: 'POST', p: '/{index}/_search', d: '检索（DSL）', body: '{\n  "size": 20,\n  "query": {\n    "match_all": {}\n  }\n}' },
  { m: 'GET', p: '/{index}/_count', d: '命中计数' },
  { m: 'GET', p: '/{index}/_doc/{id}', d: '按 id 取文档' },
  { m: 'POST', p: '/{index}/_doc', d: '写入文档' },
  { m: 'POST', p: '/{index}/_update/{id}', d: '局部更新', body: '{\n  "doc": {\n    "status": "shipped"\n  }\n}' },
  { m: 'DELETE', p: '/{index}/_doc/{id}', d: '删除文档' },
  { m: 'POST', p: '/{index}/_delete_by_query', d: '按查询删除', body: '{\n  "query": {\n    "term": { "level": "DEBUG" }\n  }\n}' },
  { m: 'POST', p: '/{index}/_update_by_query', d: '按查询更新', body: '{\n  "query": {\n    "term": { "status": "pending" }\n  },\n  "script": {\n    "source": "ctx._source.status = \'shipped\'"\n  }\n}' },
  { m: 'POST', p: '/_bulk', d: '批量写入（ndjson）' },
  { m: 'POST', p: '/_reindex', d: '重建索引', body: '{\n  "source": { "index": "src-index" },\n  "dest": { "index": "dst-index" }\n}' },
  // 分析调优
  { m: 'GET', p: '/{index}/_field_caps?fields=*', d: '字段与类型' },
  { m: 'POST', p: '/{index}/_analyze', d: '试分词', body: '{\n  "analyzer": "standard",\n  "text": "月光石观测台"\n}' },
  { m: 'POST', p: '/_analyze', d: '试分词（无索引上下文）', body: '{\n  "analyzer": "standard",\n  "text": "moonstone console"\n}' },
  { m: 'GET', p: '/{index}/_termvectors/{id}', d: '词项向量' },
  // 快照
  { m: 'GET', p: '/_snapshot', d: '仓库列表' },
  { m: 'GET', p: '/_cat/snapshots/{repo}?format=json&v', d: '快照列表' },
  { m: 'PUT', p: '/_snapshot/{repo}', d: '创建仓库', body: '{\n  "type": "fs",\n  "settings": {\n    "location": "/var/backups/es"\n  }\n}' },
  { m: 'PUT', p: '/_snapshot/{repo}/{snap}?wait_for_completion=true', d: '拍快照' },
  { m: 'POST', p: '/_snapshot/{repo}/{snap}/_restore?wait_for_completion=true', d: '恢复快照', body: '{\n  "indices": "*",\n  "rename_pattern": "(.+)",\n  "rename_replacement": "restored-$1"\n}' },
  { m: 'DELETE', p: '/_snapshot/{repo}/{snap}', d: '删除快照' }
]

/* 索引级子操作（动态补全：{index} 替换为真实索引/别名） */
const INDEX_SUBOPS = [
  { m: 'GET', s: '/_search', d: '检索（URI q）' },
  { m: 'POST', s: '/_search', d: '检索（DSL）' },
  { m: 'GET', s: '/_count', d: '命中计数' },
  { m: 'GET', s: '/_mapping', d: '映射' },
  { m: 'PUT', s: '/_mapping', d: '更新映射' },
  { m: 'GET', s: '/_settings', d: '索引设置' },
  { m: 'PUT', s: '/_settings', d: '更新设置' },
  { m: 'POST', s: '/_refresh', d: '手动刷新' },
  { m: 'POST', s: '/_flush', d: '落盘' },
  { m: 'POST', s: '/_forcemerge', d: '强制合并段' },
  { m: 'POST', s: '/_cache/clear', d: '清缓存' },
  { m: 'POST', s: '/_open', d: '打开索引' },
  { m: 'POST', s: '/_close', d: '关闭索引' },
  { m: 'POST', s: '/_doc', d: '写入文档' },
  { m: 'GET', s: '/_field_caps?fields=*', d: '字段与类型' },
  { m: 'POST', s: '/_analyze', d: '试分词' },
  { m: 'POST', s: '/_delete_by_query', d: '按查询删除' },
  { m: 'POST', s: '/_update_by_query', d: '按查询更新' }
]

/* 参数提示：按端点家族 */
const CAT_PARAMS = ['format=json', 'v', 'h=index,shard,state', 'bytes=b', 's=index']
const SEARCH_PARAMS = ['size=50', 'from=0', '_source=true', 'track_total_hits=true', 'sort=_doc', 'timeout=30s']
const GENERAL_PARAMS = ['filter_path=', 'pretty', 'error_trace', 'human']
function paramHintsFor(p) {
  const fam = p.includes('_cat') ? CAT_PARAMS : (p.includes('_search') || p.includes('_count')) ? SEARCH_PARAMS : GENERAL_PARAMS
  return fam.filter((x) => !p.includes(x.split('=')[0] + '='))
}

/* 补全引擎：输入为当前路径；返回 { items, params } —— items 候选端点，params 参数提示 */
const idxNames = computed(() => {
  const set = new Set(cs.indexRows.map((r) => r.index))
  for (const a of cs.aliases) if (a.alias) set.add(a.alias)
  return [...set].filter((n) => n && /^[A-Za-z0-9_.@*-]+$/.test(n)).slice(0, 400)
})
const pathCompletion = computed(() => {
  const raw = (active.value.path || '').trim()
  const input = raw.startsWith('/') ? raw : '/' + raw
  const hasQuery = input.includes('?')
  const basePath = hasQuery ? input.slice(0, input.indexOf('?')) : input
  const m = /^\/([^/]+)/.exec(basePath)
  const firstSeg = m && m[1]
  const isKnownFirst = firstSeg && (firstSeg.startsWith('_') || idxNames.value.includes(firstSeg) || firstSeg.includes('*'))

  // 参数态：已带 ? 或精确命中某端点 → 提示参数
  const exactStatic = API_DIR.some((x) => x.p === basePath)
  const exactIndex = idxNames.value.includes(basePath.slice(1))
  if (hasQuery || exactStatic || exactIndex) {
    return { items: [], params: paramHintsFor(basePath) }
  }

  const items = []
  // 静态目录前缀匹配（{index}/{repo} 等占位条目由动态索引段与模板抽屉接管，不进补全）
  if (basePath === '/' || (firstSeg && firstSeg.startsWith('_')) || !isKnownFirst) {
    for (const x of API_DIR) {
      if (x.p.includes('{')) continue
      if (x.p !== basePath && x.p.startsWith(basePath)) items.push(x)
    }
  }
  // 索引上下文：input 是某索引/别名本身或其前缀 → 展开该索引的子操作
  const ctxName = firstSeg && !firstSeg.startsWith('_') ? firstSeg : null
  if (ctxName && (idxNames.value.includes(ctxName) || basePath.endsWith('/'))) {
    if (basePath === '/' + ctxName || basePath === '/' + ctxName + '/') {
      for (const o of INDEX_SUBOPS) items.push({ m: o.m, p: '/' + ctxName + o.s, d: o.d })
    } else if (basePath.startsWith('/' + ctxName + '/_')) {
      const tail = basePath.slice(('/' + ctxName).length)
      for (const o of INDEX_SUBOPS) {
        if (o.s.startsWith(tail)) items.push({ m: o.m, p: '/' + ctxName + o.s, d: o.d })
      }
    }
  } else if (basePath !== '/' && items.length < 8) {
    // 无上下文时补一层索引名提示（输入前缀命中索引/别名 → 其子操作首项）
    for (const n of idxNames.value) {
      if (('/' + n).startsWith(basePath)) {
        for (const o of INDEX_SUBOPS.slice(0, 3)) items.push({ m: o.m, p: '/' + n + o.s, d: o.d })
      }
    }
  }
  return { items: items.slice(0, 60), params: [] }
})
const pathItems = computed(() => pathCompletion.value.items)
const pathParams = computed(() => pathCompletion.value.params)
const pathDd = ref(false)
const pathHi = ref(-1)
function pickPath(p) { active.value.path = p; pathDd.value = false; pathHi.value = -1 }
function pickParam(p) {
  const t = active.value
  t.path = t.path.includes('?') ? t.path + '&' + p : t.path + '?' + p
}
function movePathHi(d) {
  const n = pathItems.value.length + pathParams.value.length
  if (!pathDd.value || !n) return
  pathHi.value = pathHi.value < 0 ? (d > 0 ? 0 : n - 1) : (pathHi.value + d + n) % n
}
function onPathEnter() {
  const nItems = pathItems.value.length
  if (pathDd.value && pathHi.value >= 0) {
    if (pathHi.value < nItems && pathItems.value[pathHi.value]) { pickPath(pathItems.value[pathHi.value].p); return }
    const pi = pathParams.value[pathHi.value - nItems]
    if (pi) { pickParam(pi); return }
  }
  send(active.value)
}
watch(() => active.value.path, () => { pathHi.value = -1 })
watch(activeId, () => { methodDd.value = false; pathDd.value = false; pathHi.value = -1 })

/* ── body 补全：DSL 关键字 + 当前索引字段（field_caps 懒缓存） ── */
const DSL_KEYWORDS = [
  'query', 'match', 'match_phrase', 'term', 'terms', 'range', 'exists', 'bool',
  'must', 'should', 'must_not', 'filter', 'nested', 'path', 'aggs', 'aggregations',
  'size', 'from', 'sort', '_source', 'track_total_hits', 'highlight', 'collapse',
  'script', 'match_all', 'fields', 'gte', 'lte', 'value', 'minimum_should_match'
].map((k) => ({ label: k, type: 'keyword' }))
const fieldCache = new Map()
const fieldItems = ref([])
function idxOfPath(p) {
  const m = /^\/([^/?]+)/.exec(p || '')
  const seg = m && m[1]
  return seg && !seg.startsWith('_') ? decodeURIComponent(seg) : null
}
async function ensureFields(p) {
  const idx = idxOfPath(p)
  if (!idx || fieldCache.has(idx)) { fieldItems.value = fieldCache.get(idx) || []; return }
  fieldCache.set(idx, [])
  try {
    const r = await window.obsidian.dataMapping(idx)
    if (r && r.ok && Array.isArray(r.fields)) {
      const items = []
      const walk = (fs) => {
        for (const f of fs || []) {
          if (f.f) items.push({ label: f.f, detail: f.ty, type: 'property' })
          if (f.kids) walk(f.kids)
        }
      }
      walk(r.fields)
      fieldCache.set(idx, items)
      if (idxOfPath(active.value.path) === idx) fieldItems.value = items
    }
  } catch { /* 字段拉取失败不影响补全主路径 */ }
}
const bodyCompletions = computed(() => [...fieldItems.value, ...DSL_KEYWORDS])
watch(() => active.value.path, (p) => ensureFields(p))

/* ── C1 快捷请求模板：分类抽屉 + 搜索（试分词/集群/cat/索引/文档/调优） ── */
const TEMPLATE_GROUPS = [
  { g: 'cat 系列', items: API_DIR.filter((x) => x.p.startsWith('/_cat/')).slice(0, 10).map((x) => ({ ...x })) },
  { g: '集群与节点', items: API_DIR.filter((x) => x.p.startsWith('/_cluster/') || x.p === '/' || x.p.startsWith('/_nodes') || x.p.startsWith('/_tasks')).slice(0, 10).map((x) => ({ ...x })) },
  { g: '索引管理', items: [
    { m: 'PUT', p: '/{index}', d: '创建索引（替换 {index}）', body: '{\n  "settings": {\n    "number_of_shards": 1,\n    "number_of_replicas": 1\n  }\n}' },
    { m: 'POST', p: '/_aliases', d: '别名切换', body: '{\n  "actions": [\n    { "add": { "index": "logs-2026.12.03", "alias": "logs-current" } }\n  ]\n}' },
    { m: 'POST', p: '/{index}/_refresh', d: '手动刷新' },
    { m: 'POST', p: '/{index}/_forcemerge?max_num_segments=1', d: '合并到单段' },
    { m: 'PUT', p: '/{index}/_settings', d: '更新设置', body: '{\n  "index": {\n    "number_of_replicas": 0\n  }\n}' }
  ] },
  { g: '文档与查询', items: [
    { m: 'POST', p: '/{index}/_search', d: 'DSL 检索', body: '{\n  "size": 20,\n  "query": {\n    "bool": {\n      "must": [\n        { "match": { "message": "error" } }\n      ],\n      "filter": [\n        { "range": { "@timestamp": { "gte": "now-1h" } } }\n      ]\n    }\n  },\n  "sort": [\n    { "@timestamp": "desc" }\n  ]\n}' },
    { m: 'GET', p: '/{index}/_doc/{id}', d: '按 id 取文档' },
    { m: 'POST', p: '/{index}/_update/{id}', d: '局部更新', body: '{\n  "doc": {\n    "status": "shipped"\n  }\n}' },
    { m: 'POST', p: '/_bulk', d: '批量写入（ndjson）' }
  ] },
  { g: '分析调优', items: [
    { m: 'POST', p: '/{index}/_analyze', d: '试分词', body: '{\n  "analyzer": "ik_max_word",\n  "text": "月光石观测台"\n}' },
    { m: 'GET', p: '/{index}/_field_caps?fields=*', d: '字段与类型' },
    { m: 'GET', p: '/_nodes/hot_threads?type=cpu', d: '热点线程' },
    { m: 'GET', p: '/_cluster/allocation/explain', d: '未分配原因' },
    { m: 'GET', p: '/_tasks?detailed=true&actions=*search', d: '运行中任务' }
  ] }
]
const tplOpen = ref(false)
const tplSearch = ref('')
const tplFiltered = computed(() => {
  const q = tplSearch.value.trim().toLowerCase()
  if (!q) return TEMPLATE_GROUPS
  return TEMPLATE_GROUPS
    .map((g) => ({ g: g.g, items: g.items.filter((x) => (x.p + ' ' + x.d).toLowerCase().includes(q)) }))
    .filter((g) => g.items.length)
})
function applyTpl(item) {
  const tab = active.value
  tab.method = item.m
  tab.path = item.p.replace('{index}', idxOfPath(tab.path) || 'orders').replace('{id}', '1').replace('{repo}', 'demo-fs-backup').replace('{snap}', 'snap-2026.12.02').replace('{pattern}', 'logs-*')
  tab.body = item.body || ''
  tplOpen.value = false
}

/* ── 发送（主进程代理：认证自动携带 · 30s 超时） ── */
async function send(tab) {
  if (!tab) return
  const body = tab.method === 'GET' || tab.method === 'HEAD' || !tab.body.trim() ? undefined : tab.body
  if (body !== undefined) {
    try { JSON.parse(body) } catch (e) { ui.toast('请求体不是合法 JSON：' + e.message, 'err'); return }
  }
  tab.busy = true
  try {
    const r = await window.obsidian.esRequest({ method: tab.method, path: tab.path.startsWith('/') ? tab.path : '/' + tab.path, body, timeoutMs: 30000 })
    const text = r.text || ''
    let pretty = text
    try { pretty = JSON.stringify(JSON.parse(text), null, 2) } catch {}
    tab.resp = { status: r.status, ok: r.ok, costMs: r.costMs, text: pretty.slice(0, 2_000_000), raw: text.slice(0, 2_000_000) }
    pushHistory({ ts: Date.now(), method: tab.method, path: tab.path, body: body || '', status: r.status })
  } catch (e) {
    tab.resp = { status: 0, ok: false, costMs: 0, text: String(e.message || e), raw: String(e.message || e) }
  } finally {
    tab.busy = false
    respRaw.value = false
    persist()
  }
}

/* ── 响应面板：4xx/5xx 分色 · raw/pretty · 复制 · 折叠 ── */
const respRaw = ref(false)
const respFolded = ref(false)
const respPaneRef = ref(null)
function statusClass(s) {
  if (!s) return 'err'
  if (s >= 200 && s < 300) return 'ok'
  if (s >= 300 && s < 500) return 'warn'
  return 'err'
}
function copyResponse() {
  const resp = active.value.resp
  if (!resp) return
  navigator.clipboard.writeText(resp.text).then(() => ui.toast('响应已复制', 'ok'), () => {})
}
function toggleRespMode() { respRaw.value = !respRaw.value }
function toggleFold() {
  respFolded.value = !respFolded.value
  if (!respPaneRef.value) return
  if (respFolded.value) respPaneRef.value.foldAll()
  else respPaneRef.value.unfoldAll()
}
const respDisplay = computed(() => {
  const resp = active.value.resp
  if (!resp) return ''
  return respRaw.value ? (resp.raw ?? resp.text) : resp.text
})
watch(activeId, () => { respRaw.value = false })

/* ── 历史（按集群存储 · 搜索 · 重发 · 复制 cURL） ── */
const histOpen = ref(false)
const history = ref(loadHist())
const histSearch = ref('')
const histFiltered = computed(() => {
  const q = histSearch.value.trim().toLowerCase()
  if (!q) return history.value
  return history.value.filter((h) => (h.method + ' ' + h.path + ' ' + h.body).toLowerCase().includes(q))
})
function histKey() { return LS_HIST + ':' + (cs.health && cs.health.cluster_uuid ? cs.health.cluster_uuid : 'unknown') }
function loadHist() {
  try { return JSON.parse(localStorage.getItem(histKey()) || '[]') } catch { return [] }
}
function persistHist() { try { localStorage.setItem(histKey(), JSON.stringify(history.value.slice(0, 100))) } catch {} }
function pushHistory(item) {
  if (history.value[0] && history.value[0].method === item.method && history.value[0].path === item.path && history.value[0].body === item.body) {
    history.value[0] = item   // 同请求只更新最新状态
  } else history.value.unshift(item)
  if (history.value.length > 100) history.value.length = 100
  persistHist()
}
watch(histOpen, (v) => { if (v) { history.value = loadHist(); histSearch.value = '' } })

function resend(h) {
  const t = tabs.value.find((x) => x.id === activeId.value)
  t.method = h.method; t.path = h.path; t.body = h.body
  send(t)
}
const curlText = ref('')
function copyCurl(h) {
  const host = (ui.conn && ui.conn.url) || ''
  curlText.value = `curl -X ${h.method} '${host}${h.path}'${h.body ? ` -H 'Content-Type: application/json' -d '${h.body.replace(/'/g, `'\\''`)}'` : ''}`
  navigator.clipboard.writeText(curlText.value).then(() => ui.toast('cURL 已复制', 'ok'), () => {})
}
const delConfirm = ref(false)
function clearHist() { history.value = []; persistHist(); delConfirm.value = false }

/* ── 方法下拉（自绘：原生 select 弹层在 Windows 上无法定制主题） ── */
const methodDd = ref(false)
function pickMethod(m) { active.value.method = m; methodDd.value = false }

function onDocClick(e) {
  if (methodDd.value && !e.target.closest('.req-method-wrap')) methodDd.value = false
  if (pathDd.value && !e.target.closest('.req-path')) pathDd.value = false
  if (histOpen.value && !e.target.closest('.float-drawer') && !e.target.closest('.view-head')) histOpen.value = false
  if (tplOpen.value && !e.target.closest('.float-drawer') && !e.target.closest('.view-head')) tplOpen.value = false
}
onMounted(() => {
  // 无保存 Tab 时预填常用端点
  if (tabs.value.length === 1 && tabs.value[0].path === '/' && !tabs.value[0].resp) tabs.value[0].path = '/_cluster/health'
  ensureFields(active.value.path)
  document.addEventListener('click', onDocClick)
})
onBeforeUnmount(() => document.removeEventListener('click', onDocClick))
</script>

<template>
  <div class="view-col">
    <div class="view-head">
      <div class="ob-toolbar" style="margin-bottom:12px">
        <!-- Tab 条：滚动区只含页签，加号固定右端与历史按钮相邻 -->
        <div class="console-tabs-wrap">
          <div class="console-tabs">
            <span v-for="t in tabs" :key="t.id" class="ctab" :class="{ on: t.id === activeId }" @click="activeId = t.id">
              <span class="ctab-m">{{ t.method }}</span>
              <span class="ctab-p mono">{{ t.path }}</span>
              <svg class="ic ctab-x" @click.stop="closeTab(t.id)"><use href="#i-x"/></svg>
            </span>
          </div>
          <button type="button" class="ctab-add" title="新建 Tab" @click="addTab">+</button>
        </div>
        <button type="button" class="btn xs" :class="{ on: tplOpen }" @click="tplOpen = !tplOpen; histOpen = false">
          <svg class="ic" style="width:12px;height:12px"><use href="#i-zap"/></svg>模板
        </button>
        <button type="button" class="btn xs" :class="{ on: histOpen }" @click="histOpen = !histOpen; tplOpen = false">
          <svg class="ic" style="width:12px;height:12px"><use href="#i-clock"/></svg>历史
        </button>
      </div>

      <!-- 模板抽屉：分类 + 搜索，锚定工具栏下方 -->
      <div v-if="tplOpen" class="float-drawer hist-float tpl-drawer">
        <div class="hist-h">
          <span>API 模板</span>
          <input v-model="tplSearch" type="text" class="tpl-search" placeholder="搜索端点或说明">
        </div>
        <div v-for="g in tplFiltered" :key="g.g" class="tpl-group">
          <div class="tpl-g-h">{{ g.g }}</div>
          <div v-for="(t, i) in g.items" :key="g.g + i" class="tpl-row" @click="applyTpl(t)">
            <span class="pill pcm mono" :class="'m-' + t.m.toLowerCase()">{{ t.m }}</span>
            <span class="mono hp">{{ t.p }}</span>
            <span class="grow"></span>
            <span class="cnt">{{ t.d }}</span>
          </div>
        </div>
        <div v-if="!tplFiltered.length" class="hist-empty">无匹配模板</div>
      </div>

      <!-- 历史抽屉：锚定工具栏下方，不随主区滚动 -->
      <div v-if="histOpen" class="float-drawer hist-float">
        <div class="hist-h">
          <span>请求历史（当前集群 · 最多 100 条）</span>
          <input v-model="histSearch" type="text" class="tpl-search" placeholder="搜索方法/路径/请求体">
          <button type="button" class="btn xs danger" @click="delConfirm = true">清空</button>
        </div>
        <div v-if="!histFiltered.length" class="hist-empty">暂无历史</div>
        <div v-for="(h, i) in histFiltered" :key="h.ts + '' + i" class="hist-row" @click="resend(h)">
          <span class="pill" :class="statusClass(h.status)">{{ h.status }}</span>
          <span class="mono hm">{{ h.method }}</span>
          <span class="mono hp">{{ h.path }}</span>
          <span class="grow"></span>
          <span class="cnt">{{ new Date(h.ts).toLocaleString('zh-CN', { hour12: false }) }}</span>
          <button type="button" class="btn xs" title="复制 cURL" @click.stop="copyCurl(h)">cURL</button>
        </div>
      </div>
    </div>

    <div class="view-scroll console-body">
      <!-- 请求区：方法 + 路径 + 发送 一体化地址栏 -->
      <div class="console-req req-bar">
        <div class="req-method-wrap">
          <button type="button" class="req-method" :class="'m-' + active.method.toLowerCase()" @click.stop="methodDd = !methodDd">
            <span>{{ active.method }}</span>
            <svg class="ic m-tri" :class="{ rot: methodDd }"><use href="#i-chev-d"/></svg>
          </button>
          <div v-if="methodDd" class="method-dd">
            <button v-for="m in METHODS" :key="m" type="button" class="method-item" :class="['m-' + m.toLowerCase(), { on: m === active.method }]" @click="pickMethod(m)">{{ m }}</button>
          </div>
        </div>
        <span class="req-path" :data-pdd="String(pathDd)" :data-ni="pathItems.length" :data-np="pathParams.length">
          <input v-model="active.path" type="text" class="mono" spellcheck="false" placeholder="/_cluster/health"
            @focus="pathDd = true" @keydown.down.prevent="movePathHi(1)" @keydown.up.prevent="movePathHi(-1)"
            @keydown.enter="onPathEnter" @keydown.esc="pathDd = false"
            @keydown.tab.prevent="pathHi >= 0 && pathHi < pathItems.length && pickPath(pathItems[pathHi].p)">
          <div v-if="pathDd && (pathItems.length || pathParams.length)" class="path-dd">
            <template v-if="pathItems.length">
              <div v-for="(it, i) in pathItems" :key="it.p" class="path-item" :class="{ on: i === pathHi }"
                @mousedown.prevent="pickPath(it.p)" @mouseenter="pathHi = i">
                <span class="pill pcm mono" :class="'m-' + it.m.toLowerCase()">{{ it.m }}</span>
                <span class="mono pi-p">{{ it.p }}</span>
                <span class="pi-d">{{ it.d }}</span>
              </div>
            </template>
            <template v-if="pathParams.length">
              <div class="path-param-h">查询参数</div>
              <div v-for="(p, i) in pathParams" :key="p" class="path-item param-item mono" :class="{ on: pathItems.length + i === pathHi }"
                @mousedown.prevent="pickParam(p)" @mouseenter="pathHi = pathItems.length + i">+ {{ p }}</div>
            </template>
          </div>
        </span>
        <span class="kwrap" style="display:inline-flex">
          <button type="button" class="btn primary send-btn" style="border-radius:0 10px 10px 0" :disabled="active.busy" @click="send(active)">
            {{ active.busy ? '…' : '发送' }}
          </button>
        </span>
      </div>

      <div class="console-grid" :class="{ 'no-body': active.method === 'GET' || active.method === 'HEAD' }">
        <div v-if="active.method !== 'GET' && active.method !== 'HEAD'" class="console-pane">
          <div class="console-sec-h">请求体（JSON）<span class="hint" style="margin-left:auto">Ctrl+Enter 发送 · 字段自动补全</span></div>
          <CodeJson class="pane-editor" v-model="active.body" :dark="ui.theme !== 'glacial'" fill :line-numbers="true" :fold="true"
            :completions="bodyCompletions" placeholder='{"query": {"match_all": {}}}' @send="send(active)" />
        </div>
        <div class="console-pane console-resp">
          <div class="console-sec-h">
            响应
            <template v-if="active.resp">
              <span class="pill" :class="statusClass(active.resp.status)">{{ active.resp.status || 'ERR' }}</span>
              <span class="cnt">{{ active.resp.costMs }}ms</span>
            </template>
            <span class="grow"></span>
            <template v-if="active.resp">
              <button type="button" class="rsp-ic" :class="{ on: respRaw }" :title="respRaw ? '切回格式化' : '原始文本'" @click="toggleRespMode">
                <svg class="ic"><use href="#i-code"/></svg>
              </button>
              <button type="button" class="rsp-ic" title="复制响应" @click="copyResponse">
                <svg class="ic"><use href="#i-copy"/></svg>
              </button>
              <button type="button" class="rsp-ic" :class="{ on: respFolded }" title="折叠/展开全部" @click="toggleFold">
                <svg class="ic"><use href="#i-fold"/></svg>
              </button>
            </template>
            <span class="hint" style="margin-left:8px">{{ active.resp ? (active.resp.text ? active.resp.text.length.toLocaleString('zh-CN') + ' 字符' : '') : '' }}</span>
          </div>
          <div v-if="!active.resp" class="console-empty">发送请求后这里显示响应（状态码 · 耗时 · 格式化 JSON）</div>
          <CodeJson v-else ref="respPaneRef" class="pane-editor" :model-value="respDisplay" :dark="ui.theme !== 'glacial'" fill :line-numbers="true" :fold="true" />
        </div>
      </div>
    </div>

    <Modal v-if="delConfirm" title="清空请求历史" icon="i-alert" danger confirm-text="清空" @confirm="clearHist" @close="delConfirm = false">
      <template #body><div>将清除当前集群的全部请求历史（最多 100 条），此操作不可恢复。</div></template>
    </Modal>
  </div>
</template>

<style scoped>
.console-tabs-wrap{display:flex; align-items:center; gap:6px; flex:1; min-width:0}
.console-tabs{display:flex; gap:6px; align-items:center; overflow-x:auto; flex:1; min-width:0; scrollbar-width:none}
.console-tabs::-webkit-scrollbar{display:none; height:0}
.ctab{display:inline-flex; align-items:center; gap:7px; background:var(--panel); border:1px solid var(--border);
  border-radius:8px; padding:5px 9px; cursor:pointer; max-width:280px; flex:none}
.ctab.on{border-color:var(--accent); background:var(--accent-soft)}
.ctab-m{font-size:10.5px; font-weight:700; color:var(--accent)}
.ctab-p{font-size:11.5px; color:var(--fg2); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:170px}
.ctab-x{width:11px; height:11px; color:var(--fg3); flex:none}
.ctab-x:hover{color:var(--red)}
.ctab-add{border:1px dashed var(--border); background:none; color:var(--fg3); border-radius:8px; padding:4px 10px; font-size:13px; cursor:pointer; flex:none}
.ctab-add:hover{color:var(--accent); border-color:var(--accent)}

/* 一体化请求栏：方法+路径+发送 融合为地址栏 */
.console-body{display:flex; flex-direction:column; gap:12px; padding-bottom:18px; flex:1; min-height:0}
.req-bar{display:flex; align-items:stretch; background:var(--panel); border:1px solid var(--border); border-radius:10px; overflow:visible}
.req-method-wrap{position:relative; width:118px; flex:none; display:flex}
.req-method{flex:1; display:flex; align-items:center; justify-content:space-between; gap:6px; border:none; border-right:1px solid var(--border);
  background:transparent; border-radius:0; font-weight:700; padding:9px 11px; font-size:12.5px; cursor:pointer; color:var(--fg);
  font-family:ui-monospace,'Cascadia Mono',Consolas,monospace}
.req-method .m-tri{width:11px; height:11px; color:var(--fg3); transition:transform 150ms}
.req-method .m-tri.rot{transform:rotate(180deg)}
.method-dd{position:absolute; top:calc(100% + 6px); left:0; min-width:132px; z-index:70;
  background-image:linear-gradient(var(--chrome), var(--chrome)); background-color:var(--bg);
  border:1px solid var(--border); border-radius:9px; box-shadow:0 14px 40px rgba(0,0,0,.45); padding:5px; display:flex; flex-direction:column; gap:1px}
.method-item{display:block; width:100%; border:none; background:none; text-align:left; padding:7px 11px; border-radius:6px;
  font-size:12px; font-weight:700; color:var(--fg2); cursor:pointer;
  font-family:ui-monospace,'Cascadia Mono',Consolas,monospace}
.method-item:hover{background:var(--hoverbg); color:var(--fg)}
.method-item.on{background:var(--accent-soft)}
.req-bar .req-path{flex:1; position:relative; display:block}
.req-bar .req-path input{width:100%; height:100%; background:transparent; border:none; border-radius:0;
  padding:9px 12px; font-size:12.5px; color:var(--fg)}
.req-bar .req-path input:focus{outline:none}
.path-dd{position:absolute; top:calc(100% + 6px); left:0; right:0; z-index:70; max-height:340px; overflow-y:auto;
  background-image:linear-gradient(var(--chrome), var(--chrome)); background-color:var(--bg);
  border:1px solid var(--border); border-radius:9px; box-shadow:0 14px 40px rgba(0,0,0,.45); padding:5px}
.path-item{display:flex; align-items:center; gap:8px; padding:6px 10px; border-radius:6px; cursor:pointer; font-size:12px; color:var(--fg2)}
.path-item:hover, .path-item.on{background:var(--hoverbg); color:var(--fg)}
.path-item.on{background:var(--accent-soft)}
.pi-p{overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; min-width:0}
.pi-d{font-size:11px; color:var(--fg3); flex:none; max-width:30%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.pcm{font-size:10px; font-weight:700; padding:1px 6px; border-radius:5px; flex:none; font-family:ui-monospace,'Cascadia Mono',Consolas,monospace}
.path-param-h{font-size:11px; color:var(--fg3); padding:6px 10px 3px; border-top:1px solid var(--border); margin-top:4px}
.param-item{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace}
.req-bar .send-btn{border:none; border-radius:0 10px 10px 0; font-weight:650; padding:0 18px; flex:none}
.m-get{color:var(--green)!important; font-weight:700}
.m-post{color:var(--data)!important; font-weight:700}
.m-put{color:var(--yellow)!important; font-weight:700}
.m-delete{color:var(--red)!important; font-weight:700}
.m-head{color:var(--violet)!important; font-weight:700}

/* 状态分色：2xx 绿 / 3xx·4xx 黄 / 5xx·0 红 */
.pill.warn{color:var(--yellow)}
.pill.err{color:var(--red)}

/* 响应工具钮 */
.rsp-ic{display:inline-flex; align-items:center; justify-content:center; width:22px; height:22px; border:none;
  background:none; border-radius:6px; color:var(--fg3); cursor:pointer}
.rsp-ic:hover{background:var(--hoverbg); color:var(--fg)}
.rsp-ic.on{color:var(--accent); background:var(--accent-soft)}
.rsp-ic .ic{width:13px; height:13px}

/* 左右分栏：请求体 | 响应。行高 minmax(0,1fr) 约束行=容器高，滚动收进编辑器内部 */
.console-grid{display:grid; grid-template-columns:2fr 3fr; grid-template-rows:minmax(0,1fr); gap:12px; flex:1; min-height:0}
.console-grid.no-body{grid-template-columns:1fr}
.console-pane{display:flex; flex-direction:column; min-width:0; min-height:0;
  background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:10px 12px}
.console-pane .pane-editor{flex:1; min-height:0; display:flex; flex-direction:column}
.console-pane .pane-editor :deep(.cm-host){flex:1; min-height:0; overflow:auto}
.console-sec-h{display:flex; align-items:center; gap:9px; font-size:12px; color:var(--fg3); margin-bottom:8px; flex:none}
.console-empty{flex:1; display:flex; align-items:center; justify-content:center; color:var(--fg3); font-size:12.5px;
  border:1px dashed var(--border); border-radius:10px}

/* 抽屉（历史/模板共用）：锚定 view-head（position:relative）下方、请求栏之下弹出，不遮发送按钮 */
.view-head{position:relative}
.float-drawer{background-image:linear-gradient(var(--chrome), var(--chrome)); background-color:var(--bg);
  border:1px solid var(--border); border-radius:12px; padding:10px 12px}
.hist-float{position:absolute; top:calc(100% + 56px); right:0; width:min(680px, 100%); z-index:80;
  box-shadow:0 18px 48px rgba(0,0,0,.45); max-height:min(480px, calc(100vh - 220px)); overflow-y:auto}
.hist-h{display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:12px; color:var(--fg2); padding:2px 4px 8px}
.tpl-search{flex:1; min-width:0; background:var(--panel); border:1px solid var(--border); border-radius:7px;
  padding:5px 10px; font-size:12px; color:var(--fg)}
.tpl-search:focus{outline:none; border-color:var(--accent)}
.hist-empty{padding:12px; color:var(--fg3); font-size:12px}
.hist-row{display:flex; align-items:center; gap:9px; padding:6px 8px; border-radius:8px; cursor:pointer; font-size:12px}
.hist-row:hover{background:var(--hoverbg)}
.hist-row .hm{width:44px; flex:none; font-weight:700}
.hist-row .hp{overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:46%; color:var(--fg)}
.hist-row .cnt{font-size:11px; color:var(--fg3); flex:none}
.tpl-g-h{font-size:11px; color:var(--fg3); padding:8px 4px 4px; letter-spacing:.4px}
.tpl-row{display:flex; align-items:center; gap:9px; padding:6px 8px; border-radius:8px; cursor:pointer; font-size:12px}
.tpl-row:hover{background:var(--hoverbg)}
.tpl-row .hp{overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; min-width:0; color:var(--fg)}
.tpl-row .cnt{font-size:11px; color:var(--fg3); flex:none; max-width:34%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
</style>
