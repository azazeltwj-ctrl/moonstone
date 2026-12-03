<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import { useUiStore } from '../stores/ui.js'
import AlertDetail from '../components/AlertDetail.vue'
import EasyIsland from '../components/EasyIsland.vue'
import { Combobox as EuCombobox, Button as EuButton, StackUnfoldPanel as EuSup } from '../../../easyui/index.js'
import { NotificationStack, Skeleton } from '../../../easyui/index.js'

/** 告警中心（F5）：三页签布局（2026-11-18 方案 B·三页签）——
 *  「告警事件 / 历史事件 / 规则配置」，进页默认事件页签。
 *  历史列表=Vue 自绘行（Timeline 岛退役：岛内行无法在点击行下方插入 Vue 详情节点——
 *  用户裁决「详情就在自己这条记录上展开」），行下内联展开 AlertDetail。
 *  规则列表=StackUnfoldPanel 岛（easyui.site 移植；2026-11-18 裁决：启停不进展开体——
 *  收起=序号+名称+启停环直接可切，展开=配置键值+编辑/删除操作行）。
 *  Focus Mode 随三页签退役；Combobox 组件默认样式不自绘。
 *  保留：Notification Stack / idx-sheet 编辑抽屉 / 删除两步确认 */
const ui = useUiStore()
const tab = ref('events')     // 'events' | 'history' | 'rules'；不持久化——每次进页先看告警
const events = ref([])
const rules = ref([])
const loading = ref(false)
const openId = ref(null)      // 内联展开的事件 id（事件页=FIRING 横幅；历史页=点击行下方）

const RULE_TEXT = {
  health: 'Cluster Health（集群健康异常）',
  node_heap: 'Node Heap（节点堆内存过高）',
  node_disk: 'Node Disk（节点磁盘水位过高）',
  unassigned_primary: 'Unassigned Primaries（未分配主分片）'
}
/* M2：标签/阈值口径/编辑下拉统一吃指标注册表（obsidian:metrics:registry），本地映射仅作旧事件兜底 */
const regMap = ref({})
const regMetrics = ref([])
const ruleLabel = (t) => (regMap.value[t] && regMap.value[t].label) || RULE_TEXT[t] || t
const unitOf = (t) => {
  if (regMap.value[t]) return regMap.value[t].unit === '%' ? '%' : regMap.value[t].unit === '个' ? ' 个' : ''
  if (t === 'node_heap' || t === 'node_disk' || t === 'heap_percent' || t === 'disk_percent') return '%'
  if (t === 'unassigned_primary' || t === 'shards_unassigned' || t === 'shards_unassigned_primary') return ' 个'
  return ''
}
const ruleThreshold = (t) => {
  const r = rules.value.find((x) => x.type === t)
  if (!r) return ''
  if (t === 'health' || t === 'health_status') return ['green', 'yellow', 'red'][r.threshold] + ' 及以上'
  const opTxt = { '>': '>', '>=': '≥', '<': '<', '<=': '≤' }[r.op || '>']
  return `${opTxt} ${r.threshold}${unitOf(t)}`
}

