<script setup>
import { ref, computed, onMounted } from 'vue'
import { useClusterStore } from '../stores/cluster.js'
import EasyIsland from '../components/EasyIsland.vue'
import { Skeleton, NumberMorph, StatusGem, FlipCard, LiveLineChart, DonutChart, SegmentedControl } from '../../../easyui/index.js'

const cs = useClusterStore()

const h0 = (key, dflt = '—') => (cs.health && cs.health[key] != null ? cs.health[key] : dflt)
const resColor = (pct) => (pct == null ? 'var(--accent)' : pct >= 90 ? 'var(--red)' : pct >= 85 ? 'var(--yellow)' : 'var(--accent)')

const docsTotal = computed(() => {
  let sum = 0
  for (const i of cs.indices) sum += Number(i['docs.count'] || 0)
  return sum
})

/* store.size 字符串（"812.5gb"）→ 字节求和（避免额外请求 _cluster/stats） */
const SIZE_UNITS = { b: 1, kb: 1024, mb: 1048576, gb: 1073741824, tb: 1099511627776, pb: 1125899906842624 }
function parseSize(s) {
  const m = String(s || '').toLowerCase().match(/^([\d.]+)([a-z]+)$/)
  return m ? Number(m[1]) * (SIZE_UNITS[m[2]] || 0) : 0
}
const storeTotal = computed(() => {
  let sum = 0
  for (const i of cs.indices) sum += parseSize(i['store.size'])
  return sum
})
function fmtBytes(b) {
  if (b == null) return '—'
  return b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB'
    : b >= 1048576 ? (b / 1048576).toFixed(0) + ' MB'
    : b >= 1024 ? (b / 1024).toFixed(0) + ' KB' : b + ' B'
}

/* ── 集群健康状态卡（StatusGem 岛）：未分配摘要 + action.auto_create_index ── */
const gemSub = computed(() => {
  const u = cs.health ? (cs.health.unassigned_shards || 0) : 0
  return u === 0 ? '全部分片已分配' : `${u} 个分片未分配`
})
const autoCreate = ref(null)   // null=加载中；{ on, raw }
const plugins = ref([])        // [{ name, desc }] 去重后的集群插件
async function loadClusterFacts() {
  const [pl, st] = await Promise.all([
    window.obsidian.esRequest({ method: 'GET', path: '/_cat/plugins?format=json&h=component,description' }),
    window.obsidian.esRequest({ method: 'GET', path: '/_cluster/settings?include_defaults=true&flat_settings=true' })
  ])
  if (pl.ok && Array.isArray(pl.data)) {
    const seen = {}
    for (const p of pl.data) {
      if (!p.component || seen[p.component]) continue
      seen[p.component] = { name: p.component, desc: p.description || '' }
    }
    plugins.value = Object.values(seen)
  }
  if (st.ok && st.data) {
    const KEY = 'action.auto_create_index'
    const v = (st.data.transient && st.data.transient[KEY]) ?? (st.data.persistent && st.data.persistent[KEY]) ?? (st.data.defaults && st.data.defaults[KEY])
    if (v != null) autoCreate.value = { on: v !== false, raw: v }
  }
}
onMounted(loadClusterFacts)

/* ── 索引状态 donut（open/close） ── */
const openCount = computed(() => cs.indexRows.filter((i) => i.status === 'open').length)
const closeCount = computed(() => cs.indexRows.length - openCount.value)
const donutPct = computed(() => (cs.indexRows.length ? openCount.value / cs.indexRows.length : 0))
const CIRC = 2 * Math.PI * 32
const donutDash = computed(() => `${(CIRC * donutPct.value).toFixed(1)} ${(CIRC * (1 - donutPct.value)).toFixed(1)}`)

/* ── 分片构成堆叠（主 / 副本 / 未分配） ── */
const shardMix = computed(() => {
  const h = cs.health
  if (!h) return []
  const primary = h.active_primary_shards || 0
  const replica = Math.max(0, (h.active_shards || 0) - primary)
  const unassigned = h.unassigned_shards || 0
  const total = Math.max(1, primary + replica + unassigned)
  const mk = (en, label, num, color) => ({ en, label, num, color, pct: Math.round((num / total) * 1000) / 10 })
  return [mk('Primaries（主分片）', '主分片', primary, 'var(--accent)'), mk('Replicas（副本）', '副本', replica, 'var(--data)'), mk('Unassigned（未分配）', '未分配', unassigned, 'var(--violet)')]
})

