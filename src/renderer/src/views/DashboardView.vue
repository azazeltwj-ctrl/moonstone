<script setup>
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import AnalyzeDrill from '../components/AnalyzeDrill.vue'
import DashCard from '../components/DashCard.vue'
import EasyIsland from '../components/EasyIsland.vue'
import { SplitButton as EuSplit, BarChart as EuBar } from '../../../easyui/index.js'
import { useDashboardStore } from '../stores/dashboard.js'
import { useUiStore } from '../stores/ui.js'
import { themeTick } from '../theme-watch.js'

const ds = useDashboardStore()
const ui = useUiStore()
const refreshMs = ref(Number(localStorage.getItem('ob-dash-refresh')) || 15000)
const refreshTick = ref(0)   // D6：刷新心跳 → DashCard watch 重拉各卡序列
let timer = null

/* ── 自动刷新：SplitButton 岛（与其他页面一致），关=0 仅手动；主钮=立即刷新 ── */
const DASH_FREQS = [{ id: '0', label: '关' }, { id: '5000', label: '5s' }, { id: '15000', label: '15s' }, { id: '30000', label: '30s' }, { id: '60000', label: '60s' }]
const refreshLabel = computed(() => (refreshMs.value > 0 ? `刷新 · ${refreshMs.value / 1000}s` : '刷新'))
function restartTimer() {
  if (timer) clearInterval(timer)
  if (!refreshMs.value) return   // 关=仅手动刷新，不建定时器
  timer = setInterval(() => { ds.load(); refreshTick.value++ }, refreshMs.value)
}
function onResPick(id) {
  const ms = Number(id)
  refreshMs.value = ms
  try { localStorage.setItem('ob-dash-refresh', String(ms)) } catch { /* 无痕环境忽略 */ }
  restartTimer()
}
function doRefresh() { ds.load(); refreshTick.value++ }

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888'
}
/* 主题切换时令序列配色 computed 失效重算（cssVar 取的是非响应式的计算值） */
const themeVersion = computed(() => themeTick.value)
const palette = computed(() => { themeVersion.value; return [cssVar('--data'), cssVar('--accent'), cssVar('--violet'), cssVar('--green'), cssVar('--yellow'), cssVar('--red')] })
const grayC = computed(() => { themeVersion.value; return cssVar('--fg3') })

/* M1：指标注册表（obsidian:metrics:registry）——面板阈值/状态点的唯一来源，禁止本地写死第二份 */
const registry = ref({})
function thOf(key) {
  const m = registry.value[key]
  return m && m.alert ? m.alert.threshold : null
}

/* D6 八卡序列组装：metricsHistory 返回 [{scope, scopeId, metric, ts, values}] → 岛 series */
const clu = (k) => ds.cluster[k] || {}
const seqC = (i) => palette.value[i % palette.value.length]

function multiMap(defs) {
  return (main) => {
    const out = []
    defs.forEach((d, i) => {
      const m = (main || []).find((x) => x.metric === d.metric)
      if (m && m.ts && m.ts.length) out.push({ label: d.label, ts: m.ts, values: m.values, color: seqC(i), cmp: false })
    })
    return out
  }
}
function nodeMap(metric) {
  return (main) => {
    const out = []
    for (const nm of ds.nodeNames) {
      const m = (main || []).find((x) => x.scope === 'node' && x.scopeId === nm && x.metric === metric)
      if (m && m.ts && m.ts.length) out.push({ label: nm, ts: m.ts, values: m.values, color: seqC(out.length), cmp: false })
    }
    return out
  }
}

