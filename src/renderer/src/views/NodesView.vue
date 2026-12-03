<script setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import MetricLine from '../components/MetricLine.vue'
import AnalyzeDrill from '../components/AnalyzeDrill.vue'
import Modal from '../components/Modal.vue'
import EasyIsland from '../components/EasyIsland.vue'
import { DonutChart, LiveLineChart, SplitButton as EuSplit, AreaChartCard as EuArea, SlidePagination as EuSlidePag } from '../../../easyui/index.js'
import { useClusterStore } from '../stores/cluster.js'
import { useUiStore } from '../stores/ui.js'

/** 节点页（L2）：节点横卡（四图，hover 分析/右键菜单）+ 详情（热点线程/深度时间线/深度指标）+ 深度分析卡 */
const cs = useClusterStore()
const ui = useUiStore()

const detailName = ref('')          // 展开详情的节点名（行下方内嵌），默认收起、点行展开
const resInterval = ref(cs.resInterval)
const htBusy = ref(false)
const htData = ref(null)
const htError = ref('')
const deep = ref(null)              // 节点深度指标（GC/线程池/断路器/HTTP/IO）
const deepBusy = ref(false)

/* ── 热点线程：手动抓取 + 可选自动周期（手动/30s/1m/5m，仅详情展开期间运行） ── */
const HT_FREQS = [{ v: 0, label: '手动' }, { v: 30, label: '30s' }, { v: 60, label: '1m' }, { v: 300, label: '5m' }]
const htFreq = ref(Number(localStorage.getItem('ob-ht-auto')) || 0)
let htTimer = null
function setHtFreq(v) {
  htFreq.value = v
  try { localStorage.setItem('ob-ht-auto', String(v)) } catch {}
  restartHtTimer()
}
function restartHtTimer() {
  stopHtTimer()
  if (htFreq.value && detailName.value) {
    captureHt()
    htTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && detailName.value) captureHt()
    }, htFreq.value * 1000)
  }
}
function stopHtTimer() { if (htTimer) { clearInterval(htTimer); htTimer = null } }

const RES_OPTS = [{ id: '0', label: '关' }, { id: '2000', label: '2s' }, { id: '5000', label: '5s' }, { id: '10000', label: '10s' }, { id: '30000', label: '30s' }]
const resLabel = computed(() => (resInterval.value > 0 ? `刷新 · ${resInterval.value / 1000}s` : '刷新'))

function onResInterval(ms) {
  resInterval.value = ms
  cs.setResInterval(ms)   // 该页独立控制节点采集频率（0=关闭自动采集，仅手动刷新）
}

const seriesOf = (name) => cs.nodeSeries[name] || { cpu: [], heap: [], disk: [], nonHeap: [], ts: [] }
const lastOf = (arr) => (arr && arr.length ? arr[arr.length - 1] : null)

function fmtBytes(b) {
  if (b == null) return '—'
  return b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB'
    : b >= 1048576 ? (b / 1048576).toFixed(0) + ' MB'
    : b >= 1024 ? (b / 1024).toFixed(0) + ' KB' : b + ' B'
}
/* load_1m 无单位（平均等待任务数），按核数归一为百分比 */
const fmtLoad = (n) => {
  if (n.load1m == null) return '—'
  if (n.cores) return Math.round((n.load1m / n.cores) * 1000) / 10 + '%'
  return n.load1m.toFixed(2)
}
const loadTitle = (n) => (n.load1m == null
  ? '该平台不提供系统负载指标'
  : `load_1m ${n.load1m}${n.cores ? ' / ' + n.cores + ' cores（按核数归一为百分比）' : '（未取得核数，显示原值）'}`)
const resColor = (pct) => (pct == null ? 'var(--accent)' : pct >= 90 ? 'var(--red)' : pct >= 85 ? 'var(--yellow)' : 'var(--accent)')
const resColor2 = (pct) => (pct != null && pct >= 85 ? 'y' : 'g')

/* ── 指标图 props(与总览节点资源同构:easyui DonutChart ×3 + LiveLineChart) ── */
const NEUTRAL = 'rgba(127,127,140,.18)'
const pctTxt = (v) => (v == null ? '—' : (Math.round(v * 10) / 10) + '%')
function cpuDonutProps(n) {
  /* 审计 P1 防御兜底：负值（如 Windows os.cpu.percent=-1）→ null → 显示「—」 */
  const pct = n.cpuPct != null && n.cpuPct >= 0 && Number.isFinite(n.cpuPct) ? n.cpuPct : null
  const p = pct != null && Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0
  return {
    data: [{ label: '已用', value: p, color: resColor(pct) }, { label: '空闲', value: Math.max(0, 100 - p), color: NEUTRAL }],
    size: 150, thickness: 13, centerLabel: 'CPU',
    centerText: pctTxt(pct), showLegend: false, ariaLabel: 'CPU 环形图（已用/空闲）'
  }
}
function heapDonutProps(n) {
  const pct = n.heapPct
  const data = n.heapMaxBytes != null
    ? [{ label: '已用', value: n.heapUsedBytes ?? 0, color: resColor(pct) }, { label: '空闲', value: Math.max(0, n.heapMaxBytes - (n.heapUsedBytes ?? 0)), color: NEUTRAL }]
    : [{ label: '已用', value: pct ?? 0, color: resColor(pct) }]
  return {
    data, size: 150, thickness: 13,
    centerLabel: 'Heap（堆内存）',
    centerText: pctTxt(pct),
    formatValue: fmtBytes, ariaLabel: 'Heap 环形图（已用/空闲）'
  }
}
function diskDonutProps(n) {
  const pct = n.diskPct
  const used = n.diskTotalBytes != null && n.diskAvailBytes != null ? Math.max(0, n.diskTotalBytes - n.diskAvailBytes) : null
  const data = used != null
    ? [{ label: '已用', value: used, color: resColor(pct) }, { label: '剩余', value: n.diskAvailBytes, color: NEUTRAL }]
    : [{ label: '已用', value: pct ?? 0, color: resColor(pct) }]
  return {
    data, size: 150, thickness: 13,
    centerLabel: 'Disk（磁盘水位）',
    centerText: pctTxt(pct),
    formatValue: fmtBytes, ariaLabel: 'Disk 环形图（已用/剩余）'
  }
}
function liveProps(n) {
  const s0 = seriesOf(n.name)
  return {
    initial: (s0.nonHeap || []).filter((v) => v != null).slice(-60),
    intervalMs: cs.resInterval || 5000,
    windowSeconds: 300,
    height: 150,
    color: 'var(--data)',
    formatValue: fmtBytes,
    ariaLabel: 'Non-Heap 实时曲线',
    source: (push) => {
      let lastTs = 0
      const timer = setInterval(() => {
        const cur = seriesOf(n.name)
        const ts = cur.ts || []
        if (!ts.length) return
        const t = ts[ts.length - 1]
        if (t === lastTs) return
        lastTs = t
        const v = (cur.nonHeap || [])[cur.nonHeap.length - 1]
        // 不传采集侧时间戳:LiveLineChart 内部以 Date.now() 打点,与滚动窗口时钟同源
        if (v != null) push(v)
      }, 1500)
      return () => clearInterval(timer)
    }
  }
}

