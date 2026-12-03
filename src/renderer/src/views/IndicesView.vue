<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import MenuPopover from '../components/MenuPopover.vue'
import IndexDetail from '../components/IndexDetail.vue'
import EasyIsland from '../components/EasyIsland.vue'
import { SplitButton as EuSplit, SettleModal as EuSettle, FloatingActionDock as EuDock, AnimatedTabs as EuATabs, Combobox as EuCombobox, SlidePagination as EuSlidePag, LiquidToggle as EuLiquid } from '../../../easyui/index.js'
import { ProgressPill } from '../../../easyui/index.js'
import { useClusterStore, baseName } from '../stores/cluster.js'
import { useUiStore } from '../stores/ui.js'

/** 索引运维（PRD F2）：筛选排序 · 多选批量 · 单索引操作菜单 · 查看详情 · delete 二次确认 · 别名与设置 */
const cs = useClusterStore()
const ui = useUiStore()

const kw = ref('')
const fHealth = ref('all')
const fStatus = ref('all')
const sortKey = ref('created')
const sortDir = ref(-1)
const selected = ref(new Set())
const viewMode = ref('index')        // index=索引维度 | alias=别名/基础名聚合维度
const expandedAgg = ref('')          // 聚合维度展开的组 key

/* 系统索引（点号开头，_cat 默认通配展开不匹配）：默认隐藏，开关对齐 Kibana「Include system indices」 */
const showSystem = ref(localStorage.getItem('ob-idx-system') === '1')
function setShowSystem(v) {
  showSystem.value = v
  page.value = 1
  try { localStorage.setItem('ob-idx-system', v ? '1' : '0') } catch { /* 无痕环境忽略 */ }
}

/* 排序三态：新列点击 → 降序；再点 → 升序；再点 → 取消排序（null=保持集群返回的原始顺序，列头无指示） */
function setSort(k) {
  if (sortKey.value === k) {
    if (sortDir.value === -1) sortDir.value = 1
    else { sortKey.value = null; sortDir.value = 0 }
  } else { sortKey.value = k; sortDir.value = -1 }
}

/* "36.2mb"/"88.1kb"/"208b" → 字节数（大小列数值排序用） */
function sizeBytes(s) {
  if (!s) return null
  const m = String(s).match(/^([\d.]+)\s*(b|kb|mb|gb|tb)$/i)
  if (!m) return null
  const unit = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 }[m[2].toLowerCase()]
  return Math.round(parseFloat(m[1]) * unit)
}
function sortValue(r, key) {
  if (key === 'size') return typeof r.size === 'number' ? r.size : sizeBytes(r.size)
  return r[key]
}

const rows = computed(() => {
  const kwv = kw.value.trim().toLowerCase()
  const list = cs.indexRows.filter((r) =>
    (!kwv || r.index.toLowerCase().includes(kwv)) &&
    (showSystem.value || !r.system) &&
    (fHealth.value === 'all' || r.health === fHealth.value) &&
    (fStatus.value === 'all' || r.status === fStatus.value))
  if (sortKey.value == null) return list   // 已取消排序：保持集群返回的原始顺序
  const dir = sortDir.value
  return [...list].sort((a, b) => {
    const va = sortValue(a, sortKey.value), vb = sortValue(b, sortKey.value)
    if (va == null) return 1
    if (vb == null) return -1
    return typeof va === 'number' ? (va - vb) * dir : String(va).localeCompare(String(vb)) * dir
  })
})

/* ── 别名/基础名聚合维度：有别名的索引按别名归组，无别名的按基础名（去日期尾）归组 ── */
const aggRows = computed(() => {
  const kwv = kw.value.trim().toLowerCase()
  const byAlias = new Map()
  for (const a of cs.aliases) {
    if (!a.alias || !a.index) continue
    if (!byAlias.has(a.index)) byAlias.set(a.index, [])
    if (!byAlias.get(a.index).includes(a.alias)) byAlias.get(a.index).push(a.alias)
  }
  const groups = new Map()
  for (const r of cs.indexRows) {
    if (!showSystem.value && r.system) continue
    const als = byAlias.get(r.index) || []
    const keys = als.length ? als.map((a) => ({ key: 'A:' + a, name: a, type: '别名' }))
      : [{ key: 'B:' + baseName(r.index), name: baseName(r.index), type: '基础名' }]
    for (const g of keys) {
      if (!groups.has(g.key)) groups.set(g.key, { key: g.key, name: g.name, type: g.type, members: [] })
      groups.get(g.key).members.push(r)
    }
  }
  const rank = { red: 3, yellow: 2, green: 1 }
  let list = [...groups.values()].map((g) => {
    const docs = g.members.reduce((a, m) => a + (m.docs || 0), 0)
    const sz = g.members.reduce((a, m) => a + (sizeBytes(m.size) || 0), 0)
    const health = g.members.reduce((w, m) => ((rank[m.health] || 0) > (rank[w] || 0) ? m.health : w), 'green')
    const pri = g.members.reduce((a, m) => a + (m.pri || 0), 0)
    return {
      key: g.key, name: g.name, type: g.type, count: g.members.length, docs, size: sz, health, pri,
      members: [...g.members].sort((a, b) => (b.docs || 0) - (a.docs || 0)),
      match: !kwv || g.name.toLowerCase().includes(kwv) || g.members.some((m) => m.index.toLowerCase().includes(kwv))
    }
  }).filter((g) => g.match && (fHealth.value === 'all' || g.health === fHealth.value))
  if (sortKey.value == null) return list   // 已取消排序
  const dir = sortDir.value
  list.sort((a, b) => {
    const va = sortValue(a, sortKey.value), vb = sortValue(b, sortKey.value)
    if (va == null) return 1
    if (vb == null) return -1
    return typeof va === 'number' ? (va - vb) * dir : String(va).localeCompare(String(vb)) * dir
  })
  return list
})
/* 索引 → 别名列表（反查 _cat/aliases） */
function aliasesOf(index) {
  return cs.aliases.filter((a) => a.index === index).map((a) => a.alias)
}
/* 聚合维度渲染行：组行 + （展开时的）成员行拍平，避免嵌套 template 的 v-if 失效 */
const flatAgg = computed(() => {
  const out = []
  for (const g of pagedRows.value) {
    out.push({ kind: 'group', key: g.key, name: g.name, type: g.type, count: g.count, docs: g.docs, size: g.size, health: g.health, pri: g.pri, memberCount: g.members.length })
    if (expandedAgg.value === g.key) {
      for (const m of g.members) out.push({ kind: 'member', groupKey: g.key, index: m.index, docs: m.docs, size: m.size, health: m.health, pri: m.pri, created: m.created })
    }
  }
  return out
})
function toggleAgg(key) { expandedAgg.value = expandedAgg.value === key ? '' : key }
function fmtSizeB(b) {
  if (b == null) return '—'
  return b >= 1073741824 ? (b / 1073741824).toFixed(1) + 'gb'
    : b >= 1048576 ? (b / 1048576).toFixed(1) + 'mb'
    : b >= 1024 ? (b / 1024).toFixed(1) + 'kb' : b + 'b'
}

