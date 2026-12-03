<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import Modal from '../components/Modal.vue'
import EasyIsland from './../components/EasyIsland.vue'
import { useClusterStore } from '../stores/cluster.js'
import { SplitButton as EuSplit, Combobox as EuCombobox, SlidePagination as EuSlidePag, SegmentedControl as EuSeg } from '../../../easyui/index.js'
import { toast } from '../../../easyui/Toast.jsx'

/**
 * 任务页（PRD F8）：运行中 / Pending / 历史账本 三区。
 * - 历史账本 = probes:taskLedger（task_snapshots 快照差分重建）——ES 原生无任务历史索引，
 *   本地记账；只能记 Obsidian 在线期间、运行 ≥1 采样周期的任务（60s 权威快照 + 渲染端轮询补充）
 * - 取消任务 = 中断可重试非删除，普通确认；timer 仅挂载期运行
 */
const emit = defineEmits([])
const cs = useClusterStore()

/* ── 运行中（probes:tasks） ── */
const tasks = ref([])
const runBusy = ref(false)
const runError = ref('')
const nodeFilter = ref('')
const RUN_OPTS = [{ id: '0', label: '关' }, { id: '2000', label: '2s' }, { id: '5000', label: '5s' }, { id: '10000', label: '10s' }, { id: '30000', label: '30s' }]
const runFreq = ref((() => {
  const raw = localStorage.getItem('ob-tasks-auto')
  return raw === '0' ? 0 : (Number(raw) || 5000)
})())
const runLabel = computed(() => (runFreq.value > 0 ? `刷新 · ${runFreq.value / 1000}s` : '刷新'))
let runTimer = null
function stopRunTimer() { if (runTimer) { clearInterval(runTimer); runTimer = null } }
function startRunTimer() { stopRunTimer(); if (runFreq.value > 0) runTimer = setInterval(loadTasks, runFreq.value) }
function setRunFreq(id) { runFreq.value = Number(id); localStorage.setItem('ob-tasks-auto', String(runFreq.value)); startRunTimer() }
function setRunFreqAndLoad(id) { setRunFreq(id); if (Number(id) > 0) loadTasks() }
async function loadTasks() {
  runBusy.value = true
  try {
    const r = await window.obsidian.tasksList()
    if (r.ok) { tasks.value = r.tasks || []; runError.value = '' }
    else runError.value = r.error || '加载失败'
  } catch (e) { runError.value = e.message } finally { runBusy.value = false }
}
const nodeOptions = computed(() => {
  const set = [...new Set(tasks.value.map((t) => t.node).filter(Boolean))]
  return [{ value: '', label: '全部节点' }, ...set.map((n) => ({ value: n, label: n }))]
})
const filtered = computed(() => (nodeFilter.value ? tasks.value.filter((t) => t.node === nodeFilter.value) : tasks.value))

/* ── Pending Tasks（cluster:pendingTasks） ── */
const ptTasks = ref([])
const ptError = ref('')
const ptBusy = ref(false)
const PT_OPTS = [{ id: '0', label: '关' }, { id: '5000', label: '5s' }, { id: '15000', label: '15s' }, { id: '30000', label: '30s' }, { id: '60000', label: '60s' }]
const ptFreq = ref((() => {
  const raw = localStorage.getItem('ob-ptasks-auto')
  return raw === '0' ? 0 : (Number(raw) || 0)   // 默认关：进页拉一次
})())
const ptLabel = computed(() => (ptFreq.value > 0 ? `刷新 · ${ptFreq.value / 1000}s` : '刷新'))
let ptTimer = null
function stopPtTimer() { if (ptTimer) { clearInterval(ptTimer); ptTimer = null } }
function startPtTimer() { stopPtTimer(); if (ptFreq.value > 0) ptTimer = setInterval(loadPendingTasks, ptFreq.value) }
function setPtFreq(id) { ptFreq.value = Number(id); localStorage.setItem('ob-ptasks-auto', String(ptFreq.value)); startPtTimer() }
function setPtFreqAndLoad(id) { setPtFreq(id); if (Number(id) > 0) loadPendingTasks() }
async function loadPendingTasks() {
  ptBusy.value = true
  try {
    const r = await window.obsidian.clusterPendingTasks()
    if (r.ok) { ptTasks.value = r.tasks || []; ptError.value = '' }
    else ptError.value = r.error || '加载失败'
  } catch (e) { ptError.value = e.message } finally { ptBusy.value = false }
}
function ptClass(p) {
  const v = String(p || '').toUpperCase()
  if (v === 'URGENT' || v === 'HIGH') return 'high'
  if (v === 'LOW') return 'low'
  return 'norm'
}
function fmtQueue(ms) {
  if (ms == null) return '—'
  if (ms < 1000) return ms + 'ms'
  const s = ms / 1000
  if (s < 60) return (s < 10 ? s.toFixed(1) : Math.round(s)) + 's'
  const m = Math.floor(s / 60)
  return m + 'm ' + Math.round(s % 60) + 's'
}

