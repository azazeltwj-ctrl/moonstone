<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useUiStore } from '../stores/ui.js'
import { useClusterStore } from '../stores/cluster.js'
import EasyIsland from '../components/EasyIsland.vue'
import { Combobox as EuCombobox, SlidePagination as EuSlidePag, AnimatedTabs as EuATabs } from '../../../easyui/index.js'

/**
 * 数据查询：Discover 式索引数据浏览。
 * - 字段清单为 Discover 口径：元字段只留 _id/_index，text 多字段并入父字段（text≈keyword）
 * - 搜索语义 v3（主进程 buildQuery，2026-11-20 定稿）：查询模式下拉内嵌在搜索框里显式二选一
 *   （ob-dq-mode 持久化）——语义查询=字段:值(包含)/字段::值(等于)/and·or；
 *   DSL 查询=整段 ES query JSON（省略外层 {} 自动补全）。不靠文本前缀约定：
 *   语义模式输入 {…} 直接报错引导切模式。字段类型表 kinds 随请求下发（类型感知子句 + 嵌套自动包 nested）。
 * - 嵌套/对象字段：字段清单可展开下级（kids 树，主进程归位）；抽屉字段视图按数组元素拍平缩进
 * - 无时间维度：永远查全部（数据页面向任意索引，时间档会让静态库 0 命中）
 * - 默认列从首条命中的 _source 取（消灭 mapping 有但文档无值的空列）；列 chips 可拖动重排
 * - 行点击 = 右侧抽屉（字段视图 / 原始 JSON / 上一条下一条），不做行内展开
 * - 字段分组可收起；字段行 ＋=加为列，拖拽=插入查询栏
 */
const ui = useUiStore()
const cs = useClusterStore()

/* 分页（服务端 from+size）：与索引页同款 pg-bar 结构（条数 + 每页 + SlidePagination） */
const PAGE_OPTS = [{ value: '25', label: '25' }, { value: '50', label: '50' }, { value: '100', label: '100' }, { value: '200', label: '200' }]
const pageSize = ref(50)
const maxPages = computed(() => Math.max(1, Math.ceil(Math.min(total.value, 10000) / pageSize.value)))
const idxSel = ref('')
const query = ref('')
const filters = ref([])       // [{ f, v }]
const cols = ref([])
let colsAuto = true           // 列是否仍是自动挑选态（首条命中可重挑）；用户手动增删后=false
const sort = ref(null)        // { f, dir }  dir: 1 asc / -1 desc
const page = ref(0)
const fields = ref([])
const dateField = ref(null)
const fieldKw = ref('')
const total = ref(0)
const took = ref(null)
const hits = ref([])
const loading = ref(false)
const error = ref('')
const qOver = ref(false)
const qRef = ref(null)
const showSys = ref(false)    // 索引下拉：系统索引开关
const sysIdx = ref([])        // 系统索引清单（v7 _cat 拿不到 hidden，专用口拉取）
watch(showSys, async (v) => {
  if (v && !sysIdx.value.length) {
    const r = await window.obsidian.dataSysIndices()
    if (r.ok) sysIdx.value = r.entries || []
  }
})
const collapsed = ref({})     // 字段分组收起态 { [组名]: true }
const expandedN = ref({})     // 容器字段展开态 { [字段全路径]: true }
const docSheet = ref(null)    // 抽屉中的文档
const dv = ref('kv')          // 抽屉内容：kv | json
const helpOpen = ref(false)
const qMode = ref(localStorage.getItem('ob-dq-mode') || 'semantic')   // 查询模式：semantic | dsl
const qModeOpts = [
  { value: 'semantic', label: '语义查询', desc: '字段:值 · 字段::值 · and / or' },
  { value: 'dsl', label: 'DSL 查询', desc: '原生 ES query JSON' }
]
const qPlaceholder = computed(() => (qMode.value === 'dsl'
  ? '{"term":{"_id":"…"}} · 完整 ES query JSON'
  : '字段:值 包含 · 字段::值 精确 · and / or'))
function setQMode(v) {
  if (!v || v === qMode.value) return
  qMode.value = v
  try { localStorage.setItem('ob-dq-mode', v) } catch { /* 无痕环境忽略 */ }
}
let dragField = null
let dragCol = -1              // 列 chips 拖拽序号

/* fieldMap 含容器 kids：抽屉拍平行的类型徽标、kinds 下发都靠全量路径索引 */
const fieldMap = computed(() => {
  const m = {}
  const walk = (arr) => { for (const f of arr) { m[f.f] = f; if (f.kids) walk(f.kids) } }
  walk(fields.value)
  return m
})
const groups = computed(() => {
  const order = ['日期', '数值', '文本', '布尔', 'meta']
  const out = []
  for (const g of order) {
    const fs = fields.value.filter((f) => f.g === g)
    if (fs.length) out.push({ name: g === 'meta' ? '元字段' : g, key: g, fields: fs })
  }
  return out
})
const sysCount = computed(() => (cs.indices || []).filter((r) => r.index.startsWith('.')).length + sysIdx.value.filter((s) => !(cs.indices || []).some((b) => b.index === s.index)).length)
const idxOptions = computed(() => {
  const base = cs.indices || []
  const extra = sysIdx.value.filter((s) => !base.some((b) => b.index === s.index))
  // 系统索引开关：v9 的 _cat（expand_wildcards=all）会把 hidden 系统索引一并带进 base，
  // 关闭时必须从 base 里滤掉点号索引；v7 场景 base 无系统索引，由 extra（专用口）补充
  const list = showSys.value ? [...extra, ...base] : base.filter((r) => !r.index.startsWith('.'))
  return list
    .slice(0, 2000)
    .map((r) => {
      const sys = r.index.startsWith('.')
      return {
        value: r.index,
        label: r.index,
        desc: `${fmtNum(r['docs.count'])} docs · ${r.health || '—'}`,
        badge: r.index === idxSel.value ? '当前' : (sys ? '系统' : '')
      }
    })
})
const docIdx = computed(() => (docSheet.value ? hits.value.findIndex((h) => h._id === docSheet.value._id) : -1))
/* 展示形态：摘要（cols 的 KV 行）/ 列表（cols 的表格列）——cols 单一真源 */
const viewMode = ref('summary')

function fmtNum(v) {
  if (v == null || !Number.isFinite(Number(v))) return '—'
  const n = Number(v)
  return Number.isInteger(n) ? n.toLocaleString() : (Math.round(n * 10) / 10).toLocaleString()
}
function pad(n) { return String(n).padStart(2, '0') }
function fmtTime(v) {
  const d = new Date(typeof v === 'number' ? v : String(v))
  if (isNaN(d.getTime())) return String(v)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }
