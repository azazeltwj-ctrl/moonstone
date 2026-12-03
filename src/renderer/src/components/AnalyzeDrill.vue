<script setup>
import { ref, computed, watch } from 'vue'
import EChart from './EChart.vue'
import { themeTick } from '../theme-watch.js'
import { useUiStore } from '../stores/ui.js'

/**
 * 分析此刻钻取弹层：三段式——
 * ① 回看 ±5min（主指标+归因链关联指标，时间轴 type:'time' 免 cluster/node 采样节奏对齐）
 * ② 此刻快照（focus 节点的池/断路器/段/GC/HTTP 轻量 deep）
 * ③ 现场 hot_threads（**仅能抓当前时刻，无法回溯历史——ES 物理限制**；抓取经 meta 关联触发点落档）
 * 归因链为预设引导（QPS/延迟 → Rejected/Queue → 断路器 → hot_threads），可随时跳出。
 */
const props = defineProps({
  open: Boolean,
  payload: { type: Object, default: null }   // { node, metric, ts }
})
const emit = defineEmits(['close'])
const ui = useUiStore()

const busy = ref(false)
const error = ref('')
const data = ref(null)

watch(() => props.open, (v) => { if (v) load() })

async function load() {
  if (!props.payload || !props.payload.metric) return
  busy.value = true
  error.value = ''
  data.value = null
  try {
    // IPC 不能传 Vue 响应式 Proxy（B1/M2 同坑第三犯）——组件边界展开纯对象
    const p = { node: props.payload.node, metric: props.payload.metric, ts: props.payload.ts }
    const r = await window.obsidian.analyzeAt(p)
    if (r.ok) data.value = r.data
    else error.value = r.error || '分析失败'
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

const fmtTs = (t) => (t ? new Date(t).toLocaleTimeString('zh-CN', { hour12: false }) : '')

/* 回看图：时间轴 type:'time'，主指标加粗实线，关联指标常规线 */
const resolve = (c) => {
  themeTick.value
  const m = typeof c === 'string' && c.match(/^var\((--[a-z0-9-]+)\)$/)
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim()
  return m ? (css(m[1]) || c) : c
}
const reviewOption = computed(() => {
  if (!data.value) return null
  themeTick.value
  const css = (n, d) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d
  const axis = css('--fg3', '#888')
  const split = css('--border', 'rgba(127,127,140,.2)')
  const colors = [css('--data', '#4ccac1'), css('--accent', '#f0a648'), css('--violet', '#a78fe0'), css('--yellow', '#f0b95a')]
  const defs = [data.value.main, ...data.value.related].filter((s) => s && s.ts && s.ts.length)
  const series = defs.map((s, i) => ({
    name: s.label + (s.unit ? `（${s.unit}）` : ''),
    type: 'line', showSymbol: false, smooth: true,
    data: s.ts.map((t, j) => (s.values[j] == null ? null : [t, s.values[j]])).filter(Boolean),
    lineStyle: { width: i === 0 ? 2.2 : 1.5, color: i === 0 ? colors[0] : colors[(i - 1) % (colors.length - 1) + 1] },
    itemStyle: { color: i === 0 ? colors[0] : colors[(i - 1) % (colors.length - 1) + 1] }
  }))
  const hasData = series.some((s) => s.data.length)
  return {
    animation: false,
    grid: { left: 56, right: 18, top: 14, bottom: 42 },
    tooltip: { trigger: 'axis' },
    legend: { bottom: 0, left: 'center', textStyle: { color: axis, fontSize: 11 }, itemWidth: 14, itemHeight: 8 },
    xAxis: {
      type: 'time',
      min: data.value.window.from, max: data.value.window.to,
      axisLine: { lineStyle: { color: split } },
      axisLabel: { color: axis, fontSize: 10, hideOverlap: true }
    },
    yAxis: { type: 'value', name: data.value.unit || '', nameTextStyle: { color: axis }, splitLine: { lineStyle: { color: split } }, axisLabel: { color: axis, fontSize: 10 } },
    graphic: hasData ? undefined : [{ type: 'text', left: 'center', top: 'middle', style: { text: '该窗口内暂无样本（新键入库需约两个采集周期）', fill: axis, fontSize: 12 } }],
    series
  }
})

/* ③ 现场：抓取当前 hot_threads（meta 关联触发点落档） */
const htBusy = ref(false)
const htData = ref(null)
const htId = ref(null)
async function captureHt() {
  if (!data.value || !data.value.node) return
  htBusy.value = true
  try {
    const r = await window.obsidian.hotThreads(data.value.node, {
      threads: 10, snapshots: 5,
      meta: { source: 'drill', metric: props.payload.metric, ts: props.payload.ts }
    })
    if (r.ok) {
      htId.value = r.id
      const segs = (r.data.parsed.nodes || [])
      const mine = segs.filter((s) => s.node === data.value.node)
      htData.value = mine.length ? mine : segs
    } else {
      ui.toast('抓取失败：' + (r.error || r.status), 'error')
    }
  } finally { htBusy.value = false }
}

async function copyEvidence() {
  if (!data.value) return
  const ev = {
    at: fmtTs(props.payload.ts), node: data.value.node, metric: data.value.metricLabel,
    main: data.value.main && { label: data.value.main.label, latest: data.value.main.values.filter((v) => v != null).slice(-1)[0] ?? null },
    snapshot: data.value.snapshot,
    hotThreadsArchiveId: htId.value
  }
  try {
    await navigator.clipboard.writeText(JSON.stringify(ev, null, 2))
    ui.toast('证据包已复制', 'ok')
  } catch { ui.toast('复制失败', 'error') }
}
</script>

<template>
  <div v-if="open" class="al-detail-mask" @click.self="emit('close')">
    <div class="al-detail" style="width:min(920px, calc(100vw - 56px))">
      <div class="al-detail-head">
        <span class="fh-t" style="font-size:15px">分析此刻<span style="color:var(--fg3); font-weight:400"> · {{ data ? data.metricLabel : (payload && payload.metric) || '' }}</span></span>
        <span style="font-size:11.5px;color:var(--fg3)">触发点 {{ fmtTs(payload && payload.ts) }}<template v-if="data && data.node"> · node <b class="mono" style="color:var(--fg2)">{{ data.node }}</b></template></span>
        <span class="grow"></span>
        <button type="button" class="btn xs" @click="emit('close')">关闭</button>
      </div>

      <div v-if="busy" class="nd-empty"><span class="spin"></span>组装回看窗口与快照…</div>
      <div v-else-if="error" class="tls-warn" style="margin:0">{{ error }}</div>
      <div v-else-if="data" style="display:flex; flex-direction:column; gap:12px">

        <div class="drill-chain">
          <span style="font-size:11px;color:var(--fg3)">归因链</span>
          <span class="cp on">{{ data.metricLabel }}</span>
          <svg><use href="#i-chev-r"/></svg>
          <template v-for="(key, i) in data.chain" :key="key">
            <span class="cp">{{ (data.related.find((s) => s.key === key) || {}).label || key }}</span>
            <svg v-if="i < data.chain.length - 1"><use href="#i-chev-r"/></svg>
          </template>
          <svg><use href="#i-chev-r"/></svg>
          <span class="cp">hot_threads</span>
        </div>

        <div class="drill-sec">
          <div class="drill-sh"><span class="nbadge">1</span>回看 ±5 分钟<span class="dim">主指标 + 关联指标叠加 · 数据来自采样库</span></div>
          <EChart v-if="reviewOption" :option="reviewOption" :height="200" />
        </div>

        <div class="drill-sec" v-if="data.snapshot && data.snapshot.found">
          <div class="drill-sh"><span class="nbadge">2</span>此刻快照<span class="dim">deep stats · {{ data.snapshot.node }} 的「看」</span></div>
          <div class="kv-grid" style="padding:0">
            <div class="kv" v-for="tp in (data.snapshot.threadPools || []).filter((p) => ['search','write','merge'].includes(p.name))" :key="tp.name">
              <span class="k">{{ tp.name }} pool</span>
              <span class="v tnum">active {{ tp.active }} <small>· queue {{ tp.queue }} · rej {{ tp.rejected }}</small></span>
            </div>
            <div class="kv" v-if="(data.snapshot.breakers || [])[0]">
              <span class="k">breaker 最大（{{ data.snapshot.breakers[0].name }}）</span>
              <span class="v tnum">{{ data.snapshot.breakers[0].pct }}<small>%</small></span>
            </div>
            <div class="kv">
              <span class="k">Segments（段）</span>
              <span class="v tnum">{{ data.snapshot.segments ? data.snapshot.segments.count : '—' }} <small v-if="data.snapshot.segments && data.snapshot.segments.memoryBytes != null">· {{ Math.round(data.snapshot.segments.memoryBytes / 1048576) }}MB</small></span>
            </div>
          </div>
        </div>

        <div class="drill-sec">
          <div class="drill-sh"><span class="nbadge">3</span>现场 hot_threads<span class="dim">仅能抓取当前时刻 · 无法回溯历史（ES 物理限制）</span></div>
          <div style="display:flex; gap:9px; align-items:center; flex-wrap:wrap">
            <button type="button" class="btn xs primary" :disabled="htBusy" @click="captureHt">{{ htBusy ? '抓取中…' : '抓取当前 hot_threads' }}</button>
            <span style="font-size:11.5px;color:var(--fg3)">已按 {{ data.node || '当前节点' }} 过滤 · 结果存档并与触发点 {{ fmtTs(payload && payload.ts) }} 关联</span>
          </div>
          <template v-if="htData">
            <div v-for="seg in htData" :key="seg.node" style="margin-top:4px">
              <div v-for="(p, pi) in (seg.pools || []).slice(0, 4)" :key="p.pool" style="display:flex; align-items:center; gap:10px; margin:4px 0">
                <span class="mono" style="width:60px; font-size:12px; color:var(--fg2)">{{ p.pool }}</span>
                <span style="flex:1; height:9px; border-radius:5px; background:rgba(127,127,140,.15); overflow:hidden"><i :style="{ display: 'block', height: '100%', width: Math.min(100, p.pct) + '%', borderRadius: '5px', background: pi === 0 ? 'var(--red)' : 'var(--accent)' }"></i></span>
                <span class="tnum" style="width:40px; text-align:right; font-size:12px">{{ p.pct }}%</span>
              </div>
              <div v-if="!(seg.pools || []).length" style="font-size:11.5px;color:var(--fg3)">本轮快照未捕获活跃线程（节点较空闲）</div>
            </div>
            <div v-if="htId" style="font-size:11px;color:var(--fg3)">已存档 snapshot #{{ htId }}（drillRef 关联触发点）</div>
          </template>
        </div>

        <div style="display:flex; gap:9px; justify-content:flex-end; border-top:1px solid var(--border); padding-top:10px">
          <button type="button" class="btn xs" @click="copyEvidence">复制证据包</button>
          <button type="button" class="btn xs primary" @click="emit('close')">关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>
