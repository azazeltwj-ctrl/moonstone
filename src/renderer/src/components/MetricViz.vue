<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import * as echarts from 'echarts'
import 'echarts-liquidfill'
import { themeTick } from '../theme-watch.js'

/**
 * ECharts 指标卡：type = gauge（仪表）| ring（环形）| liquid（水球）。
 * 完整 tooltip/动画/交互；主题色由 color prop 传入（阈值变色由调用方计算）。
 */
const props = defineProps({
  type: { type: String, default: 'ring' },       // gauge | ring | liquid
  pct: { type: Number, default: null },          // 0-100
  color: { type: String, default: 'var(--accent)' },
  value: { type: String, default: '—' },         // 中心显示（覆盖默认百分比）
  label: { type: String, default: '' },
  sub: { type: String, default: '' },
  height: { type: Number, default: 150 }
})
const el = ref(null)
let chart = null
let ro = null

const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim()
/* NaN 会穿透 != null 且炸 ECharts 的 DataDiffer（gauge angleExtent undefined）——按无数据处理 */
const hasVal = computed(() => props.pct != null && Number.isFinite(props.pct))
/* ECharts 是 canvas，无法解析 var(--x)——必须在渲染前换算成实际色值；
   themeTick 仅用于在主题切换时令 computed 失效重算 */
const resolveColor = (c) => {
  if (typeof c !== 'string') return c
  const m = c.match(/^var\((--[a-z0-9-]+)\)$/)
  return m ? (css(m[1]) || c) : c
}
const trackColor = computed(() => { themeTick.value; return css('--border') || 'rgba(127,127,140,.18)' })
/* 环形轨道用固定中性灰：各主题 --border 深浅差异大，小占比弧下轨道太淡会显得空 */
const RING_TRACK = 'rgba(127,127,140,.3)'
const fgColor = computed(() => { themeTick.value; return css('--fg') || '#eee' })
const fg2Color = computed(() => { themeTick.value; return css('--fg2') || '#bbb' })
const fg3 = computed(() => { themeTick.value; return css('--fg3') || '#888' })

function buildOption() {
  const p = hasVal.value ? Math.max(0, Math.min(100, props.pct)) : 0
  const color = resolveColor(props.color)
  const valText = props.value
  const lbl = props.label

  if (props.type === 'gauge') {
    return {
      animation: true, animationDuration: 500,
      series: [{
        type: 'gauge', startAngle: 200, endAngle: -20, min: 0, max: 100,
        radius: '92%', center: ['50%', '62%'],
        progress: { show: hasVal.value, width: 12, itemStyle: { color } },
        axisLine: { lineStyle: { width: 12, color: [[1, trackColor.value]] } },
        pointer: { show: false }, axisTick: { show: false }, splitLine: { show: false },
        axisLabel: { show: false }, detail: { show: false },
        data: [{ value: hasVal.value ? p : 0 }]
      }],
      graphic: [
        { type: 'text', left: 'center', top: '44%', style: { text: valText, fill: fgColor.value, fontSize: 20, fontWeight: 700, fontFamily: 'monospace' } },
        { type: 'text', left: 'center', top: '66%', style: { text: lbl, fill: fg3.value, fontSize: 11 } }
      ]
    }
  }
  if (props.type === 'ring') {
    return {
      animation: true, animationDuration: 500,
      series: [{
        type: 'pie', radius: ['64%', '80%'], center: ['50%', '46%'],
        startAngle: 90, avoidLabelOverlap: false,
        label: { show: false }, labelLine: { show: false },
        data: hasVal.value
          ? [{ value: p, itemStyle: { color } }, { value: 100 - p, itemStyle: { color: RING_TRACK } }]
          : [{ value: 100, itemStyle: { color: RING_TRACK } }],
        emphasis: { disabled: true },
        silent: true
      }],
      graphic: [
        { type: 'text', left: 'center', top: '38%', style: { text: valText, fill: fgColor.value, fontSize: 18, fontWeight: 700, fontFamily: 'monospace' } },
        { type: 'text', left: 'center', top: '54%', style: { text: lbl, fill: fg3.value, fontSize: 11 } }
      ]
    }
  }
  // liquid 水球
  return {
    animation: true, animationDuration: 500,
    series: [{
      type: 'liquidFill', radius: '82%', center: ['50%', '46%'],
      data: hasVal.value ? [p / 100, p / 100] : [0.001],
      color: [color, color],
      backgroundStyle: { color: 'transparent', borderColor: color, borderWidth: 2 },
      outline: { show: false },
      amplitude: 6, waveLength: '80%',
      label: { show: false },
      silent: true
    }],
    graphic: [
      // 阴影代替描边：黑描边在彩色波浪上会形成"标签块"，阴影在任何底色上都柔和可读
      { type: 'text', left: 'center', top: '36%', z: 999,
        style: { text: valText, fill: fgColor.value, textShadowColor: 'rgba(0,0,0,.55)', textShadowBlur: 5, textShadowOffsetY: 1, fontSize: 18, fontWeight: 700, fontFamily: 'monospace' } },
      { type: 'text', left: 'center', top: '58%', z: 999,
        style: { text: lbl, fill: fg2Color.value, textShadowColor: 'rgba(0,0,0,.5)', textShadowBlur: 4, fontSize: 11 } }
    ]
  }
}

let option = null
function render() {
  if (!el.value) return
  if (!chart) chart = echarts.init(el.value, null, { renderer: 'canvas' })
  option = buildOption()
  /* 不用 setOption(opt, true)：notMerge 的原位 diff 在 gauge 重建场景会踩
     未初始化的 _progressEls（ECharts 内部 DataDiffer 抛错且污染 Vue 渲染树）。
     clear() 重置全部内部状态，diff 从零走 add 路径 */
  chart.clear()
  chart.setOption(option)
}
function onResize() { chart && chart.resize() }

onMounted(() => {
  render()
  ro = new ResizeObserver(onResize)
  ro.observe(el.value)
})
onBeforeUnmount(() => {
  if (ro) ro.disconnect()
  if (chart) { chart.dispose(); chart = null }
})
watch(() => [props.pct, props.value, props.color, props.label, themeTick.value], render)
</script>

<template>
  <div class="mv2">
    <div ref="el" :style="{ height: height + 'px', width: '100%' }"></div>
    <div v-if="sub" class="mv-sub tnum">{{ sub }}</div>
  </div>
</template>