/* ── 历史账本（probes:taskLedger，快照差分） ── */
const ledger = ref([])
const ledgerMeta = ref({ snapshots: 0, since: null })
const ledgerError = ref('')
const ledgerBusy = ref(false)
const SPAN_OPTS = [
  { value: '3600000', label: '近 1h' },
  { value: '21600000', label: '近 6h' },
  { value: '86400000', label: '近 24h' },
  { value: '172800000', label: '近 48h' }
]
const spanMs = ref('86400000')
let ledgerTimer = null
async function loadLedger() {
  ledgerBusy.value = true
  try {
    const r = await window.obsidian.tasksLedger(Number(spanMs.value))
    if (r.ok) { ledger.value = r.items || []; ledgerMeta.value = { snapshots: r.snapshots, since: r.since }; ledgerError.value = '' }
    else ledgerError.value = r.error || '加载失败'
  } catch (e) { ledgerError.value = e.message } finally { ledgerBusy.value = false }
}
function setSpan(v) { spanMs.value = v; ledgerPage.value = 1; loadLedger() }
const LEDGER_PAGE = 15
const ledgerPage = ref(1)
const ledgerPageCount = computed(() => Math.max(1, Math.ceil(ledger.value.length / LEDGER_PAGE)))
const ledgerPaged = computed(() => ledger.value.slice((ledgerPage.value - 1) * LEDGER_PAGE, ledgerPage.value * LEDGER_PAGE))
function goLedgerPage(p) { ledgerPage.value = Math.min(Math.max(1, p), ledgerPageCount.value) }
function fmtTs(ts) { return ts ? new Date(ts).toLocaleTimeString('zh-CN', { hour12: false }) : '—' }
function fmtDay(ts) { return ts ? new Date(ts).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) : '' }
function fmtDur(ms) {
  if (ms == null) return '—'
  if (ms < 1000) return ms + 'ms'
  const s = ms / 1000
  if (s < 60) return (s < 10 ? s.toFixed(1) : Math.round(s)) + 's'
  const m = Math.floor(s / 60)
  if (m < 60) return m + 'm ' + Math.round(s % 60) + 's'
  return Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
}

/* action → 分类（色点 + 标签）：bulk 先于 write 判（write/bulk 前缀包含） */
function catOf(action) {
  const a = String(action || '')
  if (/read\/search/.test(a)) return { label: 'search', cls: 'search' }
  if (/write\/bulk/.test(a)) return { label: 'bulk', cls: 'write' }
  if (/forcemerge/.test(a)) return { label: 'merge', cls: 'merge' }
  if (/\/flush/.test(a)) return { label: 'flush', cls: 'flush' }
  if (/\/refresh/.test(a)) return { label: 'refresh', cls: 'refresh' }
  if (/write/.test(a)) return { label: 'write', cls: 'write' }
  return { label: 'task', cls: 'other' }
}