/* ── 分页：客户端分页（_cat 已全量拉回），筛选/排序/维度变化时回第一页 ── */
const pageSize = ref(Number(localStorage.getItem('ob-idx-page-size')) || 50)
const page = ref(1)
const activeRows = computed(() => (viewMode.value === 'index' ? rows.value : aggRows.value))
const totalPages = computed(() => Math.max(1, Math.ceil(activeRows.value.length / pageSize.value)))
const pagedRows = computed(() => activeRows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
function setPageSize(n) {
  pageSize.value = n
  page.value = 1
  try { localStorage.setItem('ob-idx-page-size', String(n)) } catch {}
}
function goPage(p) { page.value = Math.min(totalPages.value, Math.max(1, p)) }
function onFilterChange() { page.value = 1 }
function switchDim(m) { viewMode.value = m; page.value = 1; expandedAgg.value = '' }

/* ── 刷新（easyui SplitButton 岛接管 RefreshCombo）：主钮=立即刷新，▾=自动频率（ob-idx-auto 语义不变） ── */
const autoRefreshMs = ref(Number(localStorage.getItem('ob-idx-auto')) || 0)
let autoTimer = null
function restartAuto() {
  if (autoTimer) { clearInterval(autoTimer); autoTimer = null }
  if (autoRefreshMs.value > 0) autoTimer = setInterval(() => { if (document.visibilityState === 'visible') cs.refresh() }, autoRefreshMs.value)
}
onMounted(restartAuto)
/* 切集群/重连（cs.start() 会话序号 +1）：立即重拉（start 已带一次，双保险防 _inflight 竞态吞掉首刷） */
const stopWatchSeq = watch(() => cs.clusterSeq, () => cs.refresh())
onBeforeUnmount(() => { stopWatchSeq(); if (autoTimer) clearInterval(autoTimer) })
const REFRESH_OPTS = [
  { id: '0', label: '关' }, { id: '5000', label: '5s' }, { id: '15000', label: '15s' },
  { id: '30000', label: '30s' }, { id: '60000', label: '60s' }
]
const refreshLabel = computed(() => (autoRefreshMs.value > 0 ? `刷新 · ${autoRefreshMs.value / 1000}s` : '刷新'))
function setAutoRefresh(id) {
  const ms = Number(id)
  if (ms === autoRefreshMs.value) return
  autoRefreshMs.value = ms
  try { localStorage.setItem('ob-idx-auto', String(ms)) } catch { /* 无痕环境忽略 */ }
  restartAuto()
}
// 刷新/删除后行数变化，页码越界收敛到最后一页
watch(() => activeRows.value.length, () => { if (page.value > totalPages.value) page.value = totalPages.value })

function toggleSel(name) {
  const s = new Set(selected.value)
  s.has(name) ? s.delete(name) : s.add(name)
  selected.value = s
}
const allChecked = computed(() => rows.value.length > 0 && rows.value.every((r) => selected.value.has(r.index)))
function toggleAll() {
  selected.value = allChecked.value ? new Set() : new Set(rows.value.map((r) => r.index))
}
const selCount = computed(() => selected.value.size)

/* ── 索引操作历史（按集群 localStorage，最多 100 条）：写操作真完成后落账，可追溯 ── */
const OPS_HIST_KEY = 'ob-idx-ops'
const opsHist = ref([])
const opsOpen = ref(false)
const opsArm = ref(false)
function opsKey() { return OPS_HIST_KEY + ':' + (cs.health && cs.health.cluster_uuid ? cs.health.cluster_uuid : 'unknown') }
function loadOpsHist() { try { return JSON.parse(localStorage.getItem(opsKey()) || '[]') } catch { return [] } }
function pushOpsHist(entries) {
  try {
    const next = [...entries, ...loadOpsHist()].slice(0, 100)
    localStorage.setItem(opsKey(), JSON.stringify(next))
    opsHist.value = next
  } catch {}
}
function clearOpsHist() {
  if (!opsArm.value) { opsArm.value = true; return }
  opsArm.value = false
  try { localStorage.setItem(opsKey(), '[]') } catch {}
  opsHist.value = []
}
watch(opsOpen, (v) => { if (v) { opsHist.value = loadOpsHist(); opsArm.value = false } })

/* ── 索引操作（批量与单索引共用）；api 字段用于悬浮提示对应 ES API ── */
const ACTIONS = {
  forcemerge: { label: '强制合并', method: 'POST', api: 'POST /{index}/_forcemerge', path: (i) => `/${encodeURIComponent(i)}/_forcemerge` },
  flush: { label: '落盘 flush', method: 'POST', api: 'POST /{index}/_flush', path: (i) => `/${encodeURIComponent(i)}/_flush` },
  refresh: { label: '刷新 refresh', method: 'POST', api: 'POST /{index}/_refresh', path: (i) => `/${encodeURIComponent(i)}/_refresh` },
  cache: { label: '清除缓存', method: 'POST', api: 'POST /{index}/_cache/clear', path: (i) => `/${encodeURIComponent(i)}/_cache/clear` },
  readonly: { label: '设置为只读', method: 'PUT', api: 'PUT /{index}/_block/write', path: (i) => `/${encodeURIComponent(i)}/_block/write` },
  writable: { label: '设置为可写', method: 'PUT', api: 'PUT /{index}/_settings', path: (i) => `/${encodeURIComponent(i)}/_settings`, body: () => ({ 'index.blocks.write': false }) },
  clearDocs: { label: '清空文档数据', method: 'POST', api: 'POST /{index}/_delete_by_query', path: (i) => `/${encodeURIComponent(i)}/_delete_by_query?conflicts=proceed&refresh=true`, body: () => ({ query: { match_all: {} } }), timeoutMs: 180000 },
  close: { label: '关闭 close', method: 'POST', api: 'POST /{index}/_close', path: (i) => `/${encodeURIComponent(i)}/_close` },
  open: { label: '打开 open', method: 'POST', api: 'POST /{index}/_open', path: (i) => `/${encodeURIComponent(i)}/_open` }
}
async function runOn(names, actIds) {
  if (!names.length) return
  const results = await Promise.allSettled(
    names.flatMap((i) => actIds.map((id) =>
      window.obsidian.esRequest({
        method: ACTIONS[id].method,
        path: ACTIONS[id].path(i),
        body: ACTIONS[id].body ? ACTIONS[id].body(i) : undefined,
        timeoutMs: ACTIONS[id].timeoutMs
      })
    ))
  )
  const ok = results.filter((r) => r.value && r.value.ok).length
  const fails = results.filter((r) => !(r.value && r.value.ok))
    .map((r) => (r.value && (r.value.error || (r.value.status != null ? 'HTTP ' + r.value.status : '请求失败'))) || String(r.reason))
  ui.toast(`已执行 ${ACTIONS[actIds[0]].label}（共 ${results.length} 项）：成功 ${ok} / 失败 ${fails.length}${fails.length ? ' · ' + fails[0] : ''}`,
    fails.length ? 'err' : 'ok', 6000)
  pushOpsHist(results.map((r, i) => ({
    ts: Date.now(),
    op: ACTIONS[actIds[i % actIds.length]].label,
    index: names[Math.floor(i / actIds.length)],
    ok: Boolean(r.value && r.value.ok),
    detail: r.value && r.value.ok ? '' : ((r.value && (r.value.error || (r.value.status != null ? 'HTTP ' + r.value.status : '请求失败'))) || String(r.reason))
  })))
  cs.refresh()
}
/* ── 二次确认（所有写操作统一走这里） ── */
const confirmState = reactive({ open: false, busy: false, title: '', opLabel: '', api: '', targets: [], danger: false, run: null })
function askConfirm({ opLabel, api, targets, run, danger = false }) {
  Object.assign(confirmState, { open: true, busy: false, danger, title: opLabel, opLabel, api: api || '', targets, run })
}
async function doConfirm() {
  confirmState.busy = true
  try { await confirmState.run() } finally { confirmState.busy = false; confirmState.open = false }
}

function confirmBulk(id) {
  askConfirm({
    opLabel: ACTIONS[id].label, api: ACTIONS[id].api,
    targets: [...selected.value],
    danger: false,
    run: async () => { await runOn([...selected.value], [id]) }
  })
}

/* delete 二次确认（批量或单索引）：单索引输入完整索引名，批量输入「删除」。
   点删除后先进入「执行中」态（行置灰 + ProgressPill 浮标），轮询确认索引真从集群消失后才 toast 成功 */
const delOpen = ref(false)
const delInput = ref('')
const delTargets = ref([])
const deletingRows = ref(new Set())
const delProg = ref({ open: false, label: '', done: 0, total: 0 })
function openDelete(targets) {
  delTargets.value = targets
  delInput.value = ''
  delOpen.value = true
}
const delConfirmOk = computed(() =>
  delTargets.value.length === 1 ? delInput.value.trim() === delTargets.value[0] : delInput.value.trim() === '删除'
)

/** 轮询 _cat/indices 直到 names 全部消失（立即首查 + 400ms 节奏；上限 20s 兜底防集群状态悬挂）。
    expand_wildcards=all：删系统索引（隐藏索引）时默认口径查不到会误判已消失 */
async function waitIndicesGone(names, onTick) {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    const r = await window.obsidian.esRequest({ method: 'GET', path: '/_cat/indices?format=json&h=index&expand_wildcards=all' })
    if (r.ok && Array.isArray(r.data)) {
      const alive = new Set(r.data.map((x) => x.index))
      const remaining = names.filter((n) => alive.has(n))
      if (onTick) onTick(names.length - remaining.length)
      if (remaining.length === 0) return true
    }
    await new Promise((res) => setTimeout(res, 400))
  }
  return false
}