function toggleDetail(n) {
  if (detailName.value === n.name) { detailName.value = ''; stopHtTimer(); return }
  detailName.value = n.name
  htData.value = null
  htError.value = ''
  deep.value = null
  loadDeep(n.name)
  loadDeepHistory(n.name)   // M1：GC 占比 / rejected 时间线（随主采集入库，非即时抓取）
  restartHtTimer()   // 若处于自动周期，展开即抓一次并续跑
}

/* ── M1 深度时间线：吃 metric_samples 入库数据 ── */
const deepHist = ref(null)        // { gcOld, gcYoung, rejWrite, rejSearch, rejMerge } 各 {ts, values}
const deepHistBusy = ref(false)
const DH_SPAN = 3600e3            // 展开详情默认看近 1h
/* M2：阈值来自指标注册表（rejected>0 即告警线；GC 暂无默认口径） */
const regMap = ref({})
{
  window.obsidian.metricsRegistry().then((r) => {
    if (r.ok) { const m = {}; for (const x of r.metrics) m[x.key] = x; regMap.value = m }
  }).catch(() => {})
}
const rejMarkline = computed(() => {
  const m = regMap.value.threadpool_rejected_write
  return m && m.alert ? { value: m.alert.threshold, label: `阈值 ${m.alert.threshold}` } : null
})
/* 双序列合并为一张图的两个图例（AreaChartCard 岛：write 主序列 + search 对照）——
   yMax 兜底阈值上浮 15%，保证阈值线在全零数据下也落在值域内可见 */
const pctFmt = (v) => (Math.round(v * 100) / 100) + '%'
const numFmt = (v) => String(Math.round(v * 100) / 100)
const gcSeries = computed(() => {
  const h = deepHist.value
  if (!h || !h.gcOld) return []
  const out = [{ label: 'old（老年代）', ts: h.gcOld.ts, values: h.gcOld.values, color: 'var(--red)' }]
  if (h.gcYoung) out.push({ label: 'young（年轻代）', ts: h.gcYoung.ts, values: h.gcYoung.values, color: 'var(--yellow)' })
  return out
})
const rejSeries = computed(() => {
  const h = deepHist.value
  if (!h || !h.rejWrite) return []
  const out = [{ label: 'write（写入池）', ts: h.rejWrite.ts, values: h.rejWrite.values, color: 'var(--red)' }]
  if (h.rejSearch) out.push({ label: 'search（查询池）', ts: h.rejSearch.ts, values: h.rejSearch.values, color: 'var(--yellow)' })
  return out
})
const rejYMax = computed(() => (rejMarkline.value ? rejMarkline.value.value * 1.15 : null))
/* M4：节点 Rejected 时间线点击 → 钻取（带节点上下文） */
const drillOpen = ref(false)
const drillPayload = ref(null)
function openDrill() {
  const s = deepHist.value && deepHist.value.rejWrite
  let ts = Date.now()
  if (s && s.ts) { for (let i = s.ts.length - 1; i >= 0; i--) if (s.values[i] != null) { ts = s.ts[i]; break } }
  drillPayload.value = { node: detailName.value, metric: 'threadpool_rejected_write', ts }
  drillOpen.value = true
}
async function loadDeepHistory(name) {
  deepHistBusy.value = true
  deepHist.value = null
  try {
    const defs = [
      { key: 'gcOld', scope: 'node', scopeId: name, metric: 'gc_old_ratio' },
      { key: 'gcYoung', scope: 'node', scopeId: name, metric: 'gc_young_ratio' },
      { key: 'rejWrite', scope: 'node', scopeId: name, metric: 'threadpool_rejected_write' },
      { key: 'rejSearch', scope: 'node', scopeId: name, metric: 'threadpool_rejected_search' },
      { key: 'rejMerge', scope: 'node', scopeId: name, metric: 'threadpool_rejected_merge' }
    ]
    const r = await window.obsidian.metricsHistory({ defs, spanMs: DH_SPAN })
    if (r.ok && detailName.value === name) {
      const map = {}
      for (const s of r.series) map[s.key] = { ts: s.ts, values: s.values }
      deepHist.value = map
    }
  } finally { deepHistBusy.value = false }
}
/* 角色规整：master/data(含 data_hot 等)/ingest；都不命中视为 coordinating（C2 节点角色 chips） */
function roleChips(n) {
  const rs = n.roles || []
  const pick = []
  if (rs.includes('master')) pick.push('master')
  if (rs.includes('data') || rs.some((r) => String(r).startsWith('data_'))) pick.push('data')
  if (rs.includes('ingest')) pick.push('ingest')
  if (!pick.length) pick.push('coordinating')
  return pick
}