const qpsDefs = [{ key: 'qps_search', scope: 'cluster', scopeId: '', metric: 'qps_search' }, { key: 'qps_index', scope: 'cluster', scopeId: '', metric: 'qps_index' }]
const latDefs = [{ key: 'latency_query_ms', scope: 'cluster', scopeId: '', metric: 'latency_query_ms' }, { key: 'latency_index_ms', scope: 'cluster', scopeId: '', metric: 'latency_index_ms' }]
const rejDefs = ['threadpool_rejected_write', 'threadpool_rejected_search', 'threadpool_rejected_merge'].map((m) => ({ key: m, scope: 'cluster', scopeId: '', metric: m }))
const sqDefs = [{ key: 'shards_unassigned', scope: 'cluster', scopeId: '', metric: 'shards_unassigned' }, { key: 'threadpool_queue_write', scope: 'cluster', scopeId: '', metric: 'threadpool_queue_write' }]
const breakerDefs = [{ key: 'breaker_max_pct', scope: 'cluster', scopeId: '', metric: 'breaker_max_pct' }]
const timesDefs = ['merge_time_s', 'refresh_time_s', 'flush_time_s'].map((m) => ({ key: m, scope: 'cluster', scopeId: '', metric: m }))

const qpsMap = multiMap([{ metric: 'qps_search', label: 'search' }, { metric: 'qps_index', label: 'index' }])
const latMap = multiMap([{ metric: 'latency_query_ms', label: 'Query（查询）' }, { metric: 'latency_index_ms', label: 'Index（写入）' }])
const rejMap = multiMap([{ metric: 'threadpool_rejected_write', label: 'write' }, { metric: 'threadpool_rejected_search', label: 'search' }, { metric: 'threadpool_rejected_merge', label: 'merge' }])
const sqMap = multiMap([{ metric: 'shards_unassigned', label: '未分配分片' }, { metric: 'threadpool_queue_write', label: 'write 队列' }])
const breakerMap = multiMap([{ metric: 'breaker_max_pct', label: 'breaker max' }])
const timesMap = multiMap([{ metric: 'merge_time_s', label: 'merge' }, { metric: 'refresh_time_s', label: 'refresh' }, { metric: 'flush_time_s', label: 'flush' }])

const cpuDefs = computed(() => ds.nodeNames.map((nm) => ({ key: `node:${nm}:cpu`, scope: 'node', scopeId: nm, metric: 'cpu_percent' })))
const heapDefs = computed(() => ds.nodeNames.map((nm) => ({ key: `node:${nm}:heap`, scope: 'node', scopeId: nm, metric: 'heap_percent' })))
const cpuMap = nodeMap('cpu_percent')
const heapMap = nodeMap('heap_percent')

/* Top 5 Indexing：easyui BarChart 岛（类目=索引名，单系列写入速率） */
const topBars = computed(() => ds.topIdx.map((s) => ({
  label: s.idx,
  rate: s.values && s.values.length ? Math.round((s.values[s.values.length - 1] || 0) * 1000) / 1000 : 0
})))
const topSeries = [{ key: 'rate', label: 'index rate', color: 'var(--accent)' }]

/* M4 分析此刻：DashCard 卡头图标回抛 { metric, ts }（ts=该卡主序列最后一个非空点） */
const drillOpen = ref(false)
const drillPayload = ref(null)
function openDrill(p) {
  drillPayload.value = { node: null, metric: p.metric, ts: p.ts || Date.now() }
  drillOpen.value = true
}

onMounted(() => {
  ds.load()
  restartTimer()
  window.obsidian.metricsRegistry().then((r) => {
    if (r.ok) { const map = {}; for (const m of r.metrics) map[m.key] = m; registry.value = map }
  }).catch(() => {})
})
onBeforeUnmount(() => { if (timer) clearInterval(timer) })
</script>