async function doDeleteReal() {
  if (delProg.value.open) return   // 上一轮删除还在执行中，防重入
  const targets = [...delTargets.value]
  delOpen.value = false
  selected.value = new Set()
  deletingRows.value = new Set(targets)
  delProg.value = { open: true, label: `正在删除 ${targets.length} 个索引…`, done: 0, total: targets.length }

  // 逐个删除：每完成一个推进一格进度（0→N 可见推进，而非全并行 0/3 卡死）
  const okNames = []
  for (const name of targets) {
    const r = await window.obsidian.esRequest({ method: 'DELETE', path: `/${encodeURIComponent(name)}` })
    if (r && r.ok) okNames.push(name)
    delProg.value.done = okNames.length
  }
  const ok = okNames.length

  // 删除请求已 ack ≠ 列表已更新：轮询确认索引真正从 _cat 消失（进度随确认数只进不退）
  if (ok > 0) {
    delProg.value.label = '等待集群状态收敛…'
    await waitIndicesGone(okNames, (goneCount) => { delProg.value.done = Math.max(delProg.value.done, goneCount) })
  }
  // 乐观移除：确认消失的行立即从列表抹掉，不等全量刷新
  const okSet = new Set(okNames)
  cs.indices = cs.indices.filter((x) => !okSet.has(x.index))
  delProg.value.done = targets.length
  deletingRows.value = new Set()
  delProg.value.open = false
  ui.toast(`删除：成功 ${ok} / 失败 ${targets.length - ok}`, ok === targets.length ? 'ok' : 'err', 6000)
  pushOpsHist(targets.map((name) => ({
    ts: Date.now(), op: '删除索引', index: name,
    ok: okSet.has(name), detail: okSet.has(name) ? '' : '删除未确认'
  })))
  cs.refresh()   // 后台全量刷新对账，不阻塞成功提示
}