/* M2 规则编辑器：新建/编辑/删除（删除为两步确认，与运行中任务取消同模式） */
const editOpen = ref(false)
const editRule = ref(null)
const editError = ref('')
const delConfirm = ref('')
function openEdit(rule) {
  editRule.value = rule
    ? { id: rule.id, type: rule.type, op: rule.op || '>', threshold: rule.threshold, for_cycles: rule.for_cycles }
    : { type: '', op: '>', threshold: null, for_cycles: 2 }
  editError.value = ''
  editOpen.value = true
}
const OP_OPTS = [
  { value: '>', label: '>' },
  { value: '>=', label: '≥' },
  { value: '<', label: '<' },
  { value: '<=', label: '≤' }
]
const CYCLE_OPTS = [
  { value: '1', label: '1 周期' },
  { value: '2', label: '2 周期' },
  { value: '4', label: '4 周期' }
]
function onMetricPick() {
  const m = regMap.value[editRule.value.type]
  if (m && m.alert) {   // 带默认告警口径的指标：选中的瞬间带入建议 op/阈值/周期
    editRule.value.op = m.alert.op
    editRule.value.threshold = m.alert.threshold
    editRule.value.for_cycles = m.alert.forCycles || editRule.value.for_cycles
  }
}
async function saveRuleObj(r) {
  // IPC 不能传 Vue 响应式 Proxy（An object could not be cloned，B1 老坑）——展开为纯对象
  const res = await window.obsidian.alertsRuleSave({ id: r.id, type: r.type, op: r.op, threshold: r.threshold, for_cycles: r.for_cycles })
  if (res && res.ok) { editOpen.value = false; ui.toast('规则已保存', 'ok'); load() }
  else editError.value = (res && res.error) || '保存失败'
}
function saveRule() { if (editRule.value) saveRuleObj(editRule.value) }
async function delRule(r) {
  if (delConfirm.value !== String(r.id)) { delConfirm.value = String(r.id); return }
  delConfirm.value = ''
  const res = await window.obsidian.alertsRuleDelete(r.id)
  if (res && res.ok) { ui.toast('规则已删除', 'ok'); load() }
  else ui.toast((res && res.error) || '删除失败', 'error')
}

async function load() {
  loading.value = true
  const [e, r] = await Promise.all([window.obsidian.alertsList(), window.obsidian.alertsRules()])
  loading.value = false
  if (e.ok) { events.value = e.events }
  if (r.ok) { rules.value = r.rules; delConfirm.value = '' }
}

/* ── 规则模板库：一键建规则（同指标已有规则则跳过，避免重复） ── */
const OP_TXT = { '>': '>', '>=': '≥', '<': '<', '<=': '≤' }
const RULE_TEMPLATES = [
  { g: '资源面', items: [
    { type: 'cpu_percent', op: '>', threshold: 90, for_cycles: 2 },
    { type: 'heap_percent', op: '>', threshold: 90, for_cycles: 2 },
    { type: 'disk_percent', op: '>', threshold: 90, for_cycles: 1 },
    { type: 'gc_old_ratio', op: '>', threshold: 10, for_cycles: 2 }
  ] },
  { g: '服务面', items: [
    { type: 'qps_search', op: '<', threshold: 5, for_cycles: 2 },
    { type: 'threadpool_rejected_write', op: '>', threshold: 0, for_cycles: 1 },
    { type: 'threadpool_queue_search', op: '>', threshold: 50, for_cycles: 2 },
    { type: 'latency_query_ms', op: '>', threshold: 500, for_cycles: 2 },
    { type: 'breaker_max_pct', op: '>', threshold: 80, for_cycles: 2 }
  ] },
  { g: '分片健康', items: [
    { type: 'shards_unassigned', op: '>', threshold: 5, for_cycles: 1 },
    { type: 'health_status', op: '>=', threshold: 2, for_cycles: 1 }
  ] }
]
const tplOpen = ref(false)
const tplBusyId = ref('')
const tplApplied = ref(new Set())
function tplThreshold(t) {
  if (t.type === 'health_status') return ['green', 'yellow', 'red'][t.threshold] + ' 及以上'
  return `${OP_TXT[t.op] || t.op} ${t.threshold}${unitOf(t.type)}`
}
async function applyTpl(t) {
  if (tplBusyId.value) return
  if (rules.value.some((r) => r.type === t.type)) { ui.toast(`${ruleLabel(t.type)} 已有规则——如需调整请在该规则上编辑`, 'err'); return }
  tplBusyId.value = t.type
  const res = await window.obsidian.alertsRuleSave({ type: t.type, op: t.op, threshold: t.threshold, for_cycles: t.for_cycles })
  tplBusyId.value = ''
  if (res && res.ok) { ui.toast(`已创建：${ruleLabel(t.type)}`, 'ok'); tplApplied.value = new Set([...tplApplied.value, t.type]); load() }
  else ui.toast((res && res.error) || '创建失败', 'error')
}
onMounted(() => {
  load()
  window.obsidian.metricsRegistry().then((res) => {
    if (res.ok) {
      regMetrics.value = res.metrics
      const m = {}
      for (const x of res.metrics) m[x.key] = x
      regMap.value = m
    }
  }).catch(() => {})
})