/* ── 索引健康分布 ── */
const healthDist = computed(() => {
  const g = cs.indexRows.filter((i) => i.health === 'green').length
  const y = cs.indexRows.filter((i) => i.health === 'yellow').length
  const r = cs.indexRows.filter((i) => i.health === 'red').length
  const max = Math.max(g, y, r, 1)
  /* 审计 P3：0 值行折叠（yellow/red 为 0 时不再占整行高度） */
  return [
    { label: 'green', num: g, color: 'var(--accent)', w: Math.round((g / max) * 100) },
    { label: 'yellow', num: y, color: 'var(--yellow)', w: Math.round((y / max) * 100) },
    { label: 'red', num: r, color: 'var(--red)', w: Math.round((r / max) * 100) }
  ].filter((row) => row.num > 0)
})

/* ── 节点资源（每节点一卡，四格全 easyui 岛）：
   DonutChart(CPU 环形) · DonutChart(Heap 环形) · LiquidBall(Disk 水球) · LiveLineChart(Non-Heap 实时流)；
   Load（负载）徽标回表头 ── */
const seriesOf = (name) => cs.nodeSeries[name] || { cpu: [], heap: [], disk: [], nonHeap: [], ts: [] }
const loadPctOf = (n) => (n.load1m == null ? null
  : (n.cores ? Math.round((n.load1m / n.cores) * 1000) / 10 : Math.round(n.load1m * 100) / 100))
const fmtLoad = (n) => {
  const p = loadPctOf(n)
  return p == null ? '—' : p.toFixed(1) + '%'
}
const loadTitle = (n) => (n.load1m == null
  ? '该平台不提供系统负载指标'
  : `load_1m ${n.load1m}${n.cores ? ' / ' + n.cores + ' cores（按核数归一为百分比）' : '（未取得核数，显示原值）'}`)
const pctTxt = (v) => (v == null ? '—' : (Math.round(v * 10) / 10) + '%')
const NEUTRAL = 'rgba(127,127,140,.18)'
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
  const s = seriesOf(n.name)
  return {
    initial: (s.nonHeap || []).filter((v) => v != null).slice(-60),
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
        // 不传采集侧时间戳：LiveLineChart 内部以 Date.now() 打点，与滚动窗口时钟同源，
        // 否则采集 ts 与本进程时钟有偏差时样本被钳成 1ms 连发，画成铅垂直线
        if (v != null) push(v)
      }, 1500)
      return () => clearInterval(timer)
    }
  }
}
</script>