/* ── 需要输入目标名的操作（克隆 / 重建索引）：目标名=自由参数（预填默认、可自定义），
   校验=非空 / ≠源名 / ES 命名规则 / 克隆目标已存在必失败故拦截（重建已存在=追加写入，警告但放行） ── */
const inputOp = reactive({ open: false, busy: false, title: '', desc: '', api: '', src: '', ph: '', phrase: '', run: null, existMode: '' })
function openInputOp({ title, desc, api, src, ph, run, existMode }) {
  Object.assign(inputOp, { open: true, busy: false, title, desc, api, src, ph, phrase: ph, run, existMode })
}
const inputOpCheck = computed(() => {
  const n = inputOp.phrase.trim()
  if (!n) return { ok: false, why: '请输入目标索引名' }
  if (n === inputOp.src) return { ok: false, why: '目标名不能与源索引相同' }
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(n)) return { ok: false, why: '仅限小写字母/数字与 . _ -，且以字母或数字开头' }
  const exists = cs.indices.some((x) => x.index === n)
  if (exists && inputOp.existMode === 'clone') return { ok: false, why: '目标索引已存在，克隆会失败' }
  return { ok: true, exists }
})
const inputOpOk = computed(() => inputOpCheck.value.ok)
const inputOpHint = computed(() => {
  const c = inputOpCheck.value
  if (!c.ok) return c.why
  if (c.exists) return '目标索引已存在，重建将向其追加写入'
  return ''
})
async function doInputOp() {
  inputOp.busy = true
  try { await inputOp.run() } finally { inputOp.busy = false; inputOp.open = false }
}

/* 克隆：源先置只读（_clone 前置）→ POST /_clone/{目标} → 源恢复可写 → 目标解除继承只读 */
async function runClone(src, tgt) {
  const steps = [
    { m: 'PUT', p: `/${encodeURIComponent(src)}/_block/write` },
    { m: 'POST', p: `/${encodeURIComponent(src)}/_clone/${encodeURIComponent(tgt)}` },
    { m: 'PUT', p: `/${encodeURIComponent(src)}/_settings`, b: { 'index.blocks.write': false } },
    { m: 'PUT', p: `/${encodeURIComponent(tgt)}/_settings`, b: { 'index.blocks.write': false } }
  ]
  for (let i = 0; i < steps.length; i++) {
    const r = await window.obsidian.esRequest({ method: steps[i].m, path: steps[i].p, body: steps[i].b, timeoutMs: 120000 })
    if (!r.ok) {
      ui.toast(`克隆失败（第 ${i + 1}/4 步 ${steps[i].m} ${steps[i].p}）：${r.error || 'HTTP ' + r.status}`, 'err', 8000)
      cs.refresh()
      return
    }
  }
  ui.toast(`克隆完成：${src} → ${tgt}（源索引已恢复可写）`, 'ok', 6000)
  pushOpsHist([{ ts: Date.now(), op: '克隆索引', index: `${src} → ${tgt}`, ok: true }])
  cs.refresh()
}
/* 重建索引：POST /_reindex 全量写入目标（目标不存在且源有数据时由 auto-create 建出，按源字段动态推导；
   目标已存在则追加写入；源无文档时目标不会创建）→ 目标 refresh */