const firingEvents = computed(() => events.value.filter((e) => e.state === 'firing'))
const pastEvents = computed(() => events.value.filter((e) => e.state !== 'firing'))
const enabledCount = computed(() => rules.value.filter((r) => r.enabled).length)

/* ── 历史分析：归档统计 + 按指标触发频率（基于当前归档，服务端保留最近 50 条） ── */
const histStats = computed(() => {
  const evs = pastEvents.value
  const durMs = evs.map((e) => Math.max(0, (e.ts_end || Date.now()) - e.ts_start)).filter((x) => x > 0)
  const avgMin = durMs.length ? Math.round(durMs.reduce((a, b) => a + b, 0) / durMs.length / 60000) : 0
  const maxMin = durMs.length ? Math.round(Math.max(...durMs) / 60000) : 0
  const byType = {}
  for (const e of evs) byType[e.type] = (byType[e.type] || 0) + 1
  const rows = Object.entries(byType)
    .map(([type, count]) => ({ type, count, label: ruleLabel(type) }))
    .sort((a, b) => b.count - a.count)
  const max = rows.length ? rows[0].count : 0
  const recent7 = evs.filter((e) => (e.ts_start || 0) > Date.now() - 7 * 864e5).length
  return { total: evs.length, avgMin, maxMin, rows, max, recent7 }
})

/* ── 规则 StackUnfoldPanel 岛数据（收起=序号+名称+启停环；展开=配置+编辑/删除） ── */
const supCards = computed(() => rules.value.map((r) => ({
  id: String(r.id),
  title: ruleLabel(r.type),
  enabled: !!r.enabled,
  confirmDelete: delConfirm.value === String(r.id),
  meta: [
    ['阈值', ruleThreshold(r.type)],
    ['持续周期', `${r.for_cycles} 周期`]
  ]
})))
const supExpanded = ref([])
function onSupExpanded(ids) { supExpanded.value = ids }
function onSupAction(id, action) {
  const r = rules.value.find((x) => String(x.id) === id)
  if (!r) return
  if (action === 'toggle') toggleRule(r)
  else if (action === 'edit') openEdit(r)
  else if (action === 'delete') delRule(r)
}

/* Notification Stack：只通知【会话内新增】的 FIRING（存量 FIRING 由英雄横幅承载，
   不做历史轰炸）；上限 4 条，超出保留最新。 */
const dismissed = ref(new Set())
const seenFiring = ref(null)   // null=baseline 未建立；建立后为已见 id Set
const notifyIds = ref(new Set())
watch(firingEvents, (list) => {
  const ids = new Set(list.map((e) => e.id))
  if (seenFiring.value === null) { seenFiring.value = ids; return }
  for (const e of list) {
    if (!seenFiring.value.has(e.id)) notifyIds.value = new Set([...notifyIds.value, e.id])
  }
  seenFiring.value = ids
})
const nsItems = computed(() => firingEvents.value
  .filter((e) => notifyIds.value.has(e.id) && !dismissed.value.has(e.id))
  .slice(-4)
  .map((e) => ({ id: e.id, tone: 'err', title: ruleLabel(e.type), meta: `FIRING · 自 ${fmtTs(e.ts_start)} · ${ruleThreshold(e.type)}` })))
function dismissNote(id) {
  dismissed.value = new Set([...dismissed.value, id])
  notifyIds.value = new Set([...notifyIds.value].filter((x) => x !== id))
}