/* ── 节点排序：名称/CPU/Heap/磁盘（采集行本身按名称固定排序，此处仅视图排序） ── */
const NODE_SORTS = [
  { value: 'name', label: '按名称' },
  { value: 'cpu', label: '按 CPU' },
  { value: 'heap', label: '按 Heap' },
  { value: 'disk', label: '按磁盘' }
]
const nodeSort = ref('name')
const nodeSortLabel = computed(() => (NODE_SORTS.find((x) => x.value === nodeSort.value) || NODE_SORTS[0]).label)
const sortedNodes = computed(() => {
  const arr = [...cs.nodes]
  if (nodeSort.value === 'cpu') arr.sort((a, b) => (b.cpuPct || 0) - (a.cpuPct || 0))
  else if (nodeSort.value === 'heap') arr.sort((a, b) => (b.heapPct || 0) - (a.heapPct || 0))
  else if (nodeSort.value === 'disk') arr.sort((a, b) => (b.diskPct || 0) - (a.diskPct || 0))
  else arr.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
  return arr
})
async function loadDeep(name) {
  deepBusy.value = true
  try {
    const r = await window.obsidian.nodesDeep(name)
    deep.value = r.ok ? r.data : null
    if (!r.ok) ui.toast('深度指标加载失败：' + r.error, 'err')
  } finally { deepBusy.value = false }
}
async function captureHt() {
  if (!detailName.value) return
  htBusy.value = true
  htError.value = ''
  try {
    const r = await window.obsidian.hotThreads(detailName.value, { threads: 10, snapshots: 5 })
    if (r.ok) {
      // 兜底：主进程已按节点过滤，个别版本 name 过滤不生效时这里再过滤一次
      const mine = (r.data.parsed.nodes || []).filter((seg) => seg.node === detailName.value)
      htData.value = { nodes: mine.length ? mine : r.data.parsed.nodes }
    } else htError.value = r.error
  } finally { htBusy.value = false }
}
const topThreads = (seg) => [...(seg.threads || [])].sort((a, b) => b.pct - a.pct).slice(0, 6)
const msDur = (t) => `${t.ms}${t.msUnit}`

/* ── 深度分析卡（B1）：四指标卡 hover"⌖ 分析"+ 右键菜单 → 三段式玻璃卡 ── */
const KINDS = {
  heap: { title: 'Heap（堆内存）', series: 'heap', fmt: fmtBytes, note: '堆内存 = 缓存 + 段内存 + 查询压力。下表按缓存与段占用合计排序，行内可清理缓存。' },
  nonheap: { title: 'Non-Heap（堆外内存）', series: 'nonHeap', fmt: fmtBytes, note: '堆外 = 写入缓冲 + 网络缓冲 + 段映射等。写入缓冲可按索引精确分账；网络缓冲等无法按索引分解。' },
  disk: { title: 'Disk（磁盘水位）', series: 'disk', fmt: (v) => (v == null ? '—' : v + '%'), note: '磁盘水位 = 已用 / 总量。下表按存储占用排序。' },
  cpu: { title: 'CPU', series: 'cpu', fmt: (v) => (v == null ? '—' : v + '%'), note: 'CPU 热点归因走热点线程——展开对应节点详情自动抓取栈级采样。' }
}
const anOpen = ref(false)
const anKind = ref('heap')
const anNode = ref('')
const anBusy = ref(false)
const anData = ref(null)
const anError = ref('')
const anMenu = ref(null)        // 右键菜单 {x, y, node, kind}
const anConfirmIdx = ref('')    // 清缓存二次确认
const anClearBusy = ref('')

/* ── 分解归因索引列表：搜索 + 分页（SlidePagination 岛，纯前端过滤，15 条/页） ── */
const AN_PAGE_SIZE = 15
const anKw = ref('')
const anPage = ref(1)
const anRows = computed(() => {
  const d = anData.value
  if (!d || !d.indices) return []
  return anKind.value === 'disk' ? [...d.indices].sort((a, b) => (b.store || 0) - (a.store || 0)) : d.indices
})
const anFiltered = computed(() => {
  const kw = anKw.value.trim().toLowerCase()
  return kw ? anRows.value.filter((r) => r.index.toLowerCase().includes(kw)) : anRows.value
})
const anPageCount = computed(() => Math.max(1, Math.ceil(anFiltered.value.length / AN_PAGE_SIZE)))
const anPaged = computed(() => anFiltered.value.slice((anPage.value - 1) * AN_PAGE_SIZE, anPage.value * AN_PAGE_SIZE))
function goAnPage(p) { anPage.value = p }
watch([anKw, anKind], () => { anPage.value = 1 })              // 换词/换维度回第一页
watch(anPageCount, (c) => { if (anPage.value > c) anPage.value = c })   // 数据收缩时页码越界收敛

const anCur = (n, kind) => ({
  cpu: n.cpuPct == null ? '—' : n.cpuPct + '%',
  heap: fmtBytes(n.heapUsedBytes),
  nonheap: fmtBytes(n.nonHeapBytes),
  disk: n.diskPct == null ? '—' : n.diskPct + '%'
}[kind])
const anSeries = () => seriesOf(anNode.value)[KINDS[anKind.value].series] || []
const anTs = () => seriesOf(anNode.value).ts || []

function openMenu(e, nodeName, kind) {
  const n = cs.nodes.find((x) => x.name === nodeName)
  anMenu.value = { x: Math.min(e.clientX, window.innerWidth - 190), y: Math.min(e.clientY, window.innerHeight - 110), node: nodeName, kind, val: n ? anCur(n, kind) : '—' }
}
function onDocClick(e) {
  if (anMenu.value && !e.target.closest('.an-menu')) anMenu.value = null
}
document.addEventListener('click', onDocClick)
onBeforeUnmount(() => { document.removeEventListener('click', onDocClick); stopHtTimer() })