async function runReindex(src, tgt) {
  const r = await window.obsidian.esRequest({
    method: 'POST', path: '/_reindex', timeoutMs: 180000,
    body: { source: { index: src }, dest: { index: tgt } }
  })
  if (!r.ok) {
    ui.toast(`重建索引失败：${r.error || 'HTTP ' + r.status}`, 'err', 8000)
    cs.refresh()
    return
  }
  const d = r.data || {}
  const fails = Array.isArray(d.failures) && d.failures.length ? ` · 失败 ${d.failures.length} 条文档` : ''
  await window.obsidian.esRequest({ method: 'POST', path: `/${encodeURIComponent(tgt)}/_refresh` })
  ui.toast(`重建索引完成：${src} → ${tgt} · 文档 ${d.total ?? 0} 条（新建 ${d.created ?? 0}）${fails}${d.total === 0 ? ' · 源索引无文档，目标索引未创建' : ''}`, fails ? 'err' : 'ok', 8000)
  pushOpsHist([{ ts: Date.now(), op: '重建索引', index: `${src} → ${tgt}`, ok: !fails, detail: fails }])
  cs.refresh()
}

/* ── 行内「更多」菜单（单索引操作）——恢复 ⋯ 菜单形态，title 提示对应 ES API ── */
const rowMenuRef = ref(null)
const rowMenuIdx = ref('')
const rowMenuItems = computed(() => [
  { id: 'detail', label: '查看详情', icon: 'i-search' },
  { id: 'data', label: '查数据', icon: 'i-db' },
  { sep: true },
  { id: 'forcemerge', label: '强制合并', icon: 'i-layers', title: ACTIONS.forcemerge.api },
  { id: 'flush', label: '落盘 flush', icon: 'i-hard', title: ACTIONS.flush.api },
  { id: 'refresh', label: '刷新 refresh', icon: 'i-rotate', title: ACTIONS.refresh.api },
  { id: 'cache', label: '清除缓存', icon: 'i-zap', title: ACTIONS.cache.api },
  { sep: true },
  { id: 'clone', label: '克隆…', icon: 'i-plus', title: 'PUT /{index}/_block/write + POST /{index}/_clone/{target}' },
  { id: 'reindex', label: '重建索引…', icon: 'i-undo', title: 'POST /_reindex' },
  { id: 'readonly', label: '设置为只读', icon: 'i-lock', title: ACTIONS.readonly.api },
  { id: 'writable', label: '设置为可写', icon: 'i-edit', title: ACTIONS.writable.api, tone: 'ok' },
  { id: 'clearDocs', label: '清空文档…', icon: 'i-archive', title: ACTIONS.clearDocs.api, danger: true },
  { sep: true },
  { id: 'close', label: '关闭 close', icon: 'i-x', title: ACTIONS.close.api, tone: 'warn' },
  { id: 'open', label: '打开 open', icon: 'i-check', title: ACTIONS.open.api, tone: 'ok' },
  { sep: true },
  { id: 'delete', label: '删除索引…', icon: 'i-trash', danger: true, title: 'DELETE /{index}' }
])
function openRowMenu(e, index) {
  rowMenuIdx.value = index
  rowMenuRef.value && rowMenuRef.value.toggle(e)
}
async function onRowMenu(id) {
  const i = rowMenuIdx.value
  if (id === 'detail') { openDetail(i); return }
  if (id === 'data') { ui.dataPreset = i; ui.activeView = 'data'; return }
  if (id === 'delete') { openDelete([i]); return }
  if (id === 'clone') {
    openInputOp({
      title: '克隆索引', src: i, ph: i + '-clone', existMode: 'clone',
      desc: '将创建目标索引并复制全部文档；源索引先置只读、克隆完成后自动恢复，目标为全新索引（不含别名）。',
      api: 'PUT /{index}/_block/write + POST /{index}/_clone/{target}',
      run: async () => { await runClone(i, inputOp.phrase.trim()) }
    })
    return
  }
  if (id === 'reindex') {
    openInputOp({
      title: '重建索引', src: i, ph: i + '-v2', existMode: 'reindex',
      desc: '将把源索引全部文档写入目标索引（目标不存在且源有文档时自动创建，字段类型按数据动态推导），完成后自动刷新。',
      api: 'POST /_reindex',
      run: async () => { await runReindex(i, inputOp.phrase.trim()) }
    })
    return
  }
  if (id === 'clearDocs') {
    askConfirm({
      opLabel: '清空文档数据', api: ACTIONS.clearDocs.api, targets: [i], danger: true,
      run: async () => { await runOn([i], ['clearDocs']) }
    })
    return
  }
  askConfirm({
    opLabel: ACTIONS[id] ? ACTIONS[id].label : id,
    api: ACTIONS[id] ? ACTIONS[id].api : '',
    targets: [i],
    run: async () => { await runOn([i], [id]) }
  })
}

/* 批量操作 dock（easyui FloatingActionDock 岛，内嵌平铺）：6 个操作全部平铺，无「更多」 */
const bulkDockItems = computed(() => [
  { id: 'forcemerge', label: '强制合并', icon: '#i-layers', action: () => confirmBulk('forcemerge') },
  { id: 'flush', label: '落盘 flush', icon: '#i-hard', action: () => confirmBulk('flush') },
  { id: 'refresh', label: '刷新 refresh', icon: '#i-rotate', action: () => confirmBulk('refresh') },
  { id: 'cache', label: '清除缓存', icon: '#i-zap', action: () => confirmBulk('cache') },
  { id: 'close', label: '关闭 close', icon: '#i-x', action: () => confirmBulk('close') },
  { id: 'delete', label: '删除索引…', icon: '#i-trash', danger: true, action: () => openDelete([...selected.value]) }
])