function src(h) { return h._source || {} }
function tyDot(f) {
  if (!f) return 'var(--fg3)'
  if (f.sub) return 'var(--violet)'
  if (String(f.ty).startsWith('date')) return 'var(--data)'
  if (f.g === '数值') return 'var(--green)'
  return 'var(--fg3)'
}

function buildReq(over = {}) {
  const kinds = {}
  const walk = (arr) => { for (const f of arr) { kinds[f.f] = f.ty; if (f.kids) walk(f.kids) } }
  walk(fields.value)
  const req = {
    index: idxSel.value,
    query: query.value,
    mode: qMode.value,
    filters: filters.value,
    kinds,
    from: page.value * pageSize.value,
    size: pageSize.value,
    sort: sort.value || (dateField.value ? { f: dateField.value, dir: -1 } : null),
    dateField: dateField.value
  }
  // 过 IPC 前深拷贝为纯对象：ref.value 是 Vue 响应式 Proxy，结构化克隆必炸（2026-11-19 根因）
  return JSON.parse(JSON.stringify(Object.assign(req, over)))
}

/** 从首条命中的 _source 挑默认列（mapping 有但文档无值 ≠ 好列） */
function autoColsFromHits() {
  if (!hits.value.length) return
  const s = src(hits.value[0])
  const keys = Object.keys(s).filter((k) => {
    const v = s[k]
    if (v == null || v === '') return false
    if (typeof v === 'object') return false
    const meta = fieldMap.value[k]
    if (meta && meta.g === 'meta') return false
    return true
  })
  const prefer = keys.filter((k) => { const m = fieldMap.value[k]; return m && m.g !== '文本' })
  cols.value = (prefer.length ? prefer : keys).slice(0, 4)
}

/* ── 摘要列：cols=表格列/摘要字段（+ 加列、chips 删除、拖动排序）；
   marked=右键标记的摘要列（独立持久化，★ 只随它走，加列不打标） ── */
const colsKey = computed(() => `ob-dq-cols-${idxSel.value}`)
const markKey = computed(() => `ob-dq-mark-${idxSel.value}`)
const marked = ref([])
function persistCols() {
  try { localStorage.setItem(colsKey.value, JSON.stringify(cols.value)) } catch { /* 无痕环境忽略 */ }
}
function loadMarked() {
  let v = null
  try { v = JSON.parse(localStorage.getItem(markKey.value) || 'null') } catch { v = null }
  marked.value = Array.isArray(v) ? v : []
}
/** 右键字段 = 标记/取消摘要列（独立集合持久化；★ 只反映此标记） */
function markSummary(f) {
  const i = marked.value.indexOf(f)
  if (i >= 0) {
    marked.value.splice(i, 1)
    ui.toast(`已取消「${f}」摘要列标记`, 'ok')
  } else {
    marked.value.push(f)
    if (!cols.value.includes(f)) { cols.value.push(f); persistCols() }
    ui.toast(`已标记「${f}」为摘要列`, 'ok')
  }
  try { localStorage.setItem(markKey.value, JSON.stringify(marked.value)) } catch { /* 忽略 */ }
}

const mapLoading = ref(false)   // 字段映射加载中：侧栏骨架占位（大数据量 field_caps 可达数秒，空白会被当成 bug）
/* 页面忙 = 映射加载 ∪ 查询中：骨架与状态行统一由它驱动（映射期就清旧命中，不留新旧混排） */
const pageBusy = computed(() => mapLoading.value || loading.value)
async function loadMapping() {
  if (!idxSel.value) return
  fields.value = []; dateField.value = null
  hits.value = []; total.value = 0; took.value = null
  mapLoading.value = true
  try {
    const r = await window.obsidian.dataMapping(idxSel.value)
    if (!r.ok) { error.value = r.error || '字段获取失败'; return }
    fields.value = r.fields || []
    dateField.value = r.dateField || null
    if (dateField.value && !fieldMap.value[dateField.value]) dateField.value = null
    // 列与摘要标记恢复：cols 优先用户持久化，无则首条命中自动挑；marked 独立恢复（★ 只随右键标记）
    let saved = null
    try { saved = JSON.parse(localStorage.getItem(colsKey.value) || 'null') } catch { saved = null }
    if (Array.isArray(saved) && saved.length) { cols.value = saved; colsAuto = false }
    else { colsAuto = true; cols.value = [] }
    loadMarked()
    await runSearch()
  } finally { mapLoading.value = false }
}

async function runSearch() {
  if (!idxSel.value) return
  if (loading.value) return   // 防重入：连点查询/回车不叠发（按钮已禁用，双保险）
  loading.value = true; error.value = ''
  try {
    const r = await window.obsidian.dataSearch(buildReq())
    if (!r.ok) { error.value = r.error || '查询失败'; hits.value = []; total.value = 0 }
    else {
      total.value = r.total; took.value = r.took; hits.value = r.hits
      if (docSheet.value) closeDoc()
      // 页码越界收敛（总数变小/换每页大小时）：不重查，下次翻页自然生效
      if (page.value > maxPages.value - 1) page.value = maxPages.value - 1
      if (colsAuto) { autoColsFromHits(); colsAuto = false }
    }
  } catch (e) { error.value = e.message }
  finally { loading.value = false }
}

async function pickIndex(name) {
  idxSel.value = name
  query.value = ''; filters.value = []; sort.value = null
  page.value = 0; error.value = ''; closeDoc()
  await loadMapping()
}

function go() { page.value = 0; runSearch() }
function setPageSize(n) {
  pageSize.value = n
  page.value = 0
  runSearch()
}
function goPage(p) {
  if (!Number.isFinite(Number(p)) || p < 1 || p > maxPages.value) return
  page.value = p - 1
  runSearch()
}
function resetAll() {
  query.value = ''; filters.value = []; sort.value = null
  page.value = 0; error.value = ''
  colsAuto = true; cols.value = []
  try { localStorage.removeItem(colsKey.value) } catch { /* 忽略 */ }
  runSearch()
}
function addCol(f) { colsAuto = false; if (!cols.value.includes(f)) cols.value.push(f); persistCols() }
function removeCol(i) {
  colsAuto = false
  const f = cols.value[i]
  cols.value.splice(i, 1)
  if (sort.value && sort.value.f === f) { sort.value = null; runSearch() }
  persistCols()
}
function clearCols() { colsAuto = false; cols.value = []; if (sort.value) { sort.value = null; runSearch() } persistCols() }