function openAnalyze(node, kind) {
  anMenu.value = null
  anKind.value = kind
  anNode.value = node
  anOpen.value = true
  anData.value = null
  anError.value = ''
  anKw.value = ''
  anPage.value = 1
  loadAnalyze()
}
async function loadAnalyze() {
  if (anKind.value === 'cpu') return
  anBusy.value = true
  try {
    const r = await window.obsidian.analyzeNode(anNode.value)
    if (r.ok && r.data.found) anData.value = r.data
    else anError.value = r.ok ? '未找到该节点的统计信息' : r.error
  } finally { anBusy.value = false }
}
async function copyText(text, tip) {
  try { await navigator.clipboard.writeText(text); ui.toast(tip || '已复制', 'ok') } catch {}
}
function goHotThreads() {
  const node = cs.nodes.find((x) => x.name === anNode.value)
  anOpen.value = false
  if (node && detailName.value !== node.name) toggleDetail(node)
  captureHt()
}
async function clearCache() {
  const idx = anConfirmIdx.value
  anClearBusy.value = idx
  try {
    const r = await window.obsidian.esRequest({ method: 'POST', path: `/${encodeURIComponent(idx)}/_cache/clear?query=true&fielddata=true&request=true` })
    ui.toast(r.ok ? `${idx} 缓存已清理` : '清理失败：' + (r.error || r.status), r.ok ? 'ok' : 'err')
    if (r.ok) anConfirmIdx.value = ''
  } finally { anClearBusy.value = '' }
}


/* ── 插件卡（B2）已迁出：分词是集群属性，入口在总览页集群档案"分词能力"弹层（2026-11-02 用户拍板）── */

</script>