<template>
  <div class="view-col">
    <div class="view-head">
      <div class="ob-toolbar" style="margin-bottom:0">
        <span class="grow"></span>
        <EasyIsland :component="EuSplit" :island-props="{ label: refreshLabel, icon: '#i-rotate', activeId: String(refreshMs), options: DASH_FREQS, onMainClick: doRefresh, onOptionSelect: onResPick }" />
      </div>
    </div>

    <div class="view-scroll">
      <div v-if="ds.error" class="error-line"><svg class="ic" style="flex:none"><use href="#i-alert"/></svg><span>{{ ds.error }}</span></div>

      <!-- 服务行 · RED（Rate/Errors/Duration/Saturation）—— D6 DashCard：每卡独立周期切换器 + Interactive Area Chart 岛 -->
      <div class="sec-label"><span class="ln"></span>服务视角 · RED<span class="why">Rate / Errors / Duration / Saturation</span></div>
      <div class="dash-grid">
        <DashCard uid="qps" title="Cluster QPS（集群 QPS）" icon="#i-activity" hint="Search / Indexing Rate（速率）"
          :defs="qpsDefs" :map-series="qpsMap" unit=" ops/s" :show-live="true" :fmt-live="(v) => String(Math.round(v * 10) / 10)"
          :refresh-tick="refreshTick" />
        <DashCard uid="latency" title="Latency（操作延迟）" icon="#i-clock" hint="Query / Index · 窗口均值口径"
          :defs="latDefs" :map-series="latMap" unit=" ms"
          :refresh-tick="refreshTick" />
        <DashCard uid="rejected" title="Thread Pool Rejected（线程池拒绝）" icon="#i-zap" hint="集群级 · write / search / merge"
          :defs="rejDefs" :map-series="rejMap" unit=" 次/周期" :threshold-num="thOf('threadpool_rejected_write') ?? 0" drill-metric="threadpool_rejected_write"
          :refresh-tick="refreshTick" @drill="openDrill" />
        <DashCard uid="shardsq" title="Shards &amp; Queue（未分配分片与队列）" icon="#i-layers" hint="Saturation 面 · 新增"
          :defs="sqDefs" :map-series="sqMap" unit=" 个" :threshold-num="0"
          :refresh-tick="refreshTick" />
      </div>

      <!-- 资源行 · USE（Utilization/Saturation/Errors） -->
      <div class="sec-label" style="margin-top:18px"><span class="ln"></span>资源视角 · USE<span class="why">Utilization / Saturation / Errors</span></div>
      <div class="dash-grid">
        <DashCard uid="cpu" title="Node CPU（节点 CPU）" icon="#i-cpu" hint="每节点使用率"
          :defs="cpuDefs" :map-series="cpuMap" unit="%" :y-max="100" :threshold-num="thOf('cpu_percent')" drill-metric="cpu_percent"
          :refresh-tick="refreshTick" @drill="openDrill" />
        <DashCard uid="heap" title="Heap（堆内存）" icon="#i-db" hint="Usage Per Node（每节点使用率）"
          :defs="heapDefs" :map-series="heapMap" unit="%" :y-max="100" :threshold-num="thOf('heap_percent')"
          :refresh-tick="refreshTick" />
        <DashCard uid="breaker" title="Circuit Breaker（断路器占比）" icon="#i-shield" hint="各节点最大值 · 新增"
          :defs="breakerDefs" :map-series="breakerMap" unit="%" :y-max="100" :threshold-num="thOf('breaker_max_pct')"
          :refresh-tick="refreshTick" />
        <DashCard uid="times" title="Merge / Refresh / Flush Time（耗时）" icon="#i-flame" hint="Rate · 归因印证"
          :defs="timesDefs" :map-series="timesMap" unit=" s"
          :refresh-tick="refreshTick" />
        <div class="panel-card span-2">
          <div class="panel-head"><svg><use href="#i-trend"/></svg>Top 5 Indexing（索引写入 Top 5）<span class="hint">Avg index_rate in span</span></div>
          <div style="padding:8px 10px 10px">
            <EasyIsland v-if="topBars.length" :component="EuBar" :island-props="{ data: topBars, series: topSeries, height: 220, formatValue: (v) => v + ' /s', ariaLabel: '索引写入速率 Top 5 柱状图' }" />
            <div v-else style="padding:18px; color:var(--fg3); font-size:12.5px">暂无写入速率样本（需要索引有持续写入）</div>
          </div>
        </div>
      </div>

      <!-- M4 分析此刻钻取弹层（Rejected/CPU 卡头图标发起） -->
      <AnalyzeDrill :open="drillOpen" :payload="drillPayload" @close="drillOpen = false" />
    </div>
  </div>
</template>
