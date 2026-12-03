<script setup>
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
import * as echarts from 'echarts'

/** ECharts 薄封装：init / 响应式 setOption / 容器 resize / 主题色由 option 直接携带 */
const props = defineProps({ option: { type: Object, required: true }, height: { type: [Number, String], default: 200 } })
const el = ref(null)
let chart = null
let ro = null

function render() {
  if (!el.value) return
  if (!chart) chart = echarts.init(el.value, null, { renderer: 'canvas' })
  chart.setOption(props.option, true)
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
watch(() => props.option, render, { deep: true })
</script>

<template>
  <!-- height='auto' 时撑满父容器（父级需有确定高度），ResizeObserver 跟随变化 -->
  <div ref="el" :style="height === 'auto' ? { height: '100%', width: '100%' } : { height: height + 'px', width: '100%' }"></div>
</template>