/* 取消任务：中断可重试，非删除——普通确认，不用短语校验 */
const cancelTarget = ref(null)
const cancelOpen = ref(false)
const canceling = ref(false)
function askCancel(t) { cancelTarget.value = t; cancelOpen.value = true }
async function doCancel() {
  canceling.value = true
  try {
    const r = await window.obsidian.taskCancel(cancelTarget.value.taskId)
    if (r.ok) {
      cancelOpen.value = false
      toast('已取消 ' + catOf(cancelTarget.value.action).label + ' 任务', 'ok')
      loadTasks()
    } else toast('取消失败：' + (r.error || r.status), 'error')
  } finally { canceling.value = false }
}

onMounted(() => {
  loadTasks(); startRunTimer()
  loadPendingTasks(); startPtTimer()
  loadLedger()
  ledgerTimer = setInterval(loadLedger, 60e3)   // 账本纯本地 SQLite，60s 轻查保持新鲜
})
/* 切集群/重连（cs.start() 会话序号 +1）：三区清空重拉——账本/任务都跟当前连接走，不等轮询 */
const stopWatchSeq = watch(() => cs.clusterSeq, () => {
  tasks.value = []; ptTasks.value = []; ledger.value = []
  ledgerMeta.value = { snapshots: 0, since: null }
  ledgerPage.value = 1
  loadTasks(); loadPendingTasks(); loadLedger()
})
onBeforeUnmount(() => { stopRunTimer(); stopPtTimer(); stopWatchSeq(); if (ledgerTimer) clearInterval(ledgerTimer) })
</script>