/* ── 列 chips 拖动重排 ── */
function colDragStart(i, e) { dragCol = i; e.dataTransfer.effectAllowed = 'move' }
function colDrop(i) {
  if (dragCol < 0 || dragCol === i) return
  const arr = [...cols.value]
  const [moved] = arr.splice(dragCol, 1)
  arr.splice(i, 0, moved)
  cols.value = arr
  dragCol = -1
  persistCols()
}

function sortMark(f) {
  if (sort.value && sort.value.f === f) return sort.value.dir < 0 ? '▼' : '▲'
  if (dateField.value && f === dateField.value && !sort.value) return '▼'
  return ''
}
function thClick(f) {
  const meta = fieldMap.value[f]
  // text 不可排序；嵌套/对象容器排序需专用语法（nested sort），直接禁
  if (meta && (meta.ty === 'text' || meta.ty === 'nested' || meta.ty === 'object')) return
  if (sort.value && sort.value.f === f) sort.value = { f, dir: -sort.value.dir }
  else sort.value = { f, dir: -1 }
  page.value = 0
  runSearch()
}
function chipRemove(i) {
  filters.value.splice(i, 1)
  page.value = 0; runSearch()
}
function addFilter(f, v) {
  filters.value.push({ f, v })
  page.value = 0
  runSearch()
}
function toggleGroup(key) { collapsed.value = { ...collapsed.value, [key]: !collapsed.value[key] } }
function setShowSys(v) { showSys.value = v }

/* ── 字段树展示：容器行可展开下级（搜索词命中子树时自动展开） ── */
function nodeOpen(f) { return !!expandedN.value[f] }
function toggleNode(f) { expandedN.value = { ...expandedN.value, [f]: !expandedN.value[f] } }
function anyKidMatches(f, kw) {
  if (!f.kids) return false
  return f.kids.some((k) => k.f.toLowerCase().includes(kw) || anyKidMatches(k, kw))
}
function displayRows(g) {
  const kw = fieldKw.value.trim().toLowerCase()
  const out = []
  const walk = (f, depth) => {
    const hit = !kw || f.f.toLowerCase().includes(kw) || anyKidMatches(f, kw)
    if (!hit) return
    out.push({ f, depth })
    const open = kw ? true : nodeOpen(f.f)
    if (f.kids && f.kids.length && open) for (const k of f.kids) walk(k, depth + 1)
  }
  for (const f of g.fields) walk(f, 0)
  return out
}
function rowPad(r) { return r.depth ? `padding-left:${10 + r.depth * 14}px` : '' }

/* ── 字段拖入查询栏：语义模式插 `字段:`，DSL 模式插 `"字段": ` ── */
function onDragStart(e, f) {
  dragField = f.f
  e.dataTransfer.setData('text/plain', f.f)
  e.dataTransfer.effectAllowed = 'copy'
}
function onDragEnd() { dragField = null; qOver.value = false }
function onDragOver(e) {
  if (!dragField) return
  e.preventDefault()
  e.dataTransfer.dropEffect = 'copy'
  qOver.value = true
}
function onDrop(e) {
  qOver.value = false
  if (!dragField) return
  const f = dragField; dragField = null
  const s = qRef.value.selectionStart ?? query.value.length
  const en = qRef.value.selectionEnd ?? s
  const ins = qMode.value === 'dsl' ? `"${f}": ` : f + ':'
  query.value = query.value.slice(0, s) + ins + query.value.slice(en)
  qRef.value.focus()
  try { qRef.value.setSelectionRange(s + ins.length, s + ins.length) } catch { /* 选区失败不阻塞 */ }
}

/* ── 单元格 / 抽屉详情 / JSON ── */
function colVal(h, f) {
  if (f.startsWith('_')) return h[f]
  const s = src(h)
  if (s[f] !== undefined) return s[f]
  // 点路径下钻（嵌套子字段列：comments.user → _source.comments[].user，数组逐元素取值）
  let cur = s
  for (const p of f.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined
    if (Array.isArray(cur)) cur = cur.map((x) => (x && typeof x === 'object') ? x[p] : undefined).filter((x) => x !== undefined)
    else cur = cur[p]
  }
  return cur
}
/* 查询单条件命中高亮（语义模式单条件时）：field::v → 元素精确相等；field:v → 元素含子串。
   数组值逐元素出片段——nested 列多值糊成一坨会让「任一元素命中」看起来像查错了 */