<template>
  <div class="view-col">
      <div class="view-head">
      <div class="ob-toolbar" style="margin-bottom:0">
        <span class="grow"></span>
        <EasyIsland :component="EuSplit" :island-props="{ label: nodeSortLabel, icon: '#i-list', activeId: nodeSort, options: NODE_SORTS, onOptionSelect: (v) => (nodeSort = v) }" />
        <EasyIsland :component="EuSplit" :island-props="{ label: resLabel, icon: '#i-rotate', activeId: String(resInterval), options: RES_OPTS, onMainClick: () => cs.refreshNodes(), onOptionSelect: onResInterval }" />
      </div>
    </div>

    <div class="view-scroll">
      <!-- 节点全宽横卡（上下堆叠） -->
      <div class="node-rows">
        <div v-for="n in sortedNodes" :key="n.id || n.name" class="node-row" :class="{ open: detailName === n.name }">
          <div class="nr-head" @click="toggleDetail(n)">
            <span class="dot on" :class="resColor2(n.cpuPct)"></span>
            <span class="nr-nm mono">{{ n.name }}</span>
            <span class="nr-ip mono">{{ n.ip || '—' }}</span>
            <span v-for="r in roleChips(n)" :key="r" class="pill role nr-role" :class="r" :title="'节点角色（_nodes roles）'">{{ r }}</span>
            <span v-if="n.load1m != null" class="nr-chip" :title="loadTitle(n)">Load（负载） {{ fmtLoad(n) }}</span>
            <span class="grow"></span>
            <span class="nr-hint">{{ detailName === n.name ? '收起 ▴' : '详情 ▾' }}</span>
          </div>
          <div class="nr-sparks">
            <div class="spark-cell an-cell" @contextmenu.prevent="openMenu($event, n.name, 'cpu')">
              <button type="button" class="an-btn" title="深度分析" @click.stop="openAnalyze(n.name, 'cpu')"><svg class="ic"><use href="#i-search"/></svg></button>
              <EasyIsland :component="DonutChart" :island-props="cpuDonutProps(n)" />
            </div>
            <div class="spark-cell an-cell" @contextmenu.prevent="openMenu($event, n.name, 'heap')">
              <button type="button" class="an-btn" title="深度分析" @click.stop="openAnalyze(n.name, 'heap')"><svg class="ic"><use href="#i-search"/></svg></button>
              <EasyIsland :component="DonutChart" :island-props="heapDonutProps(n)" />
            </div>
            <div class="spark-cell an-cell" @contextmenu.prevent="openMenu($event, n.name, 'nonheap')">
              <button type="button" class="an-btn" title="深度分析" @click.stop="openAnalyze(n.name, 'nonheap')"><svg class="ic"><use href="#i-search"/></svg></button>
              <div class="sp-head"><span class="lbl">Non-Heap（堆外内存）</span><span class="cur tnum">{{ fmtBytes(lastOf(seriesOf(n.name).nonHeap)) }}</span></div>
              <EasyIsland :component="LiveLineChart" :island-props="liveProps(n)" />
            </div>
            <div class="spark-cell an-cell" @contextmenu.prevent="openMenu($event, n.name, 'disk')">
              <button type="button" class="an-btn" title="深度分析" @click.stop="openAnalyze(n.name, 'disk')"><svg class="ic"><use href="#i-search"/></svg></button>
              <EasyIsland :component="DonutChart" :island-props="diskDonutProps(n)" />
            </div>
          </div>

          <!-- 内嵌详情：热点线程 + GC/Rejected 时间线（双序列图卡）+ 深度指标（全宽） -->
          <div v-if="detailName === n.name" class="nd-wrap">
            <div class="nd-grid">
              <!-- 热点线程：跨全宽（明细行 flex-wrap，宽卡容纳更多上下文） -->
              <div class="panel-card nd-card nd-wide">
                <div class="panel-head">
                  <svg style="color:var(--red)"><use href="#i-flame"/></svg>Hot Threads（热点线程）
                  <span class="hint">栈级采样 · 500ms × 5 快照</span>
                  <EasyIsland :component="EuSplit" :island-props="{ label: htBusy ? '抓取中…' : '抓取热点', variant: 'primary', activeId: String(htFreq), options: HT_FREQS.map((f) => ({ id: String(f.v), label: f.label })), onMainClick: captureHt, onOptionSelect: (id) => setHtFreq(Number(id)) }" />
                </div>
                <div class="nd-body">
                  <div v-if="htError" class="tls-warn" style="margin:0 0 8px">{{ htError }}</div>
                  <template v-if="htData">
                    <div v-for="seg in htData.nodes" :key="seg.node" style="margin-bottom:10px">
                      <div class="nd-seg-nm mono">{{ seg.node }}</div>
                      <div class="nd-seg-nm" style="font-size:11px">池占比聚合</div>
                      <div v-for="(p, pi) in seg.pools" :key="p.pool" class="ht-row" :class="{ lead: pi === 0 }">
                        <span class="n">{{ p.pool }}</span>
                        <span class="bar"><i :style="{ width: Math.min(100, p.pct) + '%' }"></i></span>
                        <span class="pc tnum">{{ p.pct }}%</span>
                      </div>
                      <div class="nd-seg-nm" style="font-size:11px; margin-top:8px">热点线程明细（Top {{ topThreads(seg).length }} / {{ seg.threads.length }}）</div>
                      <div v-for="(t, i) in topThreads(seg)" :key="t.thread + i" class="htd-row" :class="{ lead: i === 0 }">
                        <span class="htd-pct tnum">{{ t.pct }}%</span>
                        <span class="htd-tag" :class="{ idle: t.label === '空闲等待' }">{{ t.label }}</span>
                        <span v-if="t.indices.length" class="htd-idx mono" :title="'涉及索引：' + t.indices.join(', ')">{{ t.indices[0] }}<template v-if="t.indices.length > 1"> +{{ t.indices.length - 1 }}</template></span>
                        <span class="htd-meta">{{ t.pool }} · {{ msDur(t) }}<template v-if="t.snapshots"> · {{ t.snapshots.shared }}/{{ t.snapshots.total }}</template></span>
                        <span v-if="t.persistent" class="pill ok" style="flex:none">持续</span>
                        <details class="ht-stack"><summary>栈</summary><pre class="ht-pre">{{ t.frames.join('\n') }}</pre></details>
                      </div>
                      <div v-if="!seg.threads.length" class="nd-empty" style="padding:8px 0">本轮快照未捕获活跃线程（节点较空闲）</div>
                    </div>
                  </template>
                  <div v-else-if="htBusy" class="nd-empty"><span class="spin"></span>正在采样热点线程…</div>
                  <div v-else-if="!htError" class="nd-empty">
                    <svg class="ic" style="width:20px;height:20px;color:var(--fg3)"><use href="#i-flame"/></svg>
                    尚未抓取热点
                  </div>
                </div>
              </div>

              <!-- M1 深度时间线：GC 停顿占比——随主采集入库；old/young 合并为单图双图例 -->
              <div class="panel-card nd-card">
                <div class="panel-head">
                  <svg style="color:var(--yellow)"><use href="#i-rotate"/></svg>GC Pause Ratio（GC 停顿占比）
                  <span class="hint">占墙钟 % · 近 1h</span>
                  <button type="button" class="eb-btn eb-xs" :disabled="deepHistBusy" @click="loadDeepHistory(detailName)">
                    <svg class="ic" style="width:11px;height:11px"><use href="#i-rotate"/></svg>刷新
                  </button>
                </div>
                <div class="nd-body">
                  <EasyIsland v-if="gcSeries.length" :component="EuArea" :island-props="{ series: gcSeries, height: 174, unit: '%', fmt: pctFmt }" />
                  <div v-else-if="deepHistBusy" class="nd-empty"><span class="spin"></span>加载时间线…</div>
                  <div v-else class="nd-empty">样本积累中——GC 占比随主采集入库，约两个采集周期后出线</div>
                </div>
              </div>

              <!-- 线程池拒绝：与 GC 并排（write/search 合并为单图双图例） -->
              <div class="panel-card nd-card panel-drill" @click="openDrill">
                <div class="panel-head">
                  <svg style="color:var(--red)"><use href="#i-zap"/></svg>Thread Pool Rejected（线程池拒绝）
                  <span class="hint">⌖ 点击图面分析此刻 · 近 1h</span>
                </div>
                <div class="nd-body">
                  <EasyIsland v-if="rejSeries.length" :component="EuArea" :island-props="{ series: rejSeries, threshold: rejMarkline ? rejMarkline.value : null, thresholdLabel: rejMarkline ? rejMarkline.label : '', yMax: rejYMax, height: 174, fmt: numFmt }" />
                  <div v-else-if="deepHistBusy" class="nd-empty"><span class="spin"></span>加载时间线…</div>
                  <div v-else class="nd-empty">样本积累中——rejected 随主采集入库，约两个采集周期后出线</div>
                </div>
              </div>
            </div>

            <!-- 深度指标（ES 监控热点：GC / 线程池 / 断路器 / HTTP / 段） -->
            <div class="panel-card nd-card">
              <div class="panel-head">
                <svg style="color:var(--data)"><use href="#i-activity"/></svg>Deep Metrics（深度指标）
                <span class="hint">GC / Thread Pools / Breakers / HTTP / Segments{{ deepBusy ? ' · 加载中…' : '' }}</span>
              </div>
              <div v-if="deep" class="nd-body">
                <!-- 指标 tile：数值大字先行，键名退后（替代键值两端对齐行） -->
                <div class="dm-grid">
                  <div class="dm-tile"><span class="v tnum">{{ deep.segments ? deep.segments.count : '—' }}</span><span class="k">Segments（段数量）</span></div>
                  <div class="dm-tile"><span class="v tnum">{{ deep.segments ? fmtBytes(deep.segments.memoryBytes) : '—' }}</span><span class="k">Segments Mem（段内存）</span></div>
                  <div class="dm-tile"><span class="v tnum">{{ deep.docs ? deep.docs.count.toLocaleString('zh-CN') : '—' }}</span><span class="k">Docs（文档数）</span></div>
                  <div class="dm-tile"><span class="v tnum">{{ deep.store ? fmtBytes(deep.store) : '—' }}</span><span class="k">Store（存储）</span></div>
                  <div class="dm-tile"><span class="v tnum">{{ deep.http ? deep.http.currentOpen : '—' }}</span><span class="k">HTTP Open（HTTP 连接）</span></div>
                  <div class="dm-tile"><span class="v tnum">{{ deep.http ? deep.http.totalOpened.toLocaleString('zh-CN') : '—' }}</span><span class="k">HTTP Total（HTTP 累计）</span></div>
                </div>
                <div class="fd-bh"><span class="sn">G</span>GC（垃圾回收）<span class="dim">· Count / Total Time（次数/累计耗时）</span></div>
                <div style="display:flex; gap:14px; flex-wrap:wrap; font-size:12px; color:var(--fg2); margin-bottom:10px">
                  <span v-for="g in deep.gc || []" :key="g.name" class="chip">{{ g.name }}：<b class="tnum">{{ g.count }}</b> 次 / <b class="tnum">{{ Math.round(g.timeMs / 100) / 10 }}s</b></span>
                  <span v-if="!(deep.gc || []).length" style="color:var(--fg3)">无 GC 记录</span>
                </div>
                <div class="fd-bh"><span class="sn">P</span>Thread Pools（线程池）<span class="dim">· rejected &gt; 0 是背压信号 · completed 为自启动累计值</span></div>
                <table class="ob-table" style="font-size:11.5px" v-if="(deep.threadPools || []).length">
                  <thead><tr><th>池</th><th class="num">active</th><th class="num">queue</th><th class="num">rejected</th><th class="num">completed（累计）</th></tr></thead>
                  <tbody>
                    <tr v-for="tp in deep.threadPools" :key="tp.name">
                      <td class="idxname">{{ tp.name }}</td>
                      <td class="num">{{ tp.active }}</td>
                      <td class="num tnum" :style="tp.queue > 0 ? 'color:var(--yellow); font-weight:700' : ''">{{ tp.queue }}</td>
                      <td class="num tnum" :style="tp.rejected > 0 ? 'color:var(--red); font-weight:700' : ''">{{ tp.rejected }}</td>
                      <td class="num tnum">{{ tp.completed.toLocaleString('zh-CN') }}</td>
                    </tr>
                  </tbody>
                </table>
                <div class="fd-bh" style="margin-top:10px"><span class="sn">B</span>Circuit Breakers（断路器）<span class="dim">· estimated / limit</span></div>
                <div style="display:flex; gap:14px; flex-wrap:wrap; font-size:12px; color:var(--fg2)">
                  <span v-for="b in deep.breakers || []" :key="b.name" class="chip">{{ b.name }}：<b class="tnum">{{ fmtBytes(b.sizeBytes) }}</b><template v-if="b.pct != null"> / {{ b.pct }}%</template></span>
                </div>
              </div>
              <div v-else class="nd-empty"><span class="spin"></span>加载深度指标…</div>
            </div>
          </div>
        </div>
        <div v-if="!cs.nodes.length" style="padding:16px; color:var(--fg3); font-size:12.5px">等待采集…</div>
      </div>
    </div>

    <!-- 右键菜单：深度分析 / 复制当前值 -->
    <div v-if="anMenu" class="an-menu" :style="{ left: anMenu.x + 'px', top: anMenu.y + 'px' }">
      <button type="button" @click="openAnalyze(anMenu.node, anMenu.kind)"><svg class="ic"><use href="#i-search"/></svg>深度分析</button>
      <button type="button" @click="copyText(anMenu.val); anMenu = null"><svg class="ic"><use href="#i-tag"/></svg>复制当前值（{{ anMenu.val }}）</button>
    </div>

    <!-- 深度分析卡（三段式玻璃卡；关闭在头部右上，随开随关） -->
    <div v-if="anOpen" class="ob-mask" @click.self="anOpen = false">
      <div class="ob-modal glass">
        <div class="mh">
          <svg><use href="#i-search"/></svg>
          <span class="nm">深度分析 · {{ anNode }}</span>
          <span class="pill role">{{ KINDS[anKind].title }}</span>
          <span class="meta">趋势为本次会话采样（节点页采集频率 {{ resInterval > 0 ? resInterval / 1000 + 's' : '手动' }}）</span>
          <button type="button" class="an-x" title="关闭" @click="anOpen = false">✕</button>
        </div>
        <div class="mb">
          <!-- 1 水位与趋势 -->
          <div class="an-h">① 水位与趋势</div>
          <MetricLine :values="anSeries()" :ts="anTs()" :fmt="KINDS[anKind].fmt" color="var(--accent)" height="150" />
          <div class="an-note">{{ KINDS[anKind].note }}</div>

          <!-- 2 分解归因：索引列表 = 搜索 + 分页（SlidePagination 岛，分页条紧跟各表尾） -->
          <div class="an-h an-h2">
            <span>② 分解归因</span>
            <input v-model="anKw" type="text" class="an-srch" placeholder="按索引名筛选…" spellcheck="false">
          </div>
          <div v-if="anError" class="tls-warn" style="margin:0 0 8px">{{ anError }}</div>
          <div v-if="anBusy" class="nd-empty"><span class="spin"></span>正在拉取归因数据…</div>
          <template v-else-if="anKind === 'cpu'">
            <div class="nd-empty" style="padding:12px 0">
              CPU 的热点归因依赖 JVM 栈级采样——
              <button type="button" class="btn xs primary" style="margin:0 8px" @click="goHotThreads">展开热点线程并抓取</button>
              在栈级明细里看每条线程正在干什么、涉及哪个索引。
            </div>
          </template>
          <template v-else-if="anData">
            <!-- Heap：查询缓存/fielddata（行内清缓存） -->
            <template v-if="anKind === 'heap'">
              <table class="ob-table" style="font-size:12px">
                <thead><tr><th>Index（索引）</th><th class="num">Seg Mem（段内存）</th><th class="num">Query Cache</th><th class="num">Fielddata</th><th style="width:90px"></th></tr></thead>
                <tbody>
                  <tr v-for="r in anPaged" :key="r.index">
                    <td class="idxname">{{ r.index }}</td>
                    <td class="num tnum">{{ fmtBytes(r.segMem) }}</td>
                    <td class="num tnum">{{ fmtBytes(r.queryCache) }}</td>
                    <td class="num tnum">{{ fmtBytes(r.fielddata) }}</td>
                    <td style="text-align:right"><button type="button" class="btn xs" :disabled="anClearBusy === r.index" @click="anConfirmIdx = r.index">清缓存</button></td>
                  </tr>
                </tbody>
              </table>
              <div v-if="anPageCount > 1" class="an-pg">
                <span class="an-pg-n tnum">{{ anFiltered.length }} 条</span>
                <span class="grow"></span>
                <EasyIsland :component="EuSlidePag" :island-props="{ pageCount: anPageCount, page: anPage, siblingCount: 1, showControls: true, onChange: goAnPage }" />
              </div>
            </template>
            <!-- 堆外：写入缓冲（分页条紧跟表尾）+ 断路器 + buffer_pools -->
            <template v-if="anKind === 'nonheap'">
              <table class="ob-table" style="font-size:12px">
                <thead><tr><th>Index（索引 · 写入缓冲占用）</th><th class="num">Indexing Pressure（当前）</th><th class="num">Docs</th></tr></thead>
                <tbody>
                  <tr v-for="r in anPaged" :key="r.index">
                    <td class="idxname">{{ r.index }}</td>
                    <td class="num tnum">{{ fmtBytes(r.pressureCurrent) }}</td>
                    <td class="num tnum">{{ r.docs == null ? '—' : r.docs.toLocaleString('zh-CN') }}</td>
                  </tr>
                </tbody>
              </table>
              <div v-if="anPageCount > 1" class="an-pg">
                <span class="an-pg-n tnum">{{ anFiltered.length }} 条</span>
                <span class="grow"></span>
                <EasyIsland :component="EuSlidePag" :island-props="{ pageCount: anPageCount, page: anPage, siblingCount: 1, showControls: true, onChange: goAnPage }" />
              </div>
              <div class="fd-bh" style="margin-top:10px"><span class="sn">B</span>Circuit Breakers（断路器 · estimated / limit）</div>
              <div style="display:flex; gap:14px; flex-wrap:wrap; font-size:12px; color:var(--fg2); margin-bottom:8px">
                <span class="chip">parent：<b class="tnum">{{ fmtBytes(anData.breakers.parent && anData.breakers.parent.estimated) }}</b> / {{ fmtBytes(anData.breakers.parent && anData.breakers.parent.limit) }}</span>
                <span class="chip">request：<b class="tnum">{{ fmtBytes(anData.breakers.request && anData.breakers.request.estimated) }}</b> / {{ fmtBytes(anData.breakers.request && anData.breakers.request.limit) }}</span>
                <span class="chip">fielddata：<b class="tnum">{{ fmtBytes(anData.breakers.fielddata && anData.breakers.fielddata.estimated) }}</b> / {{ fmtBytes(anData.breakers.fielddata && anData.breakers.fielddata.limit) }}</span>
              </div>
              <div class="fd-bh"><span class="sn">D</span>Buffer Pools（堆外构成）</div>
              <div style="display:flex; gap:14px; flex-wrap:wrap; font-size:12px; color:var(--fg2)">
                <span class="chip">direct：used <b class="tnum">{{ fmtBytes(anData.bufferPools.direct && anData.bufferPools.direct.used) }}</b> / capacity {{ fmtBytes(anData.bufferPools.direct && anData.bufferPools.direct.capacity) }}</span>
                <span class="chip">mapped：used <b class="tnum">{{ fmtBytes(anData.bufferPools.mapped && anData.bufferPools.mapped.used) }}</b> / capacity {{ fmtBytes(anData.bufferPools.mapped && anData.bufferPools.mapped.capacity) }}</span>
                <span v-if="anData.bufferPools.mappedNvm" class="chip">mapped-nvm：used <b class="tnum">{{ fmtBytes(anData.bufferPools.mappedNvm && anData.bufferPools.mappedNvm.used) }}</b> / capacity {{ fmtBytes(anData.bufferPools.mappedNvm && anData.bufferPools.mappedNvm.capacity) }}</span>
              </div>
            </template>
            <!-- Disk：存储占用（分页条紧跟表尾） -->
            <template v-if="anKind === 'disk'">
              <table class="ob-table" style="font-size:12px">
                <thead><tr><th>Index（索引）</th><th class="num">Store（存储）</th><th class="num">Docs</th><th style="width:70px"></th></tr></thead>
                <tbody>
                  <tr v-for="r in anPaged" :key="r.index">
                    <td class="idxname">{{ r.index }}</td>
                    <td class="num tnum">{{ fmtBytes(r.store) }}</td>
                    <td class="num tnum">{{ r.docs == null ? '—' : r.docs.toLocaleString('zh-CN') }}</td>
                    <td style="text-align:right"><button type="button" class="btn xs" @click="copyText(r.index)">复制索引名</button></td>
                  </tr>
                </tbody>
              </table>
              <div v-if="anPageCount > 1" class="an-pg">
                <span class="an-pg-n tnum">{{ anFiltered.length }} 条</span>
                <span class="grow"></span>
                <EasyIsland :component="EuSlidePag" :island-props="{ pageCount: anPageCount, page: anPage, siblingCount: 1, showControls: true, onChange: goAnPage }" />
              </div>
            </template>
            <div v-if="!anFiltered.length" class="nd-empty">{{ anKw ? '无匹配索引' : '该节点上没有分配任何索引分片' }}</div>
          </template>
        </div>
      </div>
    </div>

    <!-- 清缓存二次确认 -->
    <Modal v-if="anConfirmIdx" title="清理索引缓存" icon="i-alert" confirm-text="清理" :busy="anClearBusy === anConfirmIdx" @confirm="clearCache" @close="anConfirmIdx = ''">
      <template #body>
        <div>将清理索引 <b class="mono">{{ anConfirmIdx }}</b> 的 query cache、fielddata 与 request cache。</div>
        <div class="warn-line">缓存清理后首个查询会变慢（缓存重建），不影响数据。</div>
      </template>
    </Modal>

    <!-- M4 分析此刻钻取弹层（节点 Rejected 时间线面板点击发起，带节点上下文） -->
    <AnalyzeDrill :open="drillOpen" :payload="drillPayload" @close="drillOpen = false" />
  </div>
