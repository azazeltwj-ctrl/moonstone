<script setup>
import { computed, ref } from 'vue'

/**
 * 迷你趋势图（面积+折线，min-max 归一显示形状）：
 * - values 可含 null（自动跳过）；ts 为对应毫秒时间戳（可选，悬停显示时间）
 * - fmt：值的格式化函数（悬停/当前点）
 * - 悬停显示最近点的值+时间；最后一个点常驻圆点标记（当前值）
 */
const props = defineProps({
  values: { type: Array, default: () => [] },
  ts: { type: Array, default: () => [] },
  color: { type: String, default: 'var(--accent)' },
  height: { type: Number, default: 46 },
  fmt: { type: Function, default: (v) => String(v) }
})
const W = 220
const H = 46

const pairs = computed(() =>
  props.values.map((v, i) => ({ v, t: props.ts[i] || null })).filter((p) => p.v != null))

const points = computed(() => {
  const arr = pairs.value
  if (arr.length < 2) return null
  let min = Math.min(...arr.map((p) => p.v))
  let max = Math.max(...arr.map((p) => p.v))
  if (min === max) { min -= 1; max += 1 }
  const pad = 5
  const usable = H - pad * 2
  return arr.map((p, i) => {
    const x = (i / (arr.length - 1)) * W
    const y = pad + (1 - (p.v - min) / (max - min)) * usable
    return { x: +x.toFixed(1), y: +y.toFixed(1) }
  })
})
const areaPath = computed(() => {
  const pts = points.value
  return pts ? `M${pts.map((p) => `${p.x},${p.y}`).join(' ')} L${W},${H} L0,${H} Z` : null
})
const lastMark = computed(() => (points.value ? points.value[points.value.length - 1] : null))

/* 悬停：找最近点 */
const hoverIdx = ref(null)
const svgEl = ref(null)
function onMove(e) {
  if (!pairs.value.length || !svgEl.value) return
  const r = svgEl.value.getBoundingClientRect()
  const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
  hoverIdx.value = Math.round(ratio * (pairs.value.length - 1))
}
function onLeave() { hoverIdx.value = null }
const hoverPoint = computed(() => (hoverIdx.value != null && points.value ? points.value[hoverIdx.value] : null))
const hoverText = computed(() => {
  if (hoverIdx.value == null || !pairs.value[hoverIdx.value]) return ''
  const p = pairs.value[hoverIdx.value]
  const t = p.t ? new Date(p.t).toLocaleTimeString('zh-CN', { hour12: false }) : ''
  return props.fmt(p.v) + (t ? ' · ' + t : '')
})
const tipStyle = computed(() => {
  if (!hoverPoint.value) return {}
  const leftPct = Math.max(8, Math.min(92, (hoverPoint.value.x / W) * 100))
  return { left: leftPct + '%', top: '-4px' }
})
</script>

<template>
  <div
    class="sp-wrap" style="position:relative"
    @mousemove="onMove" @mouseleave="onLeave"
  >
    <svg ref="svgEl" :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" :style="{ height: H + 'px' }" style="width:100%; display:block; cursor:crosshair" aria-hidden="true">
      <path v-if="areaPath" :d="areaPath" :fill="color" opacity=".12"/>
      <polyline v-if="points" :points="points.map((p) => `${p.x},${p.y}`).join(' ')" fill="none" :stroke="color" stroke-width="1.6"/>
      <circle v-if="lastMark" :cx="lastMark.x" :cy="lastMark.y" r="2.6" :fill="color"/>
      <circle v-if="hoverPoint" :cx="hoverPoint.x" :cy="hoverPoint.y" r="3.4" :fill="color" stroke="var(--bg)" stroke-width="1.4"/>
    </svg>
    <div v-if="!pairs.length" class="sp-empty">等待有效采样…</div>
    <div v-if="hoverText" class="sp-tip" :style="tipStyle">{{ hoverText }}</div>
  </div>
</template>