const qTerm = computed(() => {
  if (qMode.value !== 'semantic') return null
  const m = /^([\w.@]+)(::|:)(.+)$/.exec(String(query.value || '').trim())
  if (!m) return null
  return { f: m[1], exact: m[2] === '::', v: m[3].replace(/^"(.*)"$/, '$1') }
})
function vEq(a, b) {
  const na = Number(a), nb = Number(b)
  return Number.isFinite(na) && Number.isFinite(nb) ? na === nb : String(a) === String(b)
}
function cellHtml(f, v) {
  const meta = fieldMap.value[f]
  if (v === undefined || v === null || v === '') return '<span style="color:var(--fg3)">—</span>'
  const qt = qTerm.value
  const isHit = (x) => qt && qt.f === f && (qt.exact ? vEq(x, qt.v) : String(x).toLowerCase().includes(qt.v.toLowerCase()))
  const scalar = (x) => {
    if (meta && meta.ty === 'bool') return x ? '<span style="color:var(--ok)">✓</span>' : '<span style="color:var(--red)">✗</span>'
    if (meta && String(meta.ty).startsWith('date')) return esc(fmtTime(x))
    if (meta && meta.g === '数值') return `<span class="num">${esc(x)}</span>`
    return esc(String(x))
  }
  // 复杂值摘要预览：对象 → 前 3 个标量叶子值 '·' 连接（不吐 JSON；完整结构在抽屉字段视图里看）。
  // 标量数组叶（如 suggest.input）取前 2 个元素合并；嵌套对象叶跳过
  const objPrev = (o) => {
    const leaves = []
    for (const x of Object.values(o || {})) {
      if (leaves.length >= 3) break
      if (x === null || x === undefined) continue
      if (Array.isArray(x)) {
        if (x.length && !x.some((y) => y && typeof y === 'object')) leaves.push(x.slice(0, 2).map(String).join(' · '))
        continue
      }
      if (typeof x === 'object') continue
      leaves.push(String(x))
    }
    const s = leaves.join(' · ')
    return s.length > 64 ? s.slice(0, 64) + '…' : s
  }
  if (typeof v === 'object') {
    if (Array.isArray(v)) {
      if (!v.length) return '<span style="color:var(--fg3)">—</span>'
      if (!v.some((x) => x && typeof x === 'object')) {
        // 原始值数组 → 逐元素胶囊；命中元素 accent 底高亮；超 8 个收敛为 …+N
        const shown = v.slice(0, 8)
        const more = v.length > shown.length ? `<span class="cellv more">…+${v.length - shown.length}</span>` : ''
        return shown.map((x) => `<span class="cellv${isHit(x) ? ' hit' : ''}">${scalar(x)}</span>`).join('') + more
      }
      // 对象数组（nested/容器列）：逐项叶子摘要，前 2 项 + …+N
      const parts = v.slice(0, 2).map((x) => { const s = objPrev(x); return s.length > 48 ? s.slice(0, 48) + '…' : s })
      const more = v.length > 2 ? ` <span class="more">…+${v.length - 2}</span>` : ''
      return `<span style="color:var(--fg2)">${esc(parts.join(' ｜ '))}</span>${more}`
    }
    return `<span style="color:var(--fg2)">${esc(objPrev(v))}</span>`   // 单对象：叶子摘要
  }
  return isHit(v) ? `<span class="hitv">${scalar(v)}</span>` : scalar(v)
}
function openDoc(h) { docSheet.value = h; dv.value = 'kv' }
function closeDoc() { docSheet.value = null }
function docNav(d) {
  const i = docIdx.value + d
  if (i >= 0 && i < hits.value.length) openDoc(hits.value[i])
}
/** 路径去数组下标后查类型（comments[0].posted_at → comments.posted_at → date） */
function tyOfPath(p) {
  const meta = fieldMap.value[String(p).replace(/\[\d+\]/g, '')]
  return meta ? meta.ty : ''
}
/** 嵌套/对象值拍平为缩进行：数组元素出 [i] 分隔行，对象键出子行，原始值数组整行 */
function flattenVal(rows, val, path, depth) {
  if (Array.isArray(val)) {
    if (!val.length) return
    if (!val.some((x) => x && typeof x === 'object')) { rows.push({ f: path, ty: tyOfPath(path), v: val, depth }); return }
    val.forEach((item, i) => {
      rows.push({ f: `${path}[${i}]`, depth, item: true })
      flattenVal(rows, item, `${path}[${i}]`, depth + 1)
    })
    return
  }
  for (const [k, v] of Object.entries(val || {})) {
    const p = `${path}.${k}`
    if (v !== null && typeof v === 'object') flattenVal(rows, v, p, depth + 1)
    else rows.push({ f: p, ty: tyOfPath(p), v, depth })
  }
}
function detailRows(h) {
  const s = src(h)
  const rows = [{ f: '_id', ty: '_id', v: h._id }, { f: '_index', ty: '_index', v: h._index }]
  if (h._score != null) rows.push({ f: '_score', ty: 'score', v: h._score })
  const seen = new Set(['_id', '_index'])
  const isContainer = (ty) => ty === 'nested' || ty === 'object'
  for (const f of fields.value) {
    if (f.f.startsWith('_') || seen.has(f.f)) continue
    seen.add(f.f)
    const v = s[f.f]
    if (v === undefined) continue
    if (isContainer(f.ty) && v !== null) {
      rows.push({ f: f.f, ty: f.ty, sub: f.sub, container: true })
      flattenVal(rows, v, f.f, 1)
    } else {
      rows.push({ f: f.f, ty: f.ty, sub: f.sub, v })
    }
  }
  for (const k of Object.keys(s)) {
    if (seen.has(k)) continue
    seen.add(k)
    const v = s[k]
    if (v !== null && typeof v === 'object') {
      rows.push({ f: k, ty: tyOfPath(k) || (Array.isArray(v) ? 'array' : 'object'), container: true })
      flattenVal(rows, v, k, 1)
    } else {
      rows.push({ f: k, ty: '', v })
    }
  }
  return rows
}
function kvPad(r) { const n = Number(r.depth) || 0; return n ? `padding-left:${n * 14}px` : '' }
/** 抽屉行命中高亮：路径去下标后与查询单条件同字段，值精确相等/含子串 */
function kvHit(r) {
  if (r.item || r.container || r.v === undefined || r.v === null) return false
  const qt = qTerm.value
  if (!qt) return false
  if (String(r.f).replace(/\[\d+\]/g, '') !== qt.f) return false
  const hit = (x) => qt.exact ? vEq(x, qt.v) : String(x).toLowerCase().includes(qt.v.toLowerCase())
  return Array.isArray(r.v) ? r.v.some(hit) : hit(r.v)
}
function fmtDetail(r) {
  const v = r.v
  if (v === undefined || v === null || v === '') return '—'
  if (String(r.ty).startsWith('date')) return fmtTime(v)
  if (r.ty === 'boolean') return v ? '✓ true' : '✗ false'
  // 数值不四舍五入：整数千分位、小数原样展示（discount 0.12 不许变 0.1）
  if (r.f === '_score') return fmtNum(v)
  if (Number.isFinite(Number(v)) && Number.isInteger(Number(v))) return fmtNum(v)
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}
function jsonColor(s) { return esc(s).replace(/"([\w.@]+)"(\s*:)/g, '<span class="k">"$1"</span>$2') }
function jsonHtml(h) {
  const o = {}
  for (const f of fields.value) o[f.f] = src(h)[f.f]
  o._index = h._index; o._id = h._id; o._score = h._score
  return jsonColor(JSON.stringify(o, null, 2))
}
async function copyJson(h) {
  try { await navigator.clipboard.writeText(JSON.stringify(h, null, 2)); ui.toast('原始 JSON 已复制', 'ok') }
  catch { ui.toast('复制失败', 'err') }
}
function exportJson() {
  const rows = hits.value.map((h) => ({ _index: h._index, _id: h._id, ...src(h) }))
  const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = (idxSel.value || 'export') + '.json'
  a.click()
  URL.revokeObjectURL(a.href)
  ui.toast(`已导出 ${rows.length} 条 · ${a.download}`, 'ok')
}