</template>

<style scoped>
/* 顶部刷新工具条与节点卡片的间隔（对齐索引页 idx-head 的 12px） */
.view-head{margin-bottom:12px}

/* 热点线程卡跨双列全宽（明细行容纳更多上下文） */
.nd-wide{grid-column:1/-1}

/* 深度分析弹层头部关闭钮（随开随关，不再沉底） */
.an-x{margin-left:auto; flex:none; width:26px; height:26px; border:1px solid var(--border); border-radius:7px;
  background:none; color:var(--fg3); font-size:12px; line-height:1; cursor:pointer; transition:color .15s, border-color .15s}
.an-x:hover{color:var(--fg); border-color:var(--accent)}

/* 分解归因：标题行内嵌搜索框 + 表尾分页条 */
.an-h2{display:flex; align-items:center; gap:10px}
.an-srch{flex:1; max-width:230px; margin-left:auto; background:var(--panel); border:1px solid var(--border); border-radius:7px;
  padding:5px 10px; font-size:12px; color:var(--fg); outline:none; transition:border-color .15s}
.an-srch:focus{border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-soft)}
.an-srch::placeholder{color:var(--fg3)}
.an-pg{display:flex; align-items:center; gap:10px; margin-top:9px; font-size:11.5px; color:var(--fg3)}
.an-pg .grow{flex:1}