/* ── 筛选（easyui Combobox 岛）：可搜索下拉，'all' 为默认项 ── */
const HEALTH_OPTS = [
  { value: 'all', label: '健康 · 全部' },
  { value: 'green', label: 'green', selLabel: '健康 · green' },
  { value: 'yellow', label: 'yellow', selLabel: '健康 · yellow' },
  { value: 'red', label: 'red', selLabel: '健康 · red' }
]
const STATUS_OPTS = [
  { value: 'all', label: '状态 · 全部' },
  { value: 'open', label: 'open', selLabel: '状态 · open' },
  { value: 'close', label: 'close', selLabel: '状态 · close' }
]
const PAGE_OPTS = [
  { value: '50', label: '50' }, { value: '100', label: '100' }, { value: '200', label: '200' }
]
function onHealthChange(v) { fHealth.value = v || 'all'; onFilterChange() }
function onStatusChange(v) { fStatus.value = v || 'all'; onFilterChange() }

/* ── 查看详情 ── */
const detailIdx = ref('')
function openDetail(index) { detailIdx.value = index }

const createdText = (ts) => {
  if (!ts) return '—'
  const d = new Date(ts)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString('zh-CN', sameYear ? { month: '2-digit', day: '2-digit' } : { year: 'numeric', month: '2-digit', day: '2-digit' })
    + ' ' + d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
}
const hdot = (h) => (h === 'green' ? 'g' : h === 'yellow' ? 'y' : 'r')
</script>