/* ── 生命周期 ── */
function firstIndexName() {
  const list = (cs.indices || []).filter((r) => !r.index.startsWith('.'))
  const pick = list[0] || (cs.indices || [])[0]
  return pick ? pick.index : ''
}
function onKey(e) {
  if (e.key !== 'Escape') return
  if (docSheet.value) closeDoc()
  else if (helpOpen.value) helpOpen.value = false
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  if (ui.dataPreset) { const p = ui.dataPreset; ui.dataPreset = null; pickIndex(p) }
  else if (cs.indices.length) pickIndex(firstIndexName())
})
const stopWatchIdx = watch(() => cs.indices.length, (n) => { if (!idxSel.value && n) pickIndex(firstIndexName()) })
const stopWatchPreset = watch(() => ui.dataPreset, (v) => {
  if (v) { const p = v; ui.dataPreset = null; if (p !== idxSel.value) pickIndex(p) }
})
/* 切集群/重连（cs.start() 会话序号 +1）：清本页查询与选择态——idxSel 清空后，
   新索引清单到位时由上面的 indices.length watcher 重挑首个索引；旧集群的命中与抽屉不留 */
const stopWatchSeq = watch(() => cs.clusterSeq, () => {
  closeDoc()
  idxSel.value = ''
  query.value = ''; filters.value = []; sort.value = null
  page.value = 0; error.value = ''
  colsAuto = true; cols.value = []; expandedN.value = {}
  fields.value = []; dateField.value = null
  hits.value = []; total.value = 0; took.value = null
  mapLoading.value = true   // 切集群窗口期整页进骨架态，等新清单到位走 pickIndex 正常加载
  if (cs.indices.length) pickIndex(firstIndexName())
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  stopWatchIdx(); stopWatchPreset(); stopWatchSeq()
})
</script>

