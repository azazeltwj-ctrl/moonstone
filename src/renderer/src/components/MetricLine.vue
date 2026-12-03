<script setup>
import { computed } from 'vue'
import EChart from './EChart.vue'
import { themeTick } from '../theme-watch.js'

/**
 * 标准 ECharts 迷你折线（带坐标轴 + tooltip）：用于节点卡内的单指标趋势。
 * ts/values 等长配对，null 值自动断线。
 */
const props = defineProps({
  ts: { type: Array, default: () => [] },
  values: { type: Array, default: () => [] },
  fmt: { type: Function, default: (v) => String(v) },
  color: { type: String, default: 'var(--data)' },
  height: { type: [Number, String], default: 150 },
  /* M2 阈值联动：{ value, label } 画红色虚线阈值；超限区段由 visualMap 标红 */
  markline: { type: Object, default: null }
})

const resolve = (c) => {
  themeTick.value
  const m = typeof c === 'string' && c.match(/^var\((--[a-z0-9-]+)\)$/)
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim()
  return m ? (css(m[1]) || c) : c
}

const fmtTime = (t) => {
  const d = new Date(t)
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

const option = computed(() => {
  themeTick.value
  const pairs = props.ts.map((t, i) => ({ t, v: props.values[i] })).filter((p) => p.v != null)
  // 单点时复制一份画平线——冷启动只有一个样本时曲线也可见
  if (pairs.length === 1) pairs.push({ ...pairs[0] })
  const line = resolve(props.color)
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim()
  const red = css('--red') || '#f2695c'
  const hasMl = props.markline && Number.isFinite(props.markline.value)
  const axis = css('--fg3') || '#888'
  const split = css('--border') || 'rgba(127,127,140,.2)'
  const panel = css('--panel') || '#16181d'
  const fg = css('--fg') || '#e8eaed'
  // 矮图防 y 轴刻度叠字：绘图区高度决定刻度档数（60px 图 ≈26px 绘图区只留 2 档）
  const plotH = Number(props.height) - 38
  const splitNumber = plotH < 70 ? 2 : plotH < 110 ? 3 : undefined
  return {
    animation: false,
    grid: { left: 58, right: 14, top: 14, bottom: 28 },
    tooltip: {
      trigger: 'axis',
      // 跟随主题的浮层（ECharts 默认白底黑字，深色主题里刺眼）
      backgroundColor: panel,
      borderColor: split,
      padding: [7, 11],
      textStyle: { color: fg, fontSize: 11.5 },
      extraCssText: 'box-shadow:0 8px 24px rgba(0,0,0,.35); border-radius:7px;',
      formatter: (ps) => {
        const p = ps && ps[0]
        const src = p && pairs[p.dataIndex]
        if (!src) return ''
        return `${fmtTime(src.t)}<br/>${props.fmt(Math.round(p.value * 1000) / 1000)}`
      }
    },
    xAxis: {
      type: 'category', boundaryGap: false,
      data: pairs.map((p) => fmtTime(p.t)),
      axisLine: { lineStyle: { color: split } },
      axisTick: { show: false },
      axisLabel: { color: axis, fontSize: 9, margin: 10, interval: 'auto' }
    },
    yAxis: {
      type: 'value',
      // 阈值线必须落在值域内才可见：有 markline 时 yMax 兜底到阈值上浮 15%
      max: hasMl ? (valueMax) => Math.max(valueMax.max || 0, props.markline.value) * 1.15 : null,
      splitNumber,
      splitLine: { lineStyle: { color: split } },
      // 规整浮点误差（1.15*1 拆刻度会出 0.22999…），再交外部 fmt
      axisLabel: { color: axis, fontSize: 9, margin: 10, formatter: (v) => props.fmt(Math.round(v * 1000) / 1000) }
    },
    /* M2 阈值联动：markline 阈值虚线。visualMap 超限段着色已移除——ECharts visualMap 与动态空序列
       存在 getVisualGradient 竞态崩溃（diag 回归实测），阈值线+面板状态点已覆盖 M2 语义 */
    series: [{
      type: 'line', showSymbol: false, smooth: true,
      data: pairs.map((p) => p.v),
      lineStyle: { width: 1.8, color: line },
      itemStyle: { color: line },
      areaStyle: { opacity: 0.12 },
      markLine: hasMl ? {
        silent: true, symbol: 'none',
        lineStyle: { color: red, type: 'dashed', width: 1, opacity: 0.55 },
        // insideEndTop：标签画在线右端内侧上方，不再溢出 grid 右缘被裁
        label: { color: red, fontSize: 9, position: 'insideEndTop', formatter: () => props.markline.label || `阈值 ${props.markline.value}` },
        data: [{ yAxis: props.markline.value }]
      } : undefined
    }]
  }
})
</script>

<template>
  <EChart :option="option" :height="height" />
</template>