<template>
  <div class="view-col">
    <div class="view-scroll">
      <!-- 运行中 -->
      <div class="panel-card">
        <div class="panel-head">
          <span class="pk-t">运行中</span>
          <span class="pk-d tnum" v-if="tasks.length">{{ filtered.length }} / {{ tasks.length }} · by running_time</span>
          <span style="flex:1"></span>
          <span v-if="runError" class="pk-err" :title="runError">加载失败</span>
          <EasyIsland :component="EuSplit" :island-props="{ label: runLabel, icon: '#i-rotate', activeId: String(runFreq), options: RUN_OPTS, onMainClick: loadTasks, onOptionSelect: setRunFreqAndLoad }" />
        </div>
        <div class="tb-pad">
          <div class="ts-toolbar">
            <EasyIsland :component="EuCombobox" :island-props="{ gid: 'ts-node', value: nodeFilter, options: nodeOptions, searchable: true, width: 210, placeholder: '节点…', onValueChange: (v) => (nodeFilter = v) }" />
          </div>
          <table v-if="filtered.length" class="tk-tbl">
            <thead><tr><th style="width:22px"></th><th>任务</th><th>目标索引</th><th style="width:90px">节点</th><th style="width:96px">已运行</th><th style="width:72px"></th></tr></thead>
            <tbody>
              <tr v-for="t in filtered" :key="t.taskId">
                <td><span class="ts-dot" :class="'c-' + catOf(t.action).cls"></span></td>
                <td>
                  <span class="tk-cat">{{ catOf(t.action).label }}</span>
                  <div class="tk-act mono">{{ t.action }}</div>
                </td>
                <td class="mono tk-idx">{{ t.index || '—' }}</td>
                <td class="mono">{{ t.node }}</td>
                <td class="mono tnum" :class="{ hot: (t.runningMs || 0) > 300000 }">{{ fmtDur(t.runningMs) }}</td>
                <td><button v-if="t.cancellable" type="button" class="eb-btn eb-xs" :disabled="canceling" @click="askCancel(t)">取消</button></td>
              </tr>
            </tbody>
          </table>
          <div v-if="runBusy && !tasks.length" class="tk-skl">
            <div v-for="i in 5" :key="i" class="eu-skel" :style="{ height: '13px', width: (46 + (i * 19) % 42) + '%', marginBottom: '12px' }"></div>
          </div>
          <div v-if="!runBusy && !filtered.length" class="tk-empty">无运行中的任务</div>
        </div>
      </div>

      <!-- Pending Tasks -->
      <div class="panel-card">
        <div class="panel-head">
          <span class="pk-t">Pending Tasks</span>
          <span class="pk-d">集群排队中的管理类任务</span>
          <span style="flex:1"></span>
          <span v-if="ptError" class="pk-err" :title="ptError">加载失败</span>
          <span v-else-if="ptTasks.length" class="pk-cnt tnum">{{ ptTasks.length }} 排队</span>
          <EasyIsland :component="EuSplit" :island-props="{ label: ptLabel, icon: '#i-rotate', activeId: String(ptFreq), options: PT_OPTS, onMainClick: loadPendingTasks, onOptionSelect: setPtFreqAndLoad }" />
        </div>
        <div class="tb-pad">
          <table v-if="ptTasks.length" class="tk-tbl">
            <thead><tr><th style="width:86px">优先级</th><th>来源</th><th style="width:120px">执行节点</th><th style="width:96px">排队时长</th></tr></thead>
            <tbody>
              <tr v-for="(t, i) in ptTasks" :key="t.insertOrder ?? i">
                <td><span class="pt-pill" :class="ptClass(t.priority)">{{ t.priority || '—' }}</span></td>
                <td class="mono tk-idx">{{ t.source }}</td>
                <td class="mono">{{ t.executingNode || '—' }}</td>
                <td class="mono tnum" :class="{ hot: (t.queueMs || 0) > 10000 }">{{ fmtQueue(t.queueMs) }}</td>
              </tr>
            </tbody>
          </table>
          <div v-if="ptBusy && !ptTasks.length" class="tk-skl">
            <div v-for="i in 4" :key="i" class="eu-skel" :style="{ height: '13px', width: (40 + (i * 23) % 46) + '%', marginBottom: '12px' }"></div>
          </div>
          <div v-if="!ptBusy && !ptTasks.length" class="tk-empty">无排队任务</div>
        </div>
      </div>

      <!-- 历史账本 -->
      <div class="panel-card">
        <div class="panel-head">
          <span class="pk-t">历史账本</span>
          <span class="pk-d tnum" v-if="ledgerMeta.snapshots">{{ ledgerMeta.snapshots }} 快照 · {{ fmtDay(ledgerMeta.since) }} {{ fmtTs(ledgerMeta.since) }} 起</span>
          <span style="flex:1"></span>
          <span v-if="ledgerError" class="pk-err" :title="ledgerError">加载失败</span>
          <EasyIsland :component="EuSeg" :island-props="{ label: '跨度', value: spanMs, options: SPAN_OPTS, onChange: setSpan }" />
        </div>
        <div class="tb-pad">
          <table v-if="ledgerPaged.length" class="tk-tbl">
            <thead><tr><th style="width:70px">状态</th><th></th><th>任务</th><th>目标索引</th><th style="width:86px">节点</th><th style="width:78px">首次出现</th><th style="width:78px">最后出现</th><th style="width:92px">时长</th></tr></thead>
            <tbody>
              <tr v-for="x in ledgerPaged" :key="x.taskId">
                <td><span class="st-pill" :class="x.state">{{ x.state === 'running' ? '进行中' : '已结束' }}</span></td>
                <td><span class="ts-dot" :class="'c-' + catOf(x.action).cls"></span></td>
                <td>
                  <span class="tk-cat">{{ catOf(x.action).label }}</span>
                  <div class="tk-act mono">{{ x.action }}</div>
                </td>
                <td class="mono tk-idx">{{ x.index || '—' }}</td>
                <td class="mono">{{ x.node }}</td>
                <td class="mono tnum">{{ fmtDay(x.firstSeen) }} {{ fmtTs(x.firstSeen) }}</td>
                <td class="mono tnum">{{ fmtDay(x.lastSeen) }} {{ fmtTs(x.lastSeen) }}</td>
                <td class="mono tnum">{{ fmtDur(x.runningMs) }}</td>
              </tr>
            </tbody>
          </table>
          <div v-if="ledgerBusy && !ledger.length" class="tk-skl">
            <div v-for="i in 7" :key="i" class="eu-skel" :style="{ height: '13px', width: (38 + (i * 17) % 48) + '%', marginBottom: '12px' }"></div>
          </div>
          <div v-if="!ledgerBusy && !ledgerPaged.length" class="tk-empty">无任务记录</div>
          <div v-if="ledgerPageCount > 1" class="tk-pag">
            <EasyIsland :component="EuSlidePag" :island-props="{ pageCount: ledgerPageCount, page: ledgerPage, siblingCount: 1, showControls: true, onChange: goLedgerPage }" />
          </div>
        </div>
      </div>
    </div>

    <!-- 取消任务确认 -->
    <Modal v-if="cancelOpen" title="取消任务" icon="i-alert" danger confirm-text="取消任务" :busy="canceling" @confirm="doCancel" @close="cancelOpen = false">
      <template #body>
        <div style="font-size:12.5px; line-height:1.7">
          中断 <b class="mono">{{ cancelTarget && cancelTarget.action }}</b>
          <span v-if="cancelTarget && cancelTarget.node"> @ <span class="mono">{{ cancelTarget.node }}</span></span>，
          已执行的部分不回滚，可重新发起。
        </div>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.panel-card{margin-bottom:12px}