<template>
  <div class="dq">
    <div class="ob-toolbar" style="margin-bottom:12px">
      <div class="dq-idxwrap">
        <EasyIsland :component="EuCombobox" :island-props="{ gid: 'dq-idx', value: idxSel, searchable: true, width: 340, maxRows: 50, searchPlaceholder: '搜索索引…', placeholder: '选择索引…', options: idxOptions, switcher: { label: `系统索引（${sysCount}）`, on: showSys, onChange: setShowSys }, onValueChange: (v) => v && v !== idxSel && pickIndex(v) }" />
      </div>
      <div class="dq-qwrap">
        <div class="dq-qshell" :class="{ 'drag-over': qOver }" @dragover="onDragOver" @dragleave="qOver = false" @drop.prevent="onDrop">
          <div class="dq-qmode">
            <EasyIsland :component="EuCombobox" :island-props="{ gid: 'dq-qmode', value: qMode, searchable: false, width: 112, options: qModeOpts, onValueChange: setQMode }" />
          </div>
          <div class="dq-qsep"></div>
          <input
            ref="qRef" v-model="query" class="dq-q" spellcheck="false"
            :placeholder="qPlaceholder"
            @keydown.enter="go"
          >
        </div>
        <span class="q-help" :class="{ on: helpOpen }" @click.stop="helpOpen = !helpOpen">?</span>
        <button type="button" class="btn primary" :disabled="loading || mapLoading" @click="go">查询</button>
        <button type="button" class="btn" @click="resetAll">重置</button>
        <div v-if="helpOpen" class="help-pop" @click.stop>
          <template v-if="qMode === 'dsl'">
            <h4>DSL 查询</h4>
            <div class="hl"><code>{"term":{…}}</code><span>完整 ES query JSON，作为查询主体</span></div>
            <div class="hl"><code>{"bool":{…}}</code><span>must / should / filter 组合</span></div>
            <div class="hl"><code>省略外层{}</code><span>"term":{…} 可自动补全解析</span></div>
          </template>
          <template v-else>
            <h4>语义查询</h4>
            <div class="hl"><code>字段:值</code><span>字段包含该值（文本分词 / keyword 子串）</span></div>
            <div class="hl"><code>字段::值</code><span>字段完全等于该值（精确）</span></div>
            <div class="hl"><code>and / or</code><span>多条件组合（and 优先于 or）</span></div>
          </template>
        </div>
      </div>
    </div>

    <div v-if="filters.length" class="dq-fchips">
      <span v-for="(c, i) in filters" :key="i" class="fchip"><b>{{ c.f }}</b>: {{ c.v }}<span class="x" @click="chipRemove(i)">✕</span></span>
    </div>
    <div v-if="error" class="dq-err">{{ error }}</div>

    <div class="dq-body">
      <aside class="dq-side">
        <div class="dq-side-h"><input v-model="fieldKw" placeholder="按字段名筛选…"></div>
        <div class="dq-side-b">
          <div v-if="mapLoading" class="skl-rows">
            <div v-for="i in 10" :key="i" class="skl-frow">
              <span class="eu-skel" style="width:54px;height:16px;flex:none"></span>
              <span class="eu-skel" :style="{ width: (40 + (i * 13) % 44) + '%', height: '13px' }"></span>
            </div>
          </div>
          <template v-else>
            <template v-for="g in groups" :key="g.key">
              <div class="dq-fgrp" @click="toggleGroup(g.key)">
                <span class="cv">{{ collapsed[g.key] ? '▸' : '▾' }}</span>{{ g.name }} · {{ displayRows(g).length }}
              </div>
              <template v-if="!collapsed[g.key]">
                <div
                  v-for="row in displayRows(g)" :key="row.f.f" class="dq-frow"
                  :class="{ incol: cols.includes(row.f.f), kid: row.depth }" :style="rowPad(row)"
                  draggable="true"
                  @dragstart="onDragStart($event, row.f)" @dragend="onDragEnd"
                  @contextmenu.prevent="markSummary(row.f.f)"
                >
                  <span v-if="row.f.kids && row.f.kids.length" class="cv" @click.stop="toggleNode(row.f.f)">{{ nodeOpen(row.f.f) ? '▾' : '▸' }}</span>
                  <span class="ty">{{ row.f.ty }}<template v-if="row.f.sub">≈{{ row.f.sub }}</template></span><span class="fn">{{ row.f.f }}</span>
                  <span class="sum-mark" v-if="marked.includes(row.f.f)">★</span>
                  <span class="add" title="加为列" @click.stop="addCol(row.f.f)">＋</span>
                </div>
              </template>
            </template>
          </template>
          <div v-if="!groups.length && !mapLoading" class="dq-fgrp">无匹配字段</div>
        </div>
      </aside>

      <section class="dq-main">
        <div class="dq-meta">
          <span v-if="pageBusy">{{ mapLoading ? '加载中…' : '查询中…' }}</span>
          <span v-else><b>{{ fmtNum(total) }}</b> 条命中<template v-if="took != null"> · {{ took }} ms</template></span>
          <span style="flex:1"></span>
          <EasyIsland :component="EuATabs" :island-props="{ tabs: [{ id: 'summary', label: '摘要' }, { id: 'cols', label: '列表' }], active: viewMode, pillId: 'dq-viewseg', onChange: (id) => viewMode = id }" />
          <button type="button" class="btn xs" @click="exportJson">导出 JSON</button>
        </div>
        <div v-if="cols.length" class="dq-cols">
          <span class="lab">列</span>
          <span
            v-for="(f, i) in cols" :key="f" class="cchip" draggable="true"
            @dragstart="colDragStart(i, $event)" @dragend="dragCol = -1"
            @dragover.prevent @drop.prevent="colDrop(i)"
          ><span class="tdot" :style="{ background: tyDot(fieldMap[f]) }"></span>{{ f }}<span class="x" @click="removeCol(i)">✕</span></span>
        </div>
        <div class="dq-tblwrap">
          <table class="dq-tbl">
            <thead v-if="viewMode === 'cols' && cols.length">
              <tr>
                <th v-for="f in cols" :key="f" :class="{ nos: fieldMap[f] && (fieldMap[f].ty === 'text' || fieldMap[f].ty === 'nested' || fieldMap[f].ty === 'object'), sorted: (sort && sort.f === f) || (!sort && dateField === f) }" @click="thClick(f)">
                  <span class="tdot" :style="{ background: tyDot(fieldMap[f]) }"></span>{{ f }} <span class="sa">{{ sortMark(f) }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <template v-if="viewMode === 'cols' && cols.length">
                <tr v-for="h in hits" :key="h._id" class="rw" :class="{ on: docSheet && docSheet._id === h._id }" @click="openDoc(h)">
                  <td v-for="f in cols" :key="f" :class="{ msg: fieldMap[f] && fieldMap[f].ty === 'text' }" v-html="cellHtml(f, colVal(h, f))"></td>
                </tr>
              </template>
              <template v-else>
                <tr v-for="h in hits" :key="h._id" class="rw" :class="{ on: docSheet && docSheet._id === h._id }" @click="openDoc(h)">
                  <td>
                    <span v-if="!cols.length" class="sum" style="color:var(--fg3)">暂无列——点字段行的 ＋ 添加</span>
                    <span v-for="f in cols" :key="f" class="sum">
                      <span class="sf">{{ f }}:</span><span class="sv" v-html="cellHtml(f, colVal(h, f))"></span>
                    </span>
                  </td>
                </tr>
              </template>
              <tr v-if="pageBusy && !hits.length"><td class="skl-cell" :colspan="cols.length || 1">
                <div class="eu-skel" style="height:12px;width:66%;margin:8px 0"></div>
                <div class="eu-skel" style="height:12px;width:42%;margin:10px 0"></div>
                <div class="eu-skel" style="height:12px;width:57%"></div>
              </td></tr>
              <tr v-if="!pageBusy && !hits.length"><td class="dq-empty" :colspan="cols.length || 1">无命中</td></tr>
            </tbody>
          </table>
        </div>
        <div class="pg-bar">
          <span class="cnt">第 {{ page * pageSize + 1 }}–{{ Math.min((page + 1) * pageSize, total) }} 条 · 共 {{ fmtNum(total) }} 条</span>
          <span class="grow"></span>
          <span class="cnt">每页</span>
          <EasyIsland :component="EuCombobox" :island-props="{ gid: 'dq-pagesize', value: String(pageSize), options: PAGE_OPTS, placeholder: '50', width: 86, searchable: false, onValueChange: (v) => setPageSize(Number(v)) }" />
          <span class="vsep"></span>
          <EasyIsland :component="EuSlidePag" :island-props="{ pageCount: maxPages, page: page + 1, siblingCount: 1, showControls: true, pillId: 'dq-page', onChange: goPage }" />
        </div>
      </section>
    </div>

    <!-- 文档详情抽屉 -->
    <div class="dq-doc-mask" :class="{ open: !!docSheet }" @click.self="closeDoc"></div>
    <div class="dq-doc" :class="{ open: !!docSheet }">
      <div class="dq-doc-h">
        <span class="t">文档详情</span>
        <span class="sub">{{ docSheet?._id }}</span>
        <span style="flex:1"></span>
        <button type="button" class="x" @click="closeDoc">✕</button>
      </div>
      <div class="dq-doc-b">
        <div class="kvbar">
          <div class="seg">
            <button type="button" :class="{ on: dv === 'kv' }" @click="dv = 'kv'">字段视图</button>
            <button type="button" :class="{ on: dv === 'json' }" @click="dv = 'json'">原始 JSON</button>
          </div>
          <span style="flex:1"></span>
          <button type="button" class="btn xs" @click="copyJson(docSheet)">复制 JSON</button>
        </div>
        <div v-if="docSheet && dv === 'kv'" class="dq-kv">
          <div
            v-for="r in detailRows(docSheet)" :key="r.f" class="kvr"
            :class="{ item: r.item, hit: kvHit(r) }" :style="kvPad(r)"
          >
            <span class="k">{{ r.f }}<i v-if="r.ty && !r.item" class="tyc">{{ r.ty }}<template v-if="r.sub">≈{{ r.sub }}</template></i></span>
            <span class="v" v-if="!r.container && !r.item" v-html="esc(fmtDetail(r))"></span>
          </div>
        </div>
        <pre v-if="docSheet && dv === 'json'" class="json" v-html="jsonHtml(docSheet)"></pre>
      </div>
      <div class="dq-doc-f">
        <button type="button" class="btn xs" :disabled="docIdx <= 0" @click="docNav(-1)">← 上一条</button>
        <button type="button" class="btn xs" :disabled="docIdx < 0 || docIdx >= hits.length - 1" @click="docNav(1)">下一条 →</button>
        <span style="flex:1"></span>
        <span class="kv">{{ docIdx >= 0 ? `第 ${docIdx + 1} / ${hits.length} 条` : '' }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dq{flex:1; min-height:0; display:flex; flex-direction:column; overflow:hidden}   /* 边界与索引/模板页同节奏：内缩交给 .content 的 22px 26px 30px，不再自垫/负 margin */
.dq-idxwrap{display:flex;align-items:center;min-width:0}
.dq-qwrap{flex:1;min-width:320px;display:flex;gap:8px;align-items:center;position:relative}
/* 查询壳：边框/焦点/拖拽高亮都在壳上，模式下拉内嵌在壳内 */
.dq-qshell{flex:1;min-width:0;display:flex;align-items:center;gap:6px;background:var(--raised);border:1px solid var(--border);border-radius:9px;padding:3px 5px 3px 6px}
.dq-qshell:focus-within{border-color:var(--accent)}
.dq-qshell.drag-over{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.dq-qmode{flex:none;display:flex;align-items:center}
/* 内嵌 Combobox 压平：去掉触发器自带的面板底/边框（盒中盒），只留文字+箭头，hover/展开才出反馈 */
.dq-qshell :deep(.eu-cmb-tri){height:25px;background:transparent;border-color:transparent;border-radius:7px;padding:0 7px;gap:5px;font-size:12px}
.dq-qshell :deep(.eu-cmb-tri:hover){background:var(--hoverbg);border-color:transparent}
.dq-qshell :deep(.eu-cmb.open .eu-cmb-tri){background:var(--accent-soft);border-color:transparent;box-shadow:none;color:var(--accent)}
.dq-qshell :deep(.eu-cmb.open .eu-cmb-tri svg){color:var(--accent)}
.dq-qsep{flex:none;width:1px;height:16px;background:var(--border)}
.dq-qwrap .btn.primary{font-size:13px;padding:8px 15px;border-radius:8px}   /* 工具条语境：primary 收敛到与 .btn 重置等高（全局 primary 是表单大号变体） */
.dq-q{flex:1;min-width:0;background:transparent;border:none;outline:none;padding:6px 4px 6px 2px;font:12.5px/1.4 var(--mono);color:var(--fg)}
.q-help{flex:none;width:22px;height:22px;border-radius:50%;border:1px solid var(--border);color:var(--fg3);font-size:11px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;user-select:none;background:var(--panel)}
.q-help:hover,.q-help.on{color:var(--accent);border-color:var(--accent)}
.help-pop{position:absolute;top:calc(100% + 8px);right:60px;width:340px;background:var(--panel);border:1px solid var(--border);border-radius:11px;box-shadow:var(--shadow-pop);padding:14px;z-index:60}
.help-pop h4{font-size:12.5px;margin-bottom:8px;color:var(--fg)}
.help-pop .hl{display:flex;gap:8px;font-size:11.5px;color:var(--fg2);padding:3px 0}
.help-pop .hl code{font-family:var(--mono);background:var(--raised);border-radius:4px;padding:0 6px;color:var(--accent);flex:none}
.dq-fchips{display:flex;gap:6px;flex-wrap:wrap;padding:2px 0 8px}
.fchip{display:inline-flex;align-items:center;gap:6px;font:11.5px var(--mono);background:var(--accent-soft);color:var(--accent);border-radius:999px;padding:3px 10px;cursor:default}
.fchip .x{cursor:pointer;opacity:.65}
.fchip .x:hover{opacity:1}
.dq-err{margin:2px 0 8px;background:rgba(214,69,69,.09);border:1px solid rgba(214,69,69,.4);color:var(--red);border-radius:9px;padding:8px 13px;font-size:12.5px}
.dq-body{flex:1;min-height:0;display:flex;gap:10px}
.dq-side{width:225px;flex:none;display:flex;flex-direction:column;border:1px solid var(--border);border-radius:11px;background:var(--panel);min-height:0}
.dq-side-h{padding:9px;border-bottom:1px solid var(--border)}
.dq-side-h input{width:100%;background:var(--raised);border:1px solid var(--border);border-radius:7px;padding:6px 10px;font-size:12px;color:var(--fg);outline:none;font-family:inherit}
.dq-side-b{flex:1;overflow:auto;padding:2px 0 8px;scrollbar-width:none}
.dq-side-b::-webkit-scrollbar{display:none}
.dq-fgrp{font-size:10.5px;color:var(--fg3);padding:9px 12px 3px;letter-spacing:.5px;font-weight:700;cursor:pointer;user-select:none;display:flex;align-items:center;gap:5px}
.dq-fgrp:hover{color:var(--fg2)}
.dq-fgrp .cv{font-size:8px;flex:none;width:10px}
.dq-frow{display:flex;align-items:center;gap:7px;padding:5px 12px;font-size:12px;cursor:pointer}
.dq-frow:hover{background:var(--hoverbg)}
.dq-frow.incol{background:var(--accent-soft)}
.dq-frow .cv{font-size:8px;flex:none;width:10px;color:var(--fg3);user-select:none}
.dq-frow .cv:hover{color:var(--accent)}
.dq-frow .ty{font-size:9.5px;border:1px solid var(--border);border-radius:4px;padding:0 4px;color:var(--fg3);flex:none;font-family:var(--mono);white-space:nowrap}
.dq-frow .fn{font-family:var(--mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.dq-frow .add{margin-left:auto;border:none;background:none;color:var(--fg3);font-size:13px;flex:none;opacity:0;padding:0 2px}
.dq-frow:hover .add{opacity:1}
.dq-frow .add:hover{color:var(--accent)}
.dq-frow .sum-mark{color:var(--accent);font-size:10px;flex:none;margin-left:auto}
.dq-frow .sum-mark ~ .add{margin-left:2px;opacity:.6}
.dq-side-f{border-top:1px solid var(--border);padding:7px 12px;font-size:10.5px;color:var(--fg3);flex:none}
.dq-main{flex:1;min-width:0;display:flex;flex-direction:column;border:1px solid var(--border);border-radius:11px;background:var(--panel);min-height:0;overflow:hidden}
.dq-meta{display:flex;align-items:center;gap:10px;padding:9px 14px;font-size:12px;color:var(--fg2);flex:none}
.dq-meta b{color:var(--fg)}
.dq-cols{display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding:0 14px 8px;flex:none}
.dq-cols .lab{font-size:11px;color:var(--fg3)}
.dq-cols .lab.clr{cursor:pointer}
.dq-cols .lab.clr:hover{color:var(--red)}
.cchip{display:inline-flex;align-items:center;gap:6px;font:11.5px var(--mono);border:1px solid var(--border);border-radius:999px;padding:3px 6px 3px 10px;background:var(--raised);color:var(--fg2);cursor:grab}
.cchip:active{cursor:grabbing}
.cchip .tdot{width:7px;height:7px;border-radius:2px;flex:none}
.cchip .x{cursor:pointer;opacity:.65}
.cchip .x:hover{color:var(--red);opacity:1}
.dq-tblwrap{flex:1;overflow:auto;min-height:0;scrollbar-width:none}
.dq-tblwrap::-webkit-scrollbar{display:none}
.dq-tbl{width:100%;border-collapse:collapse;font-size:12.5px}
.dq-tbl th{position:sticky;top:0;background:var(--chrome);text-align:left;padding:9px 14px;border-bottom:1px solid var(--border);font-weight:650;color:var(--fg2);white-space:nowrap;font-size:12px;z-index:2;user-select:none;cursor:pointer;transition:color .15s, background .15s}
.dq-tbl th:hover{color:var(--fg);background:var(--hoverbg)}
.dq-tbl th .tdot{width:8px;height:8px;border-radius:2.5px;display:inline-block;margin-right:8px}
.dq-tbl th.nos{cursor:default}
.dq-tbl th.sorted{color:var(--accent);box-shadow:inset 0 -2px 0 var(--accent);background:var(--accent-soft)}
.dq-tbl td{padding:8px 14px;border-bottom:1px solid var(--border);max-width:420px}
.dq-tbl tr.rw{cursor:pointer}
.dq-tbl tr.rw:hover td{background:var(--hoverbg)}
.dq-tbl tr.rw.on td{background:var(--accent-soft)}
.dq-tbl .tm{font-family:var(--mono);color:var(--fg2);white-space:nowrap;font-size:11.5px}
.dq-tbl :deep(.num){font-family:var(--mono)}
.dq-tbl .msg{max-width:420px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--fg2)}
.sa{font-size:9px;color:inherit}
/* 数组值逐元素胶囊：离散步进、命中元素 accent 底高亮；单值命中文字标亮。
   ★ v-html 注入的 DOM 没有 scoped data-v 属性——胶囊类必须 :deep() 穿透，否则样式整条静默失效 */
.dq :deep(.cellv){display:inline-flex;align-items:center;max-width:280px;margin:1px 6px 1px 0;padding:1px 8px;background:var(--raised);border:1px solid var(--border);border-radius:999px;font-size:11.5px;line-height:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:middle}
.dq :deep(.cellv.hit){background:var(--accent-soft);border-color:transparent;color:var(--accent);font-weight:650}
.dq :deep(.cellv.more){background:transparent;border-style:dashed}
.dq :deep(.more){color:var(--fg3);font-size:11px}
.dq :deep(.hitv){color:var(--accent);font-weight:650}
.sum{display:inline-block;margin-left:14px;min-width:0;max-width:320px;vertical-align:bottom;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sf{color:var(--fg3);font-size:10.5px;font-family:var(--mono)}
.sv{font-size:12px;font-family:var(--mono)}
.dq-empty{text-align:center;color:var(--fg3);padding:34px 0!important;font-size:12.5px}
/* 加载骨架（复用全局 .eu-skel shimmer）：字段侧栏 / 命中表空窗期占位，空白易被当成 bug */
.skl-rows{padding:6px 12px}
.skl-frow{display:flex;align-items:center;gap:8px;margin-bottom:10px}
.skl-cell{padding:14px}
/* 分页条：与索引页同款 pg-bar（全局样式复用），此处只补 cnt/vsep 两个局部类 */
.pg-bar{position:static}
.pg-bar .cnt{font-size:12px; color:var(--fg3)}
.pg-bar .vsep{width:1px; height:16px; background:var(--border); margin:0 4px}
.btn[disabled]{opacity:.4;cursor:not-allowed}

/* 文档详情抽屉 */
.dq-doc-mask{position:fixed;inset:0;background:rgba(16,24,40,.32);z-index:80;opacity:0;pointer-events:none;transition:opacity .22s}
.dq-doc-mask.open{opacity:1;pointer-events:auto}
.dq-doc{position:fixed;top:0;right:0;bottom:0;width:min(560px,94vw);background:var(--chrome);border-left:1px solid var(--border);z-index:81;transform:translateX(100%);transition:transform .26s cubic-bezier(.32,.72,.3,1);display:flex;flex-direction:column;box-shadow:-18px 0 44px rgba(16,24,40,.16)}
.dq-doc.open{transform:translateX(0)}
.dq-doc-h{display:flex;align-items:center;gap:10px;padding:13px 16px;border-bottom:1px solid var(--border)}
.dq-doc-h .t{font-weight:700;font-size:13.5px;color:var(--fg)}
.dq-doc-h .sub{font-size:11px;color:var(--fg3);font-family:var(--mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dq-doc-h .x{margin-left:auto;border:none;background:none;color:var(--fg3);font-size:14px;cursor:pointer;padding:2px 6px}
.dq-doc-h .x:hover{color:var(--fg)}
.dq-doc-b{flex:1;overflow:auto;padding:12px 16px;scrollbar-width:thin}
.kvbar{display:flex;gap:8px;margin-bottom:10px}
.kvbar .seg{display:flex;background:var(--raised);border:1px solid var(--border);border-radius:8px;padding:2px;gap:2px}
.kvbar .seg button{border:none;background:none;padding:4px 13px;border-radius:6px;font-size:11.5px;color:var(--fg3)}
.kvbar .seg button.on{background:var(--panel);color:var(--accent);font-weight:650;box-shadow:0 1px 3px rgba(16,24,40,.12)}
.dq-kv{max-height:100%}
.kvr{display:flex;align-items:baseline;gap:12px;padding:6px 0;border-bottom:1px dashed var(--border);font-size:12px}
.kvr:last-child{border-bottom:none}
.kvr.item{border-bottom:none;padding:4px 0 0}
.kvr.item .k{color:var(--fg3);font-weight:650}
.kvr .k{width:190px;flex:none;font-family:var(--mono);color:var(--fg2);display:flex;align-items:center;gap:6px;overflow:hidden}
.kvr .k .tyc{font-style:normal;font-size:9px;border:1px solid var(--border);border-radius:3px;padding:0 3px;color:var(--fg3);flex:none}
.kvr .v{flex:1;min-width:0;font-family:var(--mono);color:var(--fg);word-break:break-all;white-space:pre-wrap}
.kvr.hit .v{color:var(--accent);font-weight:650}
.dq-doc-b pre.json{font:11.5px/1.55 var(--mono);white-space:pre;overflow:auto;background:var(--raised);border-radius:9px;padding:12px;color:var(--fg2);height:100%}
.dq-doc-b pre.json :deep(.k){color:var(--accent)}
.dq-doc-f{display:flex;gap:8px;padding:11px 16px;border-top:1px solid var(--border)}
.dq-doc-f .kv{font-size:11px;color:var(--fg3);font-family:var(--mono)}
</style>