/* Deep Metrics：3×2 指标 tile，数值大字先行、键名退后 */
.dm-grid{display:grid; grid-template-columns:repeat(3, 1fr); margin-bottom:12px}
.dm-tile{display:flex; flex-direction:column; gap:3px; padding:11px 16px 12px; border-left:1px solid var(--border)}
.dm-tile:nth-child(3n+1){border-left:none; padding-left:2px}
.dm-tile:nth-child(n+4){border-top:1px solid var(--border)}
.dm-tile .v{font-size:17px; font-weight:650; color:var(--fg); line-height:1.15}
.dm-tile .k{font-size:11px; color:var(--fg3)}

/* 指标卡：hover 分析按钮 + 右键锚点 */
.an-cell{position:relative}
.an-btn{position:absolute; top:6px; right:6px; z-index:3; width:24px; height:24px; border:1px solid var(--border);
  border-radius:7px; background:var(--chrome); color:var(--fg3); display:inline-flex; align-items:center; justify-content:center;
  opacity:0; pointer-events:none; transition:opacity .15s, color .15s, border-color .15s}
.an-btn .ic{width:12px; height:12px}
.an-cell:hover .an-btn{opacity:1; pointer-events:auto}
.an-btn:hover{color:var(--accent); border-color:var(--accent)}