function fmtTs(t) { return t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '' }
function dur(ev) {
  const end = ev.ts_end || Date.now()
  const m = Math.max(1, Math.round((end - ev.ts_start) / 60000))
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} 分钟`
}
function evChips(ev) {
  try {
    const d = JSON.parse(ev.detail || '{}')
    const out = []
    if (d.cpu) out.push(`${d.cpu.node} CPU ${d.cpu.pct}%`)
    if (d.threadPools) {
      if (d.threadPools.mergeTimeS != null) out.push(`merge ${d.threadPools.mergeTimeS}s/s`)
      if (d.threadPools.qpsSearch != null) out.push(`search ${d.threadPools.qpsSearch}/s`)
    }
    if (d.unassignedPrimary) out.push(`未分配主分片 ${d.unassignedPrimary}`)
    return out
  } catch { return [] }
}
function parseDetail(ev) {
  if (!ev || !ev.detail) return null
  try { return JSON.parse(ev.detail) } catch { return null }
}

/* fire-hero 与历史行点击共用；id 经岛桥/事件对象可能是数字或字符串——统一 String 归一 */
function toggleDetail(ev) {
  const id = (typeof ev === 'string' || typeof ev === 'number') ? String(ev) : (ev && ev.id != null ? String(ev.id) : null)
  if (!id) return
  openId.value = openId.value === id ? null : id
}
async function toggleRule(r) {
  const next = !r.enabled
  const res = await window.obsidian.alertsRuleToggle({ id: r.id, enabled: next })
  if (res && res.ok) r.enabled = next
  else ui.toast(res && res.error ? `切换失败：${res.error}` : '切换失败', 'error')
}
</script>

<template>
  <div class="view-col">
    <div class="view-head">
      <div class="tb-bar">
        <button type="button" class="tb" :class="{ on: tab === 'events' }" @click="tab = 'events'">
          <svg class="ic" style="width:13px;height:13px"><use href="#i-bell"/></svg>告警事件
          <span v-if="firingEvents.length" class="tb-cnt">{{ firingEvents.length }}</span>
        </button>
        <button type="button" class="tb" :class="{ on: tab === 'history' }" @click="tab = 'history'">
          <svg class="ic" style="width:13px;height:13px"><use href="#i-clock"/></svg>历史事件
          <span v-if="pastEvents.length" class="tb-cnt mut">{{ pastEvents.length }}</span>
        </button>
        <button type="button" class="tb" :class="{ on: tab === 'rules' }" @click="tab = 'rules'">
          <svg class="ic" style="width:13px;height:13px"><use href="#i-shield"/></svg>规则配置
          <span class="tb-cnt mut">{{ enabledCount }}/{{ rules.length }}</span>
        </button>
        <span class="grow"></span>
        <button type="button" class="btn xs" :disabled="loading" @click="load">
          <svg class="ic" style="width:12px;height:12px"><use href="#i-rotate"/></svg>刷新
        </button>
      </div>
    </div>

    <div class="view-scroll">
      <!-- ── 告警事件页签：纯 FIRING，点击横幅内联展开归因详情 ── -->
      <template v-if="tab === 'events'">
        <div v-for="ev in firingEvents" :key="ev.id" class="fire-item">
          <div class="fire-hero" :class="{ open: openId === String(ev.id) }" @click="toggleDetail(ev)">
            <span class="fh-badge"><span class="fh-pulse"></span>FIRING</span>
            <div class="fh-main">
              <div class="fh-t">{{ ruleLabel(ev.type) }}</div>
              <div class="fh-meta">自 {{ fmtTs(ev.ts_start) }} 持续 {{ dur(ev) }} · {{ ruleThreshold(ev.type) }}</div>
            </div>
            <div class="fh-chips">
              <span v-for="c in evChips(ev).slice(0, 3)" :key="c" class="chip">{{ c }}</span>
            </div>
            <svg class="ic fh-arrow" :class="{ rot: openId === String(ev.id) }"><use href="#i-chev-d"/></svg>
          </div>
          <AlertDetail v-if="openId === String(ev.id)" :parsed="parseDetail(ev)" />
        </div>
        <div v-if="!firingEvents.length && !loading" class="panel-card al-empty">
          <svg class="ic"><use href="#i-check"/></svg>集群当前正常，无 FIRING 告警
        </div>
      </template>

      <!-- ── 历史事件页签：Vue 自绘行（对齐 Timeline 视觉），详情展开在点击行正下方；顶部触发频率分析 ── -->
      <template v-else-if="tab === 'history'">
        <div class="panel-card al-hist">
          <div class="panel-head"><svg><use href="#i-clock"/></svg>事件历史<span class="hint">RESOLVED 归档 · 点击行展开证据包</span></div>
          <div v-if="histStats.total" class="al-anl">
            <div class="anl-stats">
              <span class="stat"><b>{{ histStats.total }}</b>归档事件</span>
              <span class="stat"><b>{{ histStats.recent7 }}</b>近 7 天</span>
              <span class="stat"><b>{{ histStats.avgMin }}</b>平均持续(分)</span>
              <span class="stat"><b>{{ histStats.maxMin }}</b>最长(分)</span>
            </div>
            <div v-if="histStats.rows.length" class="anl-freq">
              <div class="anl-fh">触发频率（按指标 · 基于当前归档）</div>
              <div v-for="r in histStats.rows" :key="r.type" class="anl-row">
                <span class="anl-l">{{ r.label }}</span>
                <span class="anl-meter"><i :style="{ width: (histStats.max ? (r.count / histStats.max) * 100 : 0) + '%' }"></i></span>
                <span class="anl-c mono">{{ r.count }}</span>
              </div>
            </div>
          </div>
          <div v-if="loading" style="padding:16px"><EasyIsland :component="Skeleton" :island-props="{ lines: 3, height: 12, gap: 10 }" /></div>
          <template v-else>
            <template v-for="ev in pastEvents" :key="ev.id">
              <div class="hrow" :class="{ open: openId === String(ev.id) }" @click="toggleDetail(ev)">
                <span class="hdot"></span>
                <div class="hbody">
                  <div class="ht">{{ ruleLabel(ev.type) }}</div>
                  <div class="hmeta mono">{{ fmtTs(ev.ts_start) }} – {{ fmtTs(ev.ts_end) }} · 持续 {{ dur(ev) }}</div>
                  <div v-if="evChips(ev).length" class="hchips">
                    <span v-for="c in evChips(ev).slice(0, 2)" :key="c" class="chip">{{ c }}</span>
                  </div>
                </div>
                <span class="hts mono">{{ fmtTs(ev.ts_end) }}</span>
                <svg class="ic harrow"><use href="#i-chev-d"/></svg>
              </div>
              <AlertDetail v-if="openId === String(ev.id)" :parsed="parseDetail(ev)" class="hdetail" />
            </template>
            <div v-if="!pastEvents.length" style="padding:22px 16px; color:var(--fg3); font-size:12.5px">
              暂无归档事件——告警恢复后这里会保留 RESOLVED 记录。
            </div>
          </template>
        </div>
      </template>

      <!-- ── 规则配置页签：StackUnfoldPanel 岛（收起=序号+名称+启停环；展开=配置+编辑/删除）+ 模板库抽屉 ── -->
      <template v-else>
        <div class="panel-card">
          <div class="panel-head rt-head">
            <svg><use href="#i-shield"/></svg>告警规则
            <span class="hint">{{ enabledCount }}/{{ rules.length }} 启用</span>
            <span class="grow"></span>
            <EasyIsland :component="EuButton" :island-props="{ variant: 'ghost', size: 'xs', children: '从模板新建', onClick: () => (tplOpen = !tplOpen) }" />
            <EasyIsland :component="EuButton" :island-props="{ variant: 'primary', size: 'xs', children: '+ 新建规则', onClick: () => openEdit(null) }" />
          </div>
          <div v-if="tplOpen" class="tpl-drawer">
            <div v-for="g in RULE_TEMPLATES" :key="g.g" class="tpl-group">
              <div class="tpl-g-h">{{ g.g }}</div>
              <div v-for="t in g.items" :key="t.type" class="tpl-row" @click="applyTpl(t)">
                <span class="tpl-nm">{{ ruleLabel(t.type) }}</span>
                <span class="mono tpl-th">{{ tplThreshold(t) }} · {{ t.for_cycles }} 周期</span>
                <span class="grow"></span>
                <span class="cnt" :class="{ done: rules.some((r) => r.type === t.type) }">{{ rules.some((r) => r.type === t.type) ? '已存在' : (tplBusyId === t.type ? '创建中…' : '点击创建') }}</span>
              </div>
            </div>
          </div>
          <div v-if="loading" style="padding:16px"><EasyIsland :component="Skeleton" :island-props="{ lines: 3, height: 12, gap: 10 }" /></div>
          <template v-else-if="rules.length">
            <div style="padding:12px 14px 14px">
              <EasyIsland :component="EuSup" :island-props="{ cards: supCards, expandedIds: supExpanded, onExpandedChange: onSupExpanded, onCardAction: onSupAction }" />
            </div>
          </template>
          <div v-else style="padding:22px 16px; color:var(--fg3); font-size:12.5px">
            暂无告警规则——从右上「新建规则」开始，选择指标并设定阈值与持续周期。
          </div>
        </div>
      </template>

      <!-- M2 规则编辑抽屉（idx-sheet 模式；Combobox 组件默认样式不自绘） -->
      <div class="idx-sheet-mask" v-if="editOpen" @click.self="editOpen = false">
        <div class="idx-sheet al-sheet">
          <div class="idx-sheet-h">
            <svg class="ic" style="width:15px;height:15px;color:var(--accent)"><use href="#i-shield"/></svg>
            <span class="idx-sheet-nm">{{ editRule && editRule.id ? '编辑规则' : '新建规则' }}</span>
          </div>
          <div class="idx-sheet-b" v-if="editRule">
            <div class="field"><label>指标</label>
              <EasyIsland :component="EuCombobox" :island-props="{ gid: 'al-metric', value: editRule.type, options: regMetrics.map((m) => ({ value: m.key, label: m.label })), placeholder: '选择指标…', width: '100%', onValueChange: (v) => { editRule.type = v; onMetricPick() } }" />
            </div>
            <div class="al-row3">
              <div class="field" style="flex:1"><label>条件</label>
                <EasyIsland :component="EuCombobox" :island-props="{ gid: 'al-op', value: editRule.op, options: OP_OPTS, searchable: false, width: '100%', onValueChange: (v) => (editRule.op = v) }" />
              </div>
              <div class="field" style="flex:1"><label>阈值</label>
                <input type="number" step="any" v-model.number="editRule.threshold" style="width:100%">
              </div>
              <div class="field" style="flex:1"><label>持续周期</label>
                <EasyIsland :component="EuCombobox" :island-props="{ gid: 'al-cycle', value: String(editRule.for_cycles), options: CYCLE_OPTS, searchable: false, width: '100%', onValueChange: (v) => (editRule.for_cycles = Number(v)) }" />
              </div>
            </div>
            <div v-if="editRule.type === 'health_status'" class="hint-line">health 口径：0=green 1=yellow 2=red（≥1 即黄/红告警）</div>
            <div v-if="editError" class="tls-warn" style="margin:0">{{ editError }}</div>
          </div>
          <div class="idx-sheet-f">
            <span class="grow"></span>
            <EasyIsland :component="EuButton" :island-props="{ variant: 'ghost', size: 'xs', children: '取消', onClick: () => (editOpen = false) }" />
            <EasyIsland :component="EuButton" :island-props="{ variant: 'primary', size: 'xs', children: '保存规则', disabled: !editRule || !editRule.type || editRule.threshold == null, onClick: saveRule }" />
          </div>
        </div>
      </div>
      <!-- Notification Stack：FIRING 右上堆栈通知（可关闭，本会话隐藏） -->
      <Teleport to="body">
        <EasyIsland :component="NotificationStack" :island-props="{ items: nsItems, onDismiss: dismissNote }" />
      </Teleport>
    </div>
  </div>
</template>

<style scoped>
/* ── Tab 条：事件 / 历史 / 规则 三页签，徽标常驻（FIRING 数 / 归档数 / 启用数） ── */
.tb-bar{display:flex; align-items:center; gap:4px}
.tb{border:none; background:transparent; font:inherit; font-size:13px; font-weight:600; color:var(--fg3);
  padding:9px 14px; cursor:pointer; border-bottom:2px solid transparent;
  display:inline-flex; align-items:center; gap:7px; transition:color 130ms, border-color 130ms}
.tb:hover{color:var(--fg2)}
.tb.on{color:var(--accent); border-bottom-color:var(--accent)}
.tb .ic{flex:none}
.tb-cnt{font-size:10.5px; font-weight:700; background:var(--red); color:#fff; border-radius:99px; padding:1px 6px; line-height:1.5}
.tb-cnt.mut{background:var(--raised); color:var(--fg2); font-weight:600}

/* 事件页安静空态 */
.al-empty{margin-top:12px; display:flex; align-items:center; gap:9px; padding:20px 18px; color:var(--fg2); font-size:13px}
.al-empty .ic{width:16px; height:16px; color:var(--green); flex:none}

/* 历史页与规则页容器间距（对齐 ob-toolbar 12px 节奏） */
.al-hist{margin-top:12px}
.fire-item:first-child .fire-hero{margin-top:12px}

/* ── 历史行（Vue 自绘，视觉对齐 Timeline）——详情展开在点击行正下方 ── */
.hrow{display:flex; align-items:flex-start; gap:12px; padding:12px 16px; border-bottom:1px solid var(--border); cursor:pointer}
.hrow:hover{background:var(--hoverbg)}
.hrow.open{background:var(--accent-soft)}
.hdot{flex:none; width:9px; height:9px; border-radius:50%; background:var(--green); margin-top:5px; box-shadow:0 0 0 3px rgba(18,133,92,.15)}
.hbody{min-width:0; flex:1}
.ht{font-size:12.5px; font-weight:650; color:var(--fg)}
.hmeta{font-size:11.5px; color:var(--fg3); margin-top:3px}
.hchips{display:flex; gap:6px; margin-top:7px; flex-wrap:wrap}
.hts{flex:none; font-size:11.5px; color:var(--fg3); margin-top:2px}
.harrow{flex:none; width:14px; height:14px; color:var(--fg3); margin-top:3px; transition:transform 150ms}
.hrow.open .harrow{transform:rotate(180deg)}
.hdetail{margin:0 16px 12px 37px}

/* 规则页签头部 */
.rt-head{padding-right:10px}

/* 规则模板库抽屉 */
.tpl-drawer{margin:0 14px 14px; border:1px solid var(--border); border-radius:10px; background:var(--panel);
  max-height:300px; overflow-y:auto; padding:4px 8px}
.tpl-g-h{font-size:11px; color:var(--fg3); padding:9px 8px 3px; letter-spacing:.4px}
.tpl-row{display:flex; align-items:center; gap:10px; padding:7px 8px; border-radius:8px; cursor:pointer; font-size:12px}
.tpl-row:hover{background:var(--hoverbg)}
.tpl-nm{color:var(--fg); font-weight:600; flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.tpl-th{color:var(--fg2); flex:none; font-size:11.5px}
.tpl-row .cnt{font-size:11px; color:var(--accent); flex:none}
.tpl-row .cnt.done{color:var(--fg3)}

/* 历史分析面板 */
.al-anl{padding:14px 16px 4px; border-bottom:1px solid var(--border)}
.anl-stats{display:flex; gap:22px; font-size:12px; color:var(--fg2); flex-wrap:wrap}
.anl-stats .stat b{font-size:16px; font-weight:700; color:var(--fg); margin-right:6px; font-family:var(--x-mono, ui-monospace, monospace)}
.anl-freq{margin-top:14px}
.anl-fh{font-size:11px; color:var(--fg3); padding-bottom:6px; letter-spacing:.4px}
.anl-row{display:flex; align-items:center; gap:10px; padding:4px 0; font-size:12px}
.anl-l{width:240px; flex:none; color:var(--fg2); overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.anl-meter{flex:1; height:8px; border-radius:5px; background:var(--panel); overflow:hidden; display:block}
.anl-meter i{display:block; height:100%; background:var(--accent); border-radius:5px}
.anl-c{width:32px; text-align:right; color:var(--fg); flex:none}

/* 规则编辑抽屉（idx-sheet 模式）——Combobox 恢复组件默认样式（不自绘）；
   仅阈值 input 对齐 combobox trigger 高度（31px） */
.al-sheet{width:min(500px, 92vw)}
.al-row3{display:flex; gap:9px}
.al-row3 .field{margin-bottom:0}
.al-sheet .field input[type=number]{height:31px; padding:0 11px; font-size:12.5px; display:flex; align-items:center}
.al-sheet input[type=number]::-webkit-outer-spin-button,
.al-sheet input[type=number]::-webkit-inner-spin-button{-webkit-appearance:none; margin:0}
.hint-line{font-size:11.5px; color:var(--fg3)}
</style>