<template>
  <div class="view-col">
    <div class="idx-head">
      <div class="ob-toolbar" style="margin-bottom:0">
        <span class="srch"><svg><use href="#i-search"/></svg><input v-model="kw" type="text" placeholder="按名称筛选索引…" @input="onFilterChange"></span>
        <EasyIsland :component="EuCombobox" :island-props="{ gid: 'health', value: fHealth, options: HEALTH_OPTS, placeholder: '健康 · 全部', searchable: false, onValueChange: onHealthChange }" />
        <EasyIsland :component="EuCombobox" :island-props="{ gid: 'status', value: fStatus, options: STATUS_OPTS, placeholder: '状态 · 全部', searchable: false, onValueChange: onStatusChange }" />
        <span class="sys-tgl" :class="{ on: showSystem }">
          <span class="sys-tgl-r">
            <EasyIsland :component="EuLiquid" :island-props="{ value: showSystem, onLabel: '系统索引', offLabel: '系统索引', onChange: setShowSystem }" />
          </span>
          <span>系统索引</span>
        </span>
        <span class="grow"></span>
        <EasyIsland :component="EuATabs" :island-props="{ tabs: [{ id: 'index', label: '索引维度' }, { id: 'alias', label: '别名维度' }], active: viewMode, pillId: 'idx-dim', onChange: (id) => switchDim(id) }" />
        <EasyIsland :component="EuSplit" :island-props="{ label: refreshLabel, icon: '#i-rotate', activeId: String(autoRefreshMs), options: REFRESH_OPTS, onMainClick: () => cs.refresh(), onOptionSelect: setAutoRefresh }" />
        <button type="button" class="btn xs" :class="{ on: opsOpen }" title="索引操作历史" @click="opsOpen = !opsOpen">
          <svg class="ic" style="width:12px;height:12px"><use href="#i-undo"/></svg>
        </button>
      </div>
      <Transition name="dock">
      <div v-if="selCount" class="bulk-dock on">
        <span class="bd-n tnum">{{ selCount }}</span>
        <span class="bd-t">已选</span>
        <EasyIsland :component="EuDock" :island-props="{ open: true, inline: true, items: bulkDockItems }" />
        <span class="bd-sep"></span>
        <button type="button" class="bd-x" @click="selected = new Set()">✕</button>
      </div>
      </Transition>
    </div>

    <div class="view-scroll">
      <div class="panel-card idx-card">
        <Transition name="dim" mode="out-in">
        <table v-if="viewMode === 'index'" key="idx" class="ob-table idx-table">
          <thead>
            <tr>
              <th style="width:34px"><input type="checkbox" :checked="allChecked" aria-label="全选" @change="toggleAll"></th>
              <th :class="{ sorted: sortKey === 'index', asc: sortKey === 'index' && sortDir === 1 }" @click="setSort('index')">索引</th>
              <th style="width:160px">别名</th>
              <th style="width:56px">健康</th>
              <th style="width:74px">状态</th>
              <th class="num" style="width:64px; cursor:pointer" :class="{ sorted: sortKey === 'pri', asc: sortKey === 'pri' && sortDir === 1 }" @click="setSort('pri')">主/副</th>
              <th class="num" style="width:110px; cursor:pointer" :class="{ sorted: sortKey === 'docs', asc: sortKey === 'docs' && sortDir === 1 }" @click="setSort('docs')">文档数</th>
              <th class="num" style="width:86px; cursor:pointer" :class="{ sorted: sortKey === 'size', asc: sortKey === 'size' && sortDir === 1 }" @click="setSort('size')">大小</th>
              <th style="width:130px; cursor:pointer" :class="{ sorted: sortKey === 'created', asc: sortKey === 'created' && sortDir === 1 }" @click="setSort('created')">创建时间</th>
            </tr>
          </thead>
          <tbody class="stagger">
            <tr v-for="(r, ri) in pagedRows" :key="r.index" :class="{ 'nav-on': detailIdx === r.index, 'row-deleting': deletingRows.has(r.index) }" :style="{ '--i': ri % pageSize }" @click="openDetail(r.index)">
              <td @click.stop><input type="checkbox" :checked="selected.has(r.index)" @change="toggleSel(r.index)"></td>
              <td class="idxname" v-tip="r.index">{{ r.index }}</td>
              <td class="alias-cell" @click.stop>
                <span v-for="a in aliasesOf(r.index).slice(0, 2)" :key="a" class="pill role mono" v-tip="a" style="font-size:10.5px; margin:0 4px 2px 0">{{ a }}</span>
                <span v-if="aliasesOf(r.index).length > 2" class="dim" style="font-size:11px">+{{ aliasesOf(r.index).length - 2 }}</span>
                <span v-if="!aliasesOf(r.index).length" class="dim" style="font-size:11px">—</span>
              </td>
              <td @click.stop><span class="hdot" :class="hdot(r.health)"></span></td>
              <td @click.stop><span class="pill" :class="r.status === 'open' ? 'open' : 'close'">{{ r.status }}</span></td>
              <td class="num">{{ r.pri }}/{{ r.rep }}</td>
              <td class="num">{{ r.docs == null ? '—' : r.docs.toLocaleString('zh-CN') }}</td>
              <td class="num">{{ r.size }}</td>
              <td class="dim created-cell">{{ createdText(r.created) }}
                <span class="ops-float" @click.stop>
                  <span class="menu-anchor">
                    <button type="button" class="btn xs" aria-label="操作" :title="'操作：' + r.index" @click="openRowMenu($event, r.index)">⋯</button>
                  </span>
                </span>
              </td>
            </tr>
            <tr v-if="!pagedRows.length">
              <td v-if="!cs.indices.length && cs.polling && !cs.lastError" class="idx-skl" colspan="9" style="padding:12px 14px">
                <div class="eu-skel" style="height:12px;width:58%;margin:7px 0"></div>
                <div class="eu-skel" style="height:12px;width:40%;margin:9px 0"></div>
                <div class="eu-skel" style="height:12px;width:52%"></div>
              </td>
              <td v-else colspan="9" style="padding:18px 14px; color:var(--fg3)">没有匹配的索引</td>
            </tr>
          </tbody>
        </table>
        <table v-else key="agg" class="ob-table idx-table alias-table">
          <thead>
            <tr>
              <th style="width:34px"></th>
              <th style="width:420px" :class="{ sorted: sortKey === 'index', asc: sortKey === 'index' && sortDir === 1 }" @click="setSort('index')">名称（别名 / 基础名）</th>
              <th class="num" style="width:70px; cursor:pointer" :class="{ sorted: sortKey === 'count', asc: sortKey === 'count' && sortDir === 1 }" @click="setSort('count')">索引数</th>
              <th style="width:64px">健康</th>
              <th class="num" style="width:110px; cursor:pointer" :class="{ sorted: sortKey === 'docs', asc: sortKey === 'docs' && sortDir === 1 }" @click="setSort('docs')">文档数</th>
              <th class="num" style="width:90px; cursor:pointer" :class="{ sorted: sortKey === 'size', asc: sortKey === 'size' && sortDir === 1 }" @click="setSort('size')">大小</th>
              <th class="num" style="width:70px; cursor:pointer" :class="{ sorted: sortKey === 'pri', asc: sortKey === 'pri' && sortDir === 1 }" @click="setSort('pri')">主分片</th>
            </tr>
          </thead>
          <tbody class="stagger">
            <template v-for="(r, ri) in flatAgg" :key="(r.kind === 'group' ? 'G:' : 'M:') + (r.key || r.index)">
              <tr v-if="r.kind === 'group'" :style="{ '--i': ri % 50 }" class="agg-row" @click="toggleAgg(r.key)">
                <td class="dim" style="text-align:center">
                  <svg class="ic" :class="{ rot: expandedAgg === r.key }" style="width:13px;height:13px;color:var(--fg3)"><use href="#i-chev-r"/></svg>
                </td>
                <td class="idxname">{{ r.name }}<span v-if="r.type === '别名'" class="pill ok" style="margin-left:8px">alias</span></td>
                <td class="num tnum">{{ r.count }}</td>
                <td><span class="hdot" :class="hdot(r.health)"></span></td>
                <td class="num tnum">{{ r.docs.toLocaleString('zh-CN') }}</td>
                <td class="num">{{ fmtSizeB(r.size) }}</td>
                <td class="num tnum">{{ r.pri }}</td>
              </tr>
              <tr v-else class="agg-member" :class="{ 'nav-on': detailIdx === r.index, 'row-deleting': deletingRows.has(r.index) }" @click="openDetail(r.index)">
                <td></td>
                <td class="idxname dim">{{ r.index }}</td>
                <td class="num tnum"></td>
                <td><span class="hdot" :class="hdot(r.health)"></span></td>
                <td class="num tnum">{{ r.docs == null ? '—' : r.docs.toLocaleString('zh-CN') }}</td>
                <td class="num">{{ r.size }}</td>
                <td class="num tnum">{{ r.pri != null ? r.pri : '—' }}</td>
              </tr>
            </template>
            <tr v-if="!flatAgg.length">
              <td v-if="!cs.indices.length && cs.polling && !cs.lastError" class="idx-skl" colspan="7" style="padding:12px 14px">
                <div class="eu-skel" style="height:12px;width:58%;margin:7px 0"></div>
                <div class="eu-skel" style="height:12px;width:40%;margin:9px 0"></div>
                <div class="eu-skel" style="height:12px;width:52%"></div>
              </td>
              <td v-else colspan="7" style="padding:18px 14px; color:var(--fg3)">没有匹配的聚合组（该集群可能没有别名索引）</td>
            </tr>
          </tbody>
        </table>
        </Transition>
      </div>

      <!-- 分页条：sticky 底部常驻 -->
      <div class="pg-bar" v-if="activeRows.length">
        <span class="cnt">第 {{ (page - 1) * pageSize + 1 }}–{{ Math.min(page * pageSize, activeRows.length) }} 条 · 共 {{ activeRows.length.toLocaleString('zh-CN') }} 条</span>
        <span class="grow"></span>
        <span class="cnt">每页</span>
        <EasyIsland :component="EuCombobox" :island-props="{ gid: 'pagesize', value: String(pageSize), options: PAGE_OPTS, placeholder: '100', width: 86, searchable: false, onValueChange: (v) => setPageSize(Number(v)) }" />
        <span class="vsep"></span>
        <EasyIsland :component="EuSlidePag" :island-props="{ pageCount: totalPages, page, siblingCount: 1, showControls: true, pillId: 'idx-page', onChange: goPage }" />
      </div>
    </div>

    <!-- 行内操作菜单 -->
    <MenuPopover ref="rowMenuRef" :items="rowMenuItems" @select="onRowMenu" />

    <!-- 单索引详情（玻璃卡：概要 + 分片分布 + mapping/settings/stats） -->
    <IndexDetail v-if="detailIdx" :index="detailIdx" @close="detailIdx = ''" />

    <!-- 删除执行中浮标（easyui React 岛 · 进行时特效）：索引真消失前常驻，完成即收起 -->
    <div class="ppill-host">
      <EasyIsland :component="ProgressPill" :island-props="{ open: delProg.open, label: delProg.label, done: delProg.done, total: delProg.total }" />
    </div>

    <!-- 删除/操作二次确认（easyui SettleModal 岛）：settle 落位 + 声明式确认字段 -->
    <EasyIsland :component="EuSettle" :island-props="{ open: delOpen, title: '删除索引', icon: '#i-trash', danger: true, description: '将永久删除以下索引及其全部分片数据，此操作不可恢复。', targets: delTargets, warn: delTargets.length === 1 ? '请输入完整的索引名以确认：' : '请输入「删除」以确认：', requirePhrase: true, phrase: delInput, phrasePlaceholder: delTargets.length === 1 ? delTargets[0] : '删除', onPhraseChange: (v) => (delInput = v), confirmText: '删除', confirmDisabled: !delConfirmOk, onClose: () => (delOpen = false), onConfirm: doDeleteReal }" />
    <EasyIsland :component="EuSettle" :island-props="{ open: confirmState.open, title: '确认' + confirmState.title, description: '该操作将立即生效，请确认。', targets: confirmState.targets, api: confirmState.api, danger: confirmState.danger, confirmText: '确认执行', busy: confirmState.busy, onClose: () => (confirmState.open = false), onConfirm: doConfirm }" />
    <!-- 克隆/重建：目标名=自由参数（预填默认可改），动态校验提示 -->
    <EasyIsland :component="EuSettle" :island-props="{ open: inputOp.open, title: inputOp.title, icon: inputOp.title === '克隆索引' ? '#i-plus' : '#i-undo', description: inputOp.desc, targets: [inputOp.src], api: inputOp.api, warn: inputOpHint || '目标索引名（可自定义）：', requirePhrase: true, phrase: inputOp.phrase, phrasePlaceholder: inputOp.ph, onPhraseChange: (v) => (inputOp.phrase = v), confirmText: inputOp.title === '克隆索引' ? '克隆' : '重建', confirmDisabled: !inputOpOk || inputOp.busy, busy: inputOp.busy, onClose: () => (inputOp.open = false), onConfirm: doInputOp }" />
    <!-- 索引操作历史抽屉：锚定 idx-head 下方 -->
    <div v-if="opsOpen" class="ops-drawer">
      <div class="ops-h">
        <span>索引操作历史（当前集群 · 最多 100 条）</span>
        <span class="grow"></span>
        <button type="button" class="btn xs danger" @click="clearOpsHist">{{ opsArm ? '确认清空' : '清空' }}</button>
      </div>
      <div v-if="!opsHist.length" class="ops-empty">暂无操作记录——写操作（开关/合并/删除/克隆/重建等）完成后这里会留痕</div>
      <div v-for="(h, i) in opsHist" :key="h.ts + '' + i" class="ops-row">
        <span class="pill" :class="h.ok ? 'ok' : 'close'">{{ h.ok ? '成功' : '失败' }}</span>
        <span class="op-nm">{{ h.op }}</span>
        <span class="mono op-idx">{{ h.index }}</span>
        <span class="grow"></span>
        <span class="cnt" :title="h.detail">{{ h.detail || '' }}{{ new Date(h.ts).toLocaleString('zh-CN', { hour12: false }) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 索引操作历史抽屉（锚定 .idx-head，本文件此前无 scoped 块） */
.idx-head{position:relative}
.ops-drawer{position:absolute; top:calc(100% + 8px); right:14px; width:min(620px, 92%); z-index:80;
  background-image:linear-gradient(var(--chrome), var(--chrome)); background-color:var(--bg);
  border:1px solid var(--border); border-radius:12px; box-shadow:0 18px 48px rgba(0,0,0,.45);
  padding:10px 12px; max-height:min(420px, calc(100vh - 200px)); overflow-y:auto}
.ops-h{display:flex; align-items:center; gap:10px; font-size:12px; color:var(--fg2); padding:2px 4px 8px}
.ops-empty{padding:14px; color:var(--fg3); font-size:12px}
.ops-row{display:flex; align-items:center; gap:9px; padding:6px 8px; border-radius:8px; font-size:12px}
.ops-row:hover{background:var(--hoverbg)}
.op-nm{color:var(--fg); font-weight:600; flex:none}
.op-idx{overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:38%; color:var(--fg2)}
.ops-row .cnt{font-size:11px; color:var(--fg3); flex:none; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:30%}
</style>

