<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import EasyIsland from './EasyIsland.vue'
import { AreaChartCard } from '../../../easyui/index.js'
import { SPANS } from '../stores/dashboard.js'

/**
 * 仪表盘图表卡：
 * - 每卡独立周期切换器（1h/6h/24h/7d，localStorage 持久化；全局 span 变化时跟随重置）
 * - 按卡拉取 metricsHistory（不再依赖全页统一 SPANS）；cmpOn 时同卡拉取对比窗（M3）
 * - 阈值红线/状态点语义吃指标注册表（M1/M2 保留）；M4 钻取：卡头右上角图标按钮（hover 显现）
 * - 图表体=AreaChartCard React 岛（手写 SVG+morph+scrub）
 */
const props = defineProps({
  uid: { type: String, required: true },          // 持久化 key
  title: { type: String, default: '' },
  icon: { type: String, default: '#i-activity' },
  hint: { type: String, default: '' },
  defs: { type: Array, required: true },          // 该卡 metricsHistory defs
  mapSeries: { type: Function, required: true },  // (main, cmp) => AreaChartCard series
  unit: { type: String, default: '' },
  yMax: { type: Number, default: null },
  thresholdNum: { type: Number, default: null },  // 阈值（数值直传：template 绑定 thOf(key)，registry 到达自动重算——函数 prop 无响应式追踪）
  drillMetric: { type: String, default: '' },     // M4 钻取（空=不可点）
  showLive: { type: Boolean, default: false },    // 卡头大数（Live Line 当前值读数）
  fmtLive: { type: Function, default: null },
  cmpOn: { type: Boolean, default: false },
  defaultSpan: { type: String, default: '1h' },
  refreshTick: { type: Number, default: 0 }
})
const emit = defineEmits(['drill'])

const span = ref((() => { try { return localStorage.getItem('ob-dash-card-' + props.uid) || props.defaultSpan || '1h' } catch { return '1h' } })())
watch(span, (v) => { try { localStorage.setItem('ob-dash-card-' + props.uid, v) } catch {} })
/* 全局快捷：defaultSpan 变化（头部 TimeRangeSelector）→ 重置本卡跟随 */
watch(() => props.defaultSpan, (v) => { span.value = v })

const series = ref([])
const loading = ref(true)

async function loadCard() {
  const spanMs = (SPANS.find((s) => s.id === span.value) || SPANS[0]).ms
  try {
    const r = await window.obsidian.metricsHistory({ defs: props.defs, spanMs })
    let cmpSeries = []
    if (props.cmpOn) {
      const fromTs = Date.now() - 2 * spanMs
      const toTs = Date.now() - spanMs
      const rc = await window.obsidian.metricsHistory({ defs: props.defs, spanMs, fromTs, toTs })
      if (rc.ok) cmpSeries = rc.series || []
    }
    if (r.ok) series.value = props.mapSeries(r.series || [], cmpSeries)
  } finally { loading.value = false }
}
watch([() => props.defs, () => props.cmpOn, () => props.refreshTick, span], () => loadCard(), { deep: true })
onMounted(loadCard)

/* 主序列最新值（状态点 + Live 大数 + 钻取 ts） */
const mainRows = computed(() => series.value.filter((s) => !s.cmp))
function lastOf(s) {
  if (!s || !s.values) return null
  for (let i = s.values.length - 1; i >= 0; i--) if (s.values[i] != null) return s.values[i]
  return null
}
const lastMain = computed(() => {
  for (const s of mainRows.value) { const v = lastOf(s); if (v != null) return v }
  return null
})
const lastTs = computed(() => {
  for (const s of mainRows.value) {
    if (s.ts && s.ts.length) {
      for (let i = s.values.length - 1; i >= 0; i--) if (s.values[i] != null) return s.ts[i]
    }
  }
  return null
})

/* 状态点：最新值超阈红 / 达八成黄 / 有数据绿 / 无数据灰（M2 口径）；阈值=数值 prop（响应式） */
const dotCls = computed(() => {
  const vals = mainRows.value.map(lastOf).filter((v) => v != null)
  if (!vals.length) return ''
  const th = props.thresholdNum
  if (th == null) return 'g'
  const mx = Math.max(...vals)
  if (mx > th) return 'r'
  if (th > 0 && mx >= th * 0.8) return 'y'
  return 'g'
})

/* M3 delta：主窗均值 vs 对比窗均值 */
const deltaTxt = computed(() => {
  if (!props.cmpOn) return null
  const avg = (rows) => {
    const vs = rows.flatMap((s) => s.values || []).filter((v) => v != null)
    return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null
  }
  const a = avg(mainRows.value)
  const b = avg(series.value.filter((s) => s.cmp))
  if (a == null || b == null || Math.abs(b) < 1e-9) return null
  const pct = Math.round(((a - b) / Math.abs(b)) * 100)
  if (!Number.isFinite(pct) || pct === 0) return null
  return `${pct > 0 ? '+' : ''}${pct}% vs 前期`
})

const threshold = computed(() => props.thresholdNum)
const thresholdLabel = computed(() => (threshold.value != null ? `阈值 ${threshold.value}${props.unit}` : ''))

const islandProps = computed(() => ({
  series: series.value,
  threshold: threshold.value,
  thresholdLabel: thresholdLabel.value,
  yMax: props.yMax,
  unit: props.unit,
  span: span.value,
  spans: SPANS,
  onSpan: (id) => { span.value = id },
  height: 200
}))

const liveTxt = computed(() => (lastMain.value == null ? '—' : (props.fmtLive ? props.fmtLive(lastMain.value) : (Math.round(lastMain.value * 100) / 100))))
</script>

<template>
  <div class="panel-card">
    <div class="panel-head">
      <svg><use :href="icon"/></svg>{{ title }}
      <span v-if="dotCls" class="st-dot" :class="dotCls"></span>
      <span v-if="showLive && lastMain != null" class="dash-live tnum">{{ liveTxt }}<span class="dash-live-u">{{ unit }}</span></span>
      <span v-if="deltaTxt" class="delta">{{ deltaTxt }}</span>
      <span class="hint">{{ hint }}</span>
      <!-- M4 钻取：头部右上角图标（hover 显现，同节点页深度分析交互） -->
      <button v-if="drillMetric" type="button" class="dc-an" title="分析此刻" @click="emit('drill', { metric: drillMetric, ts: lastTs })">
        <svg class="ic"><use href="#i-search"/></svg>
      </button>
    </div>
    <div style="padding:8px 10px 10px">
      <EasyIsland :component="AreaChartCard" :island-props="islandProps" />
    </div>
  </div>
</template>

<style scoped>
.dash-live{font-size:17px; font-weight:750; color:var(--fg); margin-left:8px; font-variant-numeric:tabular-nums}
.dash-live-u{font-size:11px; color:var(--fg3); font-weight:400; margin-left:2px}

/* 卡头分析按钮：hover 显现（与节点页 an-btn 同交互），不再整卡可点 */
.dc-an{margin-left:auto; flex:none; width:24px; height:24px; border:1px solid var(--border); border-radius:7px;
  background:var(--chrome); color:var(--fg3); display:inline-flex; align-items:center; justify-content:center;
  opacity:0; pointer-events:none; transition:opacity .15s, color .15s, border-color .15s}
.dc-an .ic{width:12px; height:12px}
.panel-card:hover .dc-an{opacity:1; pointer-events:auto}
.dc-an:hover{color:var(--accent); border-color:var(--accent)}
</style>