<template>
  <div class="view-col">
    <div class="view-scroll">
      <!-- ① 集群资源（指标样式取自 easyui 组件）；集群档案信息已上移顶栏（v9 定案：单行档案条冗余） -->
      <div class="panel-card" style="margin-bottom:18px">
        <div class="panel-head">
          <svg><use href="#i-trend"/></svg>集群资源
        </div>
        <div class="cl-grid">

          <div class="cl-card">
            <div class="cl-k">集群健康状态</div>
            <EasyIsland :component="StatusGem" :island-props="{ status: cs.health ? cs.health.status : 'green', sub: gemSub, autoCreate: autoCreate }" />
          </div>

          <div class="cl-card">
            <div class="cl-k">集群文档总数</div>
            <div class="cl-big">
              <EasyIsland :component="NumberMorph" :island-props="{ value: docsTotal, fontSize: 30, height: 40 }" />
              <small>docs</small>
            </div>
            <div class="cl-minirows">
              <div class="cl-minirow"><span class="sw" style="background:var(--accent)"></span>索引总数<span class="num tnum">{{ cs.indexRows.length }}</span></div>
              <div class="cl-minirow"><span class="sw" style="background:var(--data)"></span>分片总数<span class="num tnum">{{ h0('active_shards', 0) }}</span></div>
              <div class="cl-minirow"><span class="sw" style="background:var(--violet)"></span>存储总量<span class="num tnum">{{ fmtBytes(storeTotal) }}</span></div>
            </div>
          </div>

          <div class="cl-card cl-flip-cell">
            <EasyIsland :component="FlipCard" :island-props="{ title: '集群插件', count: plugins.length, unit: ' 个插件', items: plugins }" />
          </div>

          <div class="cl-card">
            <div class="cl-k">索引状态</div>
            <div class="cl-donut">
              <svg viewBox="0 0 80 80" width="86" height="86" role="img" aria-label="open/close 占比">
                <circle cx="40" cy="40" r="32" fill="none" stroke="rgba(127,127,140,.18)" stroke-width="9"/>
                <circle cx="40" cy="40" r="32" fill="none" stroke="var(--green)" stroke-width="9"
                  :stroke-dasharray="donutDash" transform="rotate(-90 40 40)" stroke-linecap="round"/>
                <text class="donut-num" x="40" y="47" text-anchor="middle">{{ cs.indexRows.length }}</text>
              </svg>
              <div class="cl-legend">
                <div class="li"><span class="sw" style="background:var(--green)"></span>Open（打开）<span class="num tnum">{{ openCount }}</span></div>
                <div class="li"><span class="sw" style="background:rgba(127,127,140,.4)"></span>Close（关闭）<span class="num tnum">{{ closeCount }}</span></div>
              </div>
            </div>
          </div>

          <div class="cl-card">
            <div class="cl-k">分片构成</div>
            <div class="cl-earnbar">
              <div v-for="s in shardMix" :key="s.label" :style="{ width: s.pct + '%', background: s.color, opacity: s.label === '未分配' ? .8 : 1 }" :title="s.label + ' ' + s.num"></div>
            </div>
            <div class="cl-legend">
              <div v-for="s in shardMix" :key="s.label" class="li">
                <span class="sw" :style="{ background: s.color }"></span>{{ s.en }}<span class="num tnum">{{ s.num }} · {{ s.pct }}%</span>
              </div>
            </div>
          </div>

          <div class="cl-card">
            <div class="cl-k">索引健康分布</div>
            <div style="padding-top:6px">
              <div v-for="h in healthDist" :key="h.label" class="cl-hbar">
                <span class="lbl mono">{{ h.label }}</span>
                <span class="bar"><i :style="{ width: h.w + '%', background: h.color }"></i></span>
                <span class="num">{{ h.num }}</span>
              </div>
            </div>
            <div class="cl-sub">与告警规则联动：yellow 及以上触发 Health 告警</div>
          </div>

        </div>
      </div>

      <!-- ② 节点资源（维度二 · 保持现状；独立采集频率 2/5/10/30s 可切 · 指标图：仪表/环形/水球） -->
      <div class="panel-card" style="margin-bottom:18px">
        <div class="panel-head">
          <svg><use href="#i-cpu"/></svg>节点资源
          <span style="margin-left:auto"></span>
          <span class="hint" style="margin-right:6px">采集频率</span>
          <EasyIsland :component="SegmentedControl" :island-props="{
            value: String(cs.resInterval),
            options: [{ value: '2000', label: '2s' }, { value: '5000', label: '5s' }, { value: '10000', label: '10s' }, { value: '30000', label: '30s' }],
            label: '节点指标采集频率',
            onChange: (v) => cs.setResInterval(Number(v))
          }" />
        </div>
        <div class="node-rows" style="padding:12px 14px 14px">
          <div v-for="n in cs.nodes" :key="n.id" class="node-row">
            <div class="nr-head">
              <span class="dot on" :class="n.cpuPct != null && n.cpuPct >= 90 ? 'r' : (n.cpuPct != null && n.cpuPct >= 85 ? 'y' : 'g')"></span>
              <span class="nr-nm mono">{{ n.name }}</span>
              <span class="nr-ip mono" v-if="n.ip">{{ n.ip }}</span>
              <span class="res-load" :class="{ dim: n.load1m == null }" :title="loadTitle(n)">Load（负载） {{ fmtLoad(n) }}</span>
            </div>
            <div class="nr-sparks">
              <div class="spark-cell">
                <EasyIsland :component="DonutChart" :island-props="cpuDonutProps(n)" />
              </div>
              <div class="spark-cell">
                <EasyIsland :component="DonutChart" :island-props="heapDonutProps(n)" />
              </div>
              <div class="spark-cell">
                <EasyIsland :component="DonutChart" :island-props="diskDonutProps(n)" />
              </div>
              <div class="spark-cell spark-cell-chart">
                <div class="sp-head"><span class="lbl">Non-Heap（堆外内存）</span></div>
                <EasyIsland :component="LiveLineChart" :island-props="liveProps(n)" />
              </div>
            </div>
          </div>
          <div v-if="!cs.nodes.length" style="padding:8px">
            <EasyIsland :component="Skeleton" :island-props="{ lines: 2, height: 13, gap: 10 }" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