.panel-head{display:flex; align-items:center; gap:10px}
.pk-t{font-weight:650; font-size:13px; color:var(--fg)}
.pk-d{font-size:11px; color:var(--fg3); font-family:var(--mono)}
.pk-cnt{font-size:11px; color:var(--fg3); font-family:var(--mono)}
.pk-err{font-size:11px; color:var(--red)}
.tb-pad{padding:12px 14px 14px; display:flex; flex-direction:column; gap:12px}
.ts-toolbar{align-self:flex-start}
.tk-tbl{width:100%; border-collapse:collapse; font-size:12.5px; border:1px solid var(--border); border-radius:10px; overflow:hidden}
.tk-tbl th{text-align:left; font-weight:600; font-size:10.5px; color:var(--fg3); padding:8px 12px; background:var(--raised); letter-spacing:.3px}
.tk-tbl td{padding:9px 12px; border-top:1px solid var(--border); color:var(--fg2); vertical-align:top}
.tk-tbl tr:hover td{background:var(--hoverbg)}
.tk-tbl td.mono{font-family:var(--mono); font-size:11.5px}
.ts-dot{display:inline-block; width:7px; height:7px; border-radius:50%}
.c-search{background:var(--accent)} .c-write{background:var(--data)} .c-merge{background:var(--violet)}
.c-flush{background:var(--yellow)} .c-refresh{background:var(--green)} .c-other{background:var(--fg3)}
.tk-cat{font-weight:650; font-size:12px; color:var(--fg)}
.tk-act{font-size:10.5px; color:var(--fg3); margin-top:1px}
.tk-idx{overflow-wrap:anywhere; max-width:260px}
.tk-tbl td.tnum{font-variant-numeric:tabular-nums}
.tk-tbl td.tnum.hot{color:var(--yellow); font-weight:600}
.tk-tbl td:last-child .eb-btn{white-space:nowrap}
.tk-empty{padding:28px 16px; text-align:center; color:var(--fg3); font-size:12.5px}
.tk-pag{display:flex; justify-content:flex-end}
.pt-pill{display:inline-flex; font-size:10px; font-weight:700; border-radius:5px; padding:1px 7px; letter-spacing:.4px}
.pt-pill.high{color:var(--red); background:color-mix(in srgb, var(--red) 11%, transparent)}
.pt-pill.norm{color:var(--fg3); background:var(--raised)}
.pt-pill.low{color:var(--fg3); background:transparent; border:1px solid var(--border)}
.st-pill{display:inline-flex; font-size:10px; font-weight:700; border-radius:5px; padding:1px 7px; letter-spacing:.4px}
.st-pill.running{color:var(--accent); background:var(--accent-soft)}
.st-pill.ended{color:var(--fg3); background:var(--raised)}
</style>