/* 右键菜单 */
.an-menu{position:fixed; z-index:130; min-width:190px; background-image:linear-gradient(var(--chrome), var(--chrome)); background-color:var(--bg);
  border:1px solid var(--border); border-radius:9px; box-shadow:0 14px 40px rgba(0,0,0,.45); padding:5px}
.an-menu button{display:flex; align-items:center; gap:8px; width:100%; border:none; background:none; text-align:left;
  padding:8px 11px; border-radius:6px; font-size:12.5px; color:var(--fg2); cursor:pointer}
.an-menu button:hover{background:var(--hoverbg); color:var(--fg)}
.an-menu button .ic{width:13px; height:13px; color:var(--fg3)}

/* 热点线程明细行 */
.htd-row{display:flex; align-items:center; gap:9px; padding:6px 8px; border-radius:8px; font-size:12px; border-bottom:1px solid var(--border); flex-wrap:wrap}
.htd-row:last-of-type{border-bottom:none}
.htd-row.lead{background:var(--accent-soft)}
.htd-pct{width:46px; flex:none; font-weight:700; color:var(--fg)}
.htd-tag{flex:none; font-size:11px; font-weight:600; color:var(--accent); background:var(--accent-soft); border-radius:5px; padding:2px 8px}
.htd-tag.idle{color:var(--fg3); background:rgba(127,127,140,.12)}
.htd-idx{flex:none; max-width:180px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--data); font-size:11px}
.htd-meta{margin-left:auto; flex:none; font-size:11px; color:var(--fg3); white-space:nowrap}
.htd-row .ht-stack{margin-left:6px; flex:none; overflow:hidden}
.htd-row .ht-stack[open]{flex-basis:100%; margin-left:0}
.an-h{font-size:12px; font-weight:650; color:var(--fg2); margin:4px 0 8px}
.an-note{font-size:11.5px; color:var(--fg3); margin-top:6px; line-height:1.6}
</style>
