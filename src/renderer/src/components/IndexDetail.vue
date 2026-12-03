<script setup>
import { ref, computed, reactive, watch, onMounted, onBeforeUnmount } from 'vue'
import Modal from './Modal.vue'
import EasyIsland from './EasyIsland.vue'
import { Button as EuButton, Tabs as EuTabs, SegmentedControl as EuSeg, Skeleton as EuSkeleton, Combobox as EuCombobox } from '../../../easyui/index.js'
import { useClusterStore } from '../stores/cluster.js'
import { useUiStore } from '../stores/ui.js'

/**
 * 索引详情 Sheet 抽屉：右侧 Sheet（行点开，不遮列表）——
 * 头=索引名+状态+健康；体=四页签（easyui Tabs 岛）。
 * Shards 页签=概要+分片矩阵（SegmentedControl 岛切按节点/按分片序；未分配格 → explain）；
 * Mapping/Settings/Stats 三页签结构化渲染（fd-bh 分区语言），JSON 不再展示、每页签一键复制全量原文；
 * Settings 页签查看/编辑双态（DYNAMIC 原位改值 → 脏条 footer → diff 确认 PUT），添加字段归位 Mapping 页签。
 * 动作按钮全部为 easyui Button 岛；页签加载态为 Skeleton 岛；数据 props 进、事件回调出，岛无状态。
 */
const props = defineProps({
  index: { type: String, default: '' }
})
const emit = defineEmits(['close'])

const cs = useClusterStore()
const ui = useUiStore()
const row = computed(() => cs.indexRows.find((r) => r.index === props.index))
const shards = computed(() => cs.shards.filter((s) => s.index === props.index))
const byNode = computed(() => {
  const map = new Map()
  for (const s of shards.value) {
    const key = s.state === 'UNASSIGNED' ? '__unassigned__' : (s.node || '?')
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(s)
  }
  return [...map.entries()].map(([node, list]) => ({ node, list }))
    .sort((a, b) => (a.node === '__unassigned__' ? 1 : b.node === '__unassigned__' ? -1 : a.node.localeCompare(b.node)))
})
const stClass = (h) => (h === 'green' ? 'st-green' : h === 'yellow' ? 'st-yellow' : 'st-red')

const tab = ref('shards')
const TAB_KEYS = ['shards', 'mapping', 'settings', 'alias', 'stats']
const tabItems = TAB_KEYS.map((k) => ({ label: { shards: 'Shards', mapping: 'Mapping', settings: 'Settings', alias: 'Alias', stats: 'Stats' }[k] }))
const tabActive = computed(() => TAB_KEYS.indexOf(tab.value))
function onTabChange(i) { switchTab(TAB_KEYS[i]) }
const visited = reactive({ shards: true, mapping: false, settings: false, alias: false, stats: false })
const paths = { mapping: '_mapping', settings: '_settings', alias: '_alias', stats: '_stats' }

/* 打开即并行预取三个页签数据（缓存；访问过的页签才挂载 DOM） */
const cache = reactive({})
async function loadTab(t) {
  const idx = props.index
  const r = await window.obsidian.esRequest({ method: 'GET', path: `/${encodeURIComponent(idx)}/${paths[t]}` })
  if (idx !== props.index) return   // index 已切换：旧响应作废，不写入新索引的缓存
  if (r.ok) {
    cache[t].json = JSON.stringify(r.data, null, 2)
    if (t === 'mapping') cache[t].fields = parseFields(r.data)
    if (t === 'alias') cache[t].aliases = parseAliases(r.data)
    if (t === 'stats') cache[t].st = parseStats(r.data)
    cache[t].ready = true
  } else {
    cache[t].ready = true
    cache[t].error = r.error || ('HTTP ' + r.status)
  }
}
/** 解析 _mapping → 字段表（顶层 properties；text+keyword 子字段记 sub） */
function parseFields(data) {
  try {
    const props = Object.values(data)[0].mappings.properties || {}
    return Object.entries(props)
      .map(([name, p]) => ({ name, type: p.type || 'object', sub: p.fields && p.fields.keyword ? 'keyword' : null }))
      .sort((a, b) => a.name.localeCompare(b.name))
  } catch { return [] }
}
/** 解析 _alias → 别名列表（顶层索引的 aliases 键） */
function parseAliases(data) {
  try { return Object.keys((Object.values(data)[0] || {}).aliases || {}) } catch { return [] }
}
/** 解析 _stats → 结构化分区（文档/存储在 Shards 概要已有，这里聚焦运维热点） */
function parseStats(data) {
  try {
    const p = Object.values(data)[0].primaries || {}
    const g = (o, k) => (o && o[k] != null ? o[k] : null)
    return {
      q: { total: g(p.search, 'query_total'), time: g(p.search, 'query_time_in_millis'), fetch: g(p.search, 'fetch_total') },
      w: { total: g(p.indexing, 'index_total'), time: g(p.indexing, 'index_time_in_millis') },
      m: { total: g(p.merges, 'total'), time: g(p.merges, 'total_time_in_millis'), cur: g(p.merges, 'current') },
      c: { qc: g(p.query_cache, 'memory_size_in_bytes'), rc: g(p.request_cache, 'memory_size_in_bytes'), fd: g(p.fielddata, 'memory_size_in_bytes') },
      s: { count: g(p.segments, 'count'), mem: g(p.segments, 'memory_in_bytes'), tlSize: g(p.translog, 'size_in_bytes'), tlOps: g(p.translog, 'operations') }
    }
  } catch { return null }
}
/** 重拉三个页签（首次打开 + props.index 变化时重置缓存重取） */
function resetTabs() {
  for (const t of ['mapping', 'settings', 'alias', 'stats']) {
    cache[t] = { ready: false, error: '', json: '', fields: null, st: null, aliases: null }
    loadTab(t)
  }
}
resetTabs()
function switchTab(t) { tab.value = t }

watch(tab, () => {
  visited[tab.value] = true
  if (tab.value === 'stats') startRate()
})

/* 分片双视角：按节点（数据本地性）/ 按分片序（核对副本分布） */
const shardView = ref('node')
const shardRows = computed(() => [...shards.value].sort((a, b) => (Number(a.shard) - Number(b.shard)) || (a.prirep === 'p' ? -1 : 1)))

function formatBytes(b) {
  return b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB'
    : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB'
    : b >= 1024 ? (b / 1024).toFixed(1) + ' KB' : b + ' B'
}

/* Stats 速率：页签打开期间每 15s 采样累计值做差分（复用集群 QPS 的差分思路；计数回退丢弃该周期） */
const rate = ref({ q: null, w: null })
let ratePrev = null
let rateTimer = null
async function sampleRate() {
  const idx = props.index
  const r = await window.obsidian.esRequest({ method: 'GET', path: `/${encodeURIComponent(idx)}/_stats` })
  if (idx !== props.index || !r.ok) return
  const p = ((r.data[idx] || {}).primaries) || {}
  const q = p.search ? p.search.query_total : 0
  const w = p.indexing ? p.indexing.index_total : 0
  const now = Date.now()
  if (ratePrev && now > ratePrev.ts) {
    const dt = (now - ratePrev.ts) / 1000
    if (q >= ratePrev.q && w >= ratePrev.w) {
      rate.value = {
        q: Math.max(0, Math.round(((q - ratePrev.q) / dt) * 10) / 10),
        w: Math.max(0, Math.round(((w - ratePrev.w) / dt) * 10) / 10)
      }
    }
  }
  ratePrev = { q, w, ts: now }
}
function startRate() { if (!rateTimer) { sampleRate(); rateTimer = setInterval(sampleRate, 15000) } }
function stopRate() {
  if (rateTimer) { clearInterval(rateTimer); rateTimer = null }
  ratePrev = null
  rate.value = { q: null, w: null }
}
const fmtRate = (v) => (v == null ? '—' : v + '/s')
const fmtMs = (ms) => (ms == null ? '—' : ms >= 1000 ? (ms / 1000).toFixed(1) + ' s' : ms + ' ms')
const fmtNum = (n) => (n == null ? '—' : n.toLocaleString('zh-CN'))

const copied = ref('')
async function copyJson(t) {
  const c = cache[t]
  if (!c || !c.json) return
  try {
    await navigator.clipboard.writeText(c.json)
    copied.value = t
    setTimeout(() => { if (copied.value === t) copied.value = '' }, 1500)
  } catch {
    ui.toast('复制失败：剪贴板不可用', 'err')
  }
}

/* explain（未分配格点击） */
const explainOpen = ref(false)
const explainRes = ref(null)
const explainErr = ref('')
const explainSh = ref(null)
async function openExplain(s) {
  explainSh.value = s
  explainRes.value = null
  explainErr.value = ''
  explainOpen.value = true
  const r = await cs.explainShard(s)
  if (r.ok) explainRes.value = r.data
  else explainErr.value = r.error || ('HTTP ' + r.status)
}
const explainReason = computed(() => {
  const r = explainRes.value
  if (!r) return ''
  const parts = []
  if (r.unassigned_info && r.unassigned_info.reason) parts.push('原因 ' + r.unassigned_info.reason)
  for (const d of r.node_allocation_decisions || []) {
    for (const dec of d.deciders || []) if (dec.decision === 'NO') parts.push(`${d.node_name}: ${dec.explanation}`)
  }
  return parts.slice(0, 3).join(' ｜ ')
})

/* ═══ 别名管理（独立 Alias 页签）：GET/PUT/DELETE _alias，chips 即时增删 ═══ */
const newAlias = ref('')
const aliasBusy = ref(false)
async function addAlias() {
  const name = newAlias.value.trim()
  if (!name) return
  aliasBusy.value = true
  try {
    const r = await window.obsidian.esRequest({ method: 'PUT', path: `/${encodeURIComponent(props.index)}/_alias/${encodeURIComponent(name)}` })
    if (r.acknowledged !== false && r.ok) {
      newAlias.value = ''
      if (cache.alias) cache.alias.aliases = [...(cache.alias.aliases || []), name]
      ui.toast(`别名 ${name} 已添加`, 'ok')
    } else ui.toast('添加失败：' + (r.error || r.status), 'err')
  } finally { aliasBusy.value = false }
}
async function removeAlias(name) {
  aliasBusy.value = true
  try {
    const r = await window.obsidian.esRequest({ method: 'DELETE', path: `/${encodeURIComponent(props.index)}/_alias/${encodeURIComponent(name)}` })
    if (r.ok) {
      if (cache.alias) cache.alias.aliases = (cache.alias.aliases || []).filter((a) => a !== name)
      ui.toast(`别名 ${name} 已删除`, 'ok')
    } else ui.toast('删除失败：' + (r.error || r.status), 'err')
  } finally { aliasBusy.value = false }
}

/* ═══ Settings 查看态 / 编辑态（原二层配置抽屉逻辑迁入页签，抽屉退役） ═══ */
const SET_DYN = [
  { key: 'index.number_of_replicas', sec: 'R', desc: '副本即时创建，注意磁盘余量', re: /^\d+$/ },
  { key: 'index.refresh_interval', sec: 'R', desc: '大批量导入前可临时设 -1，导完恢复', re: /^(-1|\d+s)$/ },
  { key: 'index.translog.durability', sec: 'T', desc: 'async 性能更好但崩溃可能丢数据', re: /^(request|async)$/ },
  { key: 'index.max_result_window', sec: 'L', desc: '单次查询最大返回窗口', re: /^\d+$/ }
]
const SET_STATIC = [
  { key: 'index.number_of_shards', sec: 'S', desc: '创建后不可改，需 reindex 或新建索引' },
  { key: 'index.codec', sec: 'S', desc: 'best_compression 需 reindex' }
]
const SET_SECS = [
  { id: 'R', t: '副本与刷新', sub: 'PUT 即时生效' },
  { id: 'T', t: 'Translog', sub: '持久化语义' },
  { id: 'L', t: '限制', sub: '查询防护' },
  { id: 'S', t: '静态（只读）', sub: '创建时固化' }
]
const settingsForm = ref(null)   // { dyn:[{key,sec,desc,re,value,def,overridden}], stat:[...] }
const settingsEdits = ref({})    // { key: 新值 }——仅被改过的键
const setErrs = ref({})          // { key: true } 格式不合法
const editMode = ref(false)
const setSaveOpen = ref(false)
const setBusy = ref(false)
const canEdit = computed(() => (row.value ? row.value.status === 'open' : false))

/* 实际值与默认值分两次取（flat / flat+include_defaults→defaults 块），overridden=实际值显式设置过 */
async function loadSettingsForm() {
  const idx = props.index
  const [a, d] = await Promise.all([
    window.obsidian.esRequest({ method: 'GET', path: `/${encodeURIComponent(idx)}/_settings?flat_settings=true` }),
    window.obsidian.esRequest({ method: 'GET', path: `/${encodeURIComponent(idx)}/_settings?flat_settings=true&include_defaults=true` })
  ])
  if (idx !== props.index) return   // index 已切换：旧响应作废
  const act = a.ok ? ((a.data[idx] || {}).settings || {}) : {}
  const defs = d.ok ? (((d.data[idx] || {}).defaults) || ((d.data[idx] || {}).settings) || {}) : {}
  const val = (k) => (act[k] != null ? String(act[k]) : (defs[k] != null ? String(defs[k]) : null))
  settingsForm.value = {
    dyn: SET_DYN.map((f) => ({ ...f, value: val(f.key), def: defs[f.key] != null ? String(defs[f.key]) : null, overridden: act[f.key] != null })),
    stat: SET_STATIC.map((f) => ({ ...f, value: val(f.key), def: null, overridden: act[f.key] != null }))
  }
  settingsEdits.value = {}
  setErrs.value = {}
}
loadSettingsForm()

const dynOf = (secId) => ((settingsForm.value ? settingsForm.value.dyn : [])).filter((f) => f.sec === secId)
const statOf = (secId) => ((settingsForm.value ? settingsForm.value.stat : [])).filter((f) => f.sec === secId)
function onSetInput(f, v) {
  settingsEdits.value[f.key] = v
  if (f.re && !f.re.test(v)) setErrs.value[f.key] = true
  else delete setErrs.value[f.key]
}
const setDirty = computed(() => {
  if (!settingsForm.value) return []
  return settingsForm.value.dyn
    .filter((f) => settingsEdits.value[f.key] !== undefined && String(settingsEdits.value[f.key]) !== f.value && !setErrs.value[f.key])
    .map((f) => ({ key: f.key, from: f.value, to: String(settingsEdits.value[f.key]) }))
})
const setHasErr = computed(() => Object.keys(setErrs.value).length > 0)
const setPut = computed(() => {
  const body = { index: {} }
  for (const d of setDirty.value) {
    const parts = d.key.split('.')
    let o = body.index
    for (let i = 1; i < parts.length - 1; i++) { o[parts[i]] = o[parts[i]] || {}; o = o[parts[i]] }
    o[parts[parts.length - 1]] = d.to
  }
  return 'PUT /' + props.index + '/_settings\n' + JSON.stringify(body, null, 2)
})
async function saveSettingsEdit() {
  setBusy.value = true
  try {
    const body = JSON.parse(setPut.value.replace(/^PUT [^\n]+\n/, ''))
    const r = await window.obsidian.esRequest({ method: 'PUT', path: `/${encodeURIComponent(props.index)}/_settings`, body: JSON.stringify(body) })
    if (r.ok) {
      setSaveOpen.value = false
      editMode.value = false
      ui.toast('索引设置已保存', 'ok')
      loadSettingsForm()
      loadTab('settings')
    } else ui.toast('保存失败：' + (r.error || r.status), 'err')
  } catch (e) {
    ui.toast('保存失败：' + e.message, 'err')
  } finally { setBusy.value = false }
}
function revertSettingsEdit() { editMode.value = false; settingsEdits.value = {}; setErrs.value = {} }

/* ═══ C3 Mapping 增量加字段（PUT _mapping 只加不改——诚实边界）；归位 Mapping 页签 ═══ */
const mfFormOpen = ref(false)
const mfName = ref('')
const mfType = ref('keyword')
const mfBusy = ref(false)
const mfErr = ref('')
const MF_TYPES = [
  { id: 'keyword', label: 'keyword（精确值/聚合/排序）' },
  { id: 'long', label: 'long（整数）' },
  { id: 'double', label: 'double（浮点）' },
  { id: 'boolean', label: 'boolean' },
  { id: 'date', label: 'date（日期）' },
  { id: 'ip', label: 'ip' },
  { id: 'text_kw', label: 'text + keyword 子字段（全文+精确）' }
]
const mfBody = computed(() => {
  const prop = mfType.value === 'text_kw'
    ? { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } }
    : { type: mfType.value }
  return 'PUT /' + props.index + '/_mapping\n' + JSON.stringify({ properties: { [mfName.value || '字段名']: prop } }, null, 2)
})
async function applyField() {
  const name = mfName.value.trim()
  if (!name || /[\\\s/?"<>*,]/.test(name) || name.startsWith('_')) { mfErr.value = '字段名不合法（不能为空/含空格或 \\ / ? " < > * , / 以 _ 开头）'; return }
  mfBusy.value = true
  mfErr.value = ''
  try {
    const body = mfBody.value.replace(/^PUT [^\n]+\n/, '')
    const r = await window.obsidian.esRequest({ method: 'PUT', path: `/${encodeURIComponent(props.index)}/_mapping`, body })
    if (r.ok) { mfName.value = ''; mfType.value = 'keyword'; ui.toast(`字段 ${name} 已添加`, 'ok'); loadTab('mapping') }
    else mfErr.value = r.error || ('HTTP ' + r.status)
  } finally { mfBusy.value = false }
}

watch(() => props.index, () => {
  editMode.value = false
  settingsEdits.value = {}
  setErrs.value = {}
  stopRate()
  resetTabs()
  loadSettingsForm()
  if (visited.stats) startRate()
})
/* 审计 P2：Esc 关抽屉——二层弹层（保存确认/字段表单）开着时先关二层，否则关抽屉 */
const onDrawerEsc = (e) => {
  if (e.key !== 'Escape') return
  if (setSaveOpen.value) { setSaveOpen.value = false; return }
  if (mfFormOpen.value) { mfFormOpen.value = false; return }
  emit('close')
}
onMounted(() => window.addEventListener('keydown', onDrawerEsc))
onBeforeUnmount(() => window.removeEventListener('keydown', onDrawerEsc))
onBeforeUnmount(stopRate)
</script>

<template>
  <Teleport to="body">
  <Transition name="sheet" appear>
  <div class="idx-sheet-mask" @click.self="emit('close')">
    <div class="idx-sheet">
      <div class="idx-sheet-h">
        <span class="idx-sheet-nm mono">{{ index }}</span>
        <span class="pill" :class="row && row.status === 'open' ? 'open' : 'close'">{{ row ? row.status : '?' }}</span>
        <span class="dot on" :class="row ? stClass(row.health) : 'g'" style="width:9px;height:9px"></span>
        <span style="flex:1"></span>
        <EasyIsland :component="EuButton" :island-props="{ variant: 'ghost', size: 'xs', children: '✕', onClick: () => emit('close') }" />
      </div>
      <EasyIsland class="idx-tabs-host" :component="EuTabs" :island-props="{ items: tabItems, active: tabActive, onChange: onTabChange }" />
      <div class="idx-sheet-b">

      <!-- 分片分布：概要 + 双视角 -->
      <div v-show="tab === 'shards'" class="tab-pane">
        <div class="detail-stats">
          <div class="ds-cell"><div class="k">主分片</div><div class="v tnum">{{ row ? row.pri : '—' }}</div></div>
          <div class="ds-cell"><div class="k">副本</div><div class="v tnum">{{ row ? row.rep : '—' }}</div></div>
          <div class="ds-cell"><div class="k">文档数</div><div class="v tnum">{{ row && row.docs != null ? row.docs.toLocaleString('zh-CN') : '—' }}</div></div>
          <div class="ds-cell"><div class="k">大小</div><div class="v">{{ row ? row.size : '—' }}</div></div>
          <div class="ds-cell"><div class="k">健康</div><div class="v"><span class="dot on" :class="row ? stClass(row.health) : 'g'"></span> <span style="font-size:13px">{{ row ? row.health : '—' }}</span></div></div>
        </div>
        <div style="margin-bottom:12px">
          <EasyIsland :component="EuSeg" :island-props="{ label: '分片视角', value: shardView, options: [{ value: 'node', label: '按节点' }, { value: 'shard', label: '按分片序' }], onChange: (v) => (shardView = v) }" />
        </div>
        <div v-show="shardView === 'node'">
          <div v-if="!shards.length" style="color:var(--fg3); font-size:12.5px">暂无分片信息（索引可能刚创建，等待下一采集周期）</div>
          <div class="shard-grid">
            <div v-for="g in byNode" :key="g.node" class="shard-cell">
              <div class="node">
                <template v-if="g.node === '__unassigned__'"><span style="color:var(--yellow)">未分配</span></template>
                <template v-else><svg class="ic" style="width:12px;height:12px"><use href="#i-server"/></svg>{{ g.node }}</template>
              </div>
              <div class="chips">
                <div
                  v-for="s in g.list" :key="s.prirep + s.shard + (s.state || '')"
                  class="shard" style="min-width:56px"
                  :class="{ p: s.prirep === 'p' && s.state === 'STARTED', r: s.prirep === 'r' && s.state === 'STARTED', rel: s.state === 'RELOCATING' || s.state === 'INITIALIZING', u: s.state === 'UNASSIGNED' }"
                  :title="`${s.prirep === 'p' ? 'P' : 'R'}${s.shard} · ${s.state}${s.store ? ' · ' + s.store : ''}${s['unassigned.reason'] ? ' · ' + s['unassigned.reason'] : ''}`"
                  @click="s.state === 'UNASSIGNED' && openExplain(s)"
                >{{ (s.prirep === 'p' ? 'P' : 'R') + s.shard }}{{ s.state === 'RELOCATING' ? ' ⟳' : '' }}</div>
              </div>
            </div>
          </div>
        </div>
        <div v-show="shardView === 'shard'">
          <div v-if="!shards.length" style="color:var(--fg3); font-size:12.5px">暂无分片信息</div>
          <div v-for="s in shardRows" :key="s.prirep + s.shard" class="shard-line">
            <span class="sl mono">{{ (s.prirep === 'p' ? 'P' : 'R') + s.shard }}</span>
            <span v-if="s.state === 'UNASSIGNED'" class="shard u" style="padding:3px 12px; cursor:pointer" @click="openExplain(s)">未分配 · 点击 explain</span>
            <span v-else class="shard p" style="padding:3px 12px">{{ s.node }}<template v-if="s.state !== 'STARTED'"> · {{ s.state }}</template></span>
          </div>
        </div>
      </div>

      <!-- Mapping：字段表 + 添加字段（归位）+ 复制 JSON -->
      <div v-if="visited.mapping" v-show="tab === 'mapping'" class="tab-pane">
        <EasyIsland v-if="!cache.mapping.ready" :component="EuSkeleton" :island-props="{ lines: 4 }" />
        <div v-else-if="cache.mapping.error" class="tls-warn">{{ cache.mapping.error }}</div>
        <template v-else>
          <div class="pane-row">
            <span class="ph-info"><b>{{ cache.mapping.fields ? cache.mapping.fields.length : 0 }}</b> 个字段</span>
            <span style="flex:1"></span>
            <EasyIsland :component="EuButton" :island-props="{ variant: 'ghost', size: 'xs', children: copied === 'mapping' ? '已复制' : '复制 JSON', onClick: () => copyJson('mapping') }" />
            <EasyIsland :component="EuButton" :island-props="{ variant: 'primary', size: 'xs', children: mfFormOpen ? '收起' : '添加字段…', disabled: !canEdit, onClick: () => (mfFormOpen = !mfFormOpen) }" />
          </div>
          <div v-if="mfFormOpen" class="mf-form">
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px">
              <label class="mf-label">字段名
                <input type="text" v-model="mfName" placeholder="如 trace_id" spellcheck="false" @keydown.enter="applyField">
              </label>
              <label class="mf-label">类型
                <EasyIsland :component="EuCombobox" :island-props="{ gid: 'mf-type', value: mfType, options: MF_TYPES.map((m) => ({ value: m.id, label: m.label })), searchable: false, onValueChange: (v) => (mfType = v) }" />
              </label>
            </div>
            <pre class="json-pre" style="margin:10px 0 0">{{ mfBody }}</pre>
            <div v-if="mfErr" class="tls-warn" style="margin-top:8px">{{ mfErr }}</div>
            <div style="display:flex; justify-content:flex-end; margin-top:9px">
              <EasyIsland :component="EuButton" :island-props="{ variant: 'primary', size: 'xs', children: mfBusy ? '应用中…' : '应用字段', loading: mfBusy, disabled: !canEdit, onClick: applyField }" />
            </div>
          </div>
          <table class="ftab">
            <thead><tr><th>字段名</th><th>类型</th></tr></thead>
            <tbody>
              <tr v-for="f in cache.mapping.fields" :key="f.name">
                <td class="mono">{{ f.name }}</td>
                <td><span class="tp">{{ f.type }}</span><span v-if="f.sub" class="tp sub">· {{ f.sub }}</span></td>
              </tr>
              <tr v-if="!cache.mapping.fields || !cache.mapping.fields.length"><td colspan="2" style="color:var(--fg3)">无字段信息</td></tr>
            </tbody>
          </table>
          <div v-if="!canEdit" class="tls-warn" style="margin-top:9px">索引已关闭——添加字段不可用（open 后再试）。</div>
        </template>
      </div>

      <!-- Settings：查看态 / 编辑态 -->
      <div v-if="visited.settings" v-show="tab === 'settings'" class="tab-pane">
        <EasyIsland v-if="!cache.settings.ready || !settingsForm" :component="EuSkeleton" :island-props="{ lines: 5 }" />
        <div v-else-if="cache.settings.error" class="tls-warn">{{ cache.settings.error }}</div>
        <template v-else>
          <div class="pane-row">
            <span class="ph-info">{{ editMode ? '编辑中——修改仅本地暂存，确认 diff 后才 PUT' : '动态设置即时生效 · STATIC 项创建后不可改' }}</span>
            <span style="flex:1"></span>
            <EasyIsland :component="EuButton" :island-props="{ variant: 'ghost', size: 'xs', children: copied === 'settings' ? '已复制' : '复制 JSON', onClick: () => copyJson('settings') }" />
            <EasyIsland v-if="!editMode" :component="EuButton" :island-props="{ variant: 'primary', size: 'xs', children: '编辑', disabled: !canEdit, onClick: () => (editMode = true) }" />
          </div>
          <div v-if="!canEdit" class="tls-warn" style="margin:9px 0">索引已关闭——配置编辑不可用（open 后再试）。</div>
          <template v-for="sec in SET_SECS" :key="sec.id">
            <div class="fd-bh"><span class="sn">{{ sec.id }}</span>{{ sec.t }}<span class="dim">· {{ sec.sub }}</span></div>
            <div class="secbox">
              <div v-for="f in dynOf(sec.id)" :key="f.key" class="srow"
                :class="{ dirty: settingsEdits[f.key] !== undefined && settingsEdits[f.key] !== f.value, err: setErrs[f.key] }">
                <div class="sr-top">
                  <span class="skey mono">{{ f.key }}</span>
                  <span class="stag dyn">DYNAMIC</span>
                  <span v-if="f.overridden" class="stag ov">已覆盖</span>
                  <span v-if="settingsEdits[f.key] !== undefined && settingsEdits[f.key] !== f.value" class="stag mod">已修改</span>
                  <span v-if="setErrs[f.key]" class="stag errt">格式不合法</span>
                  <input v-if="editMode" class="sinput" :class="{ bad: setErrs[f.key] }" :value="settingsEdits[f.key] !== undefined ? settingsEdits[f.key] : f.value"
                    spellcheck="false" :aria-label="f.key" @input="onSetInput(f, $event.target.value)">
                  <span v-else class="sval mono tnum">{{ f.value != null ? f.value : '—' }}</span>
                </div>
                <div class="sr-desc">
                  <template v-if="editMode && f.def != null">默认 {{ f.def }} · </template>{{ f.desc }}
                </div>
              </div>
              <div v-for="f in statOf(sec.id)" :key="f.key" class="srow">
                <div class="sr-top">
                  <span class="skey mono">{{ f.key }}</span>
                  <span class="stag st">STATIC</span>
                  <svg class="ic" style="width:10px;height:10px;color:var(--fg3)"><use href="#i-lock"/></svg>
                  <span class="sval mono tnum staticval">{{ f.value != null ? f.value : '—' }}</span>
                </div>
                <div class="sr-desc">{{ f.desc }}</div>
              </div>
            </div>
          </template>
          <div v-if="!canEdit" class="tls-warn" style="margin-top:9px">索引已关闭——配置编辑不可用（open 后再试）。</div>
        </template>
      </div>

      <!-- Alias：独立别名页签（chips 增删 + 复制 JSON） -->
      <div v-if="visited.alias" v-show="tab === 'alias'" class="tab-pane">
        <EasyIsland v-if="!cache.alias.ready" :component="EuSkeleton" :island-props="{ lines: 3 }" />
        <div v-else-if="cache.alias.error" class="tls-warn">{{ cache.alias.error }}</div>
        <template v-else>
          <div class="pane-row">
            <span class="ph-info">别名即时生效 · GET/PUT/DELETE _alias</span>
          </div>
          <div class="secbox">
            <div class="srow">
              <div class="al-chips">
                <span v-for="a in cache.alias.aliases" :key="a" class="al mono">{{ a }}
                  <button type="button" class="al-x" :aria-label="'删除别名 ' + a" @click="removeAlias(a)">✕</button>
                </span>
                <span v-if="!cache.alias.aliases || !cache.alias.aliases.length" class="dim" style="font-size:11.5px">暂无别名</span>
              </div>
            </div>
            <div class="srow alias-add">
              <input v-model="newAlias" type="text" placeholder="添加别名，如 logs-app" spellcheck="false" @keydown.enter="addAlias">
              <EasyIsland :component="EuButton" :island-props="{ variant: 'primary', size: 'xs', children: '添加别名', loading: aliasBusy, disabled: !newAlias.trim(), onClick: addAlias }" />
            </div>
          </div>
        </template>
      </div>

      <!-- Stats：结构化分区 -->
      <div v-if="visited.stats" v-show="tab === 'stats'" class="tab-pane">
        <EasyIsland v-if="!cache.stats.ready" :component="EuSkeleton" :island-props="{ lines: 5 }" />
        <div v-else-if="cache.stats.error" class="tls-warn">{{ cache.stats.error }}</div>
        <template v-else-if="cache.stats.st">
          <div class="pane-row">
            <span class="ph-info">累计值来自 _stats · 速率按打开期间 15s 差分</span>
            <span style="flex:1"></span>
            <EasyIsland :component="EuButton" :island-props="{ variant: 'ghost', size: 'xs', children: copied === 'stats' ? '已复制' : '复制 JSON', onClick: () => copyJson('stats') }" />
          </div>
          <div class="fd-bh"><span class="sn">Q</span>查询</div>
          <div class="ikv">
            <div class="ikv-i"><span class="k">query 总数</span><span class="v mono tnum">{{ fmtNum(cache.stats.st.q.total) }}</span></div>
            <div class="ikv-i"><span class="k">query 速率</span><span class="v mono tnum" style="color:var(--data)">{{ fmtRate(rate.q) }}</span></div>
            <div class="ikv-i"><span class="k">query 耗时</span><span class="v mono tnum">{{ fmtMs(cache.stats.st.q.time) }}</span></div>
            <div class="ikv-i"><span class="k">fetch 总数</span><span class="v mono tnum">{{ fmtNum(cache.stats.st.q.fetch) }}</span></div>
          </div>
          <div class="fd-bh"><span class="sn">W</span>写入</div>
          <div class="ikv">
            <div class="ikv-i"><span class="k">index 总数</span><span class="v mono tnum">{{ fmtNum(cache.stats.st.w.total) }}</span></div>
            <div class="ikv-i"><span class="k">index 速率</span><span class="v mono tnum" style="color:var(--data)">{{ fmtRate(rate.w) }}</span></div>
            <div class="ikv-i"><span class="k">写入耗时</span><span class="v mono tnum">{{ fmtMs(cache.stats.st.w.time) }}</span></div>
          </div>
          <div class="fd-bh"><span class="sn">M</span>合并</div>
          <div class="ikv">
            <div class="ikv-i"><span class="k">次数</span><span class="v mono tnum">{{ fmtNum(cache.stats.st.m.total) }}</span></div>
            <div class="ikv-i"><span class="k">累计耗时</span><span class="v mono tnum">{{ fmtMs(cache.stats.st.m.time) }}</span></div>
            <div class="ikv-i"><span class="k">进行中</span><span class="v mono tnum">{{ fmtNum(cache.stats.st.m.cur) }}</span></div>
          </div>
          <div class="fd-bh"><span class="sn">C</span>缓存</div>
          <div class="ikv">
            <div class="ikv-i"><span class="k">query cache</span><span class="v mono tnum">{{ formatBytes(cache.stats.st.c.qc) }}</span></div>
            <div class="ikv-i"><span class="k">request cache</span><span class="v mono tnum">{{ formatBytes(cache.stats.st.c.rc) }}</span></div>
            <div class="ikv-i"><span class="k">fielddata</span><span class="v mono tnum">{{ formatBytes(cache.stats.st.c.fd) }}</span></div>
          </div>
          <div class="fd-bh"><span class="sn">S</span>段 / Translog</div>
          <div class="ikv">
            <div class="ikv-i"><span class="k">段数量</span><span class="v mono tnum">{{ fmtNum(cache.stats.st.s.count) }}</span></div>
            <div class="ikv-i"><span class="k">段内存</span><span class="v mono tnum">{{ formatBytes(cache.stats.st.s.mem) }}</span></div>
            <div class="ikv-i"><span class="k">translog 大小</span><span class="v mono tnum">{{ formatBytes(cache.stats.st.s.tlSize) }}</span></div>
            <div class="ikv-i"><span class="k">translog 操作数</span><span class="v mono tnum">{{ fmtNum(cache.stats.st.s.tlOps) }}</span></div>
          </div>
        </template>
      </div>

      </div>

      <!-- 脏值保存条：抽屉真 footer（编辑态 + Settings 页签时常驻底部） -->
      <div v-if="editMode && tab === 'settings' && cache.settings.ready && !cache.settings.error" class="cfg-dirty">
        <span class="db-txt">
          <template v-if="setDirty.length"><b>{{ setDirty.length }}</b> 项已修改<template v-if="setHasErr"> · <span style="color:var(--red)">存在格式错误</span></template></template>
          <template v-else>直接修改 DYNAMIC 项的值<template v-if="setHasErr"> · <span style="color:var(--red)">存在格式错误</span></template></template>
        </span>
        <span style="flex:1"></span>
        <EasyIsland :component="EuButton" :island-props="{ size: 'xs', children: '放弃', onClick: revertSettingsEdit }" />
        <EasyIsland :component="EuButton" :island-props="{ variant: 'primary', size: 'xs', children: '保存（PUT _settings）…', disabled: !setDirty.length || setHasErr, onClick: () => (setSaveOpen = true) }" />
      </div>
    </div>
  </div>
  </Transition>

  <!-- C3 保存索引设置确认（diff + PUT 预览） -->
  <Modal v-if="setSaveOpen" title="保存索引设置" icon="i-check" confirm-text="确认保存" :busy="setBusy" @confirm="saveSettingsEdit" @close="setSaveOpen = false">
    <template #body>
      <div style="display:flex; flex-direction:column; gap:6px; font-size:12.5px">
        <div v-for="d in setDirty" :key="d.key">
          {{ d.key }}：<span class="mono diff-old">{{ d.from == null ? '（默认值）' : d.from }}</span> → <b>{{ d.to }}</b>
        </div>
      </div>
      <div style="font-size:12px;color:var(--fg3)">动态设置，PUT 即时生效。</div>
      <pre class="json-pre">{{ setPut }}</pre>
    </template>
  </Modal>

  <!-- explain 二级弹层 -->
  <Modal v-if="explainOpen" title="未分配分片 · allocation explain" icon="i-alert" confirm-text="关闭" @confirm="explainOpen = false" @close="explainOpen = false">
    <template #body>
      <div class="mono" style="font-size:12.5px">{{ explainSh.index }} · {{ explainSh.prirep === 'p' ? 'primary' : 'replica' }}[{{ explainSh.shard }}]</div>
      <div v-if="explainErr" class="tls-warn" style="margin-top:8px">{{ explainErr }}</div>
      <div v-else style="margin-top:8px; font-size:12.5px; color:var(--fg2)">{{ explainReason || '未返回明确的分配决策说明。' }}</div>
    </template>
  </Modal>
  </Teleport>
</template>

<style scoped>
/* 三页签结构化（fd-bh 分区语言 + kv/表格） */
.pane-row{display:flex; align-items:center; gap:8px; margin-bottom:11px}
.ph-info{font-size:11.5px; color:var(--fg3)}
.ph-info b{color:var(--fg); font-size:12.5px}
.ikv{display:grid; grid-template-columns:repeat(auto-fill, minmax(140px, 1fr)); gap:7px 14px}
.ikv-i{display:flex; flex-direction:column; gap:1px}
.ikv-i .k{font-size:10.5px; color:var(--fg3)}
.ikv-i .v{font-size:13px}
.secbox{border:1px solid var(--border); border-radius:11px; overflow:hidden; background:var(--panel)}
.srow{padding:10px 13px; border-bottom:1px solid var(--border); border-left:2px solid transparent; transition:border-color .18s, background .18s}
.srow:last-child{border-bottom:none}
.srow.dirty{border-left-color:var(--accent); background:var(--accent-soft)}
.srow.err{border-left-color:var(--red)}
.sr-top{display:flex; align-items:center; gap:8px; min-height:28px}
.skey{font-size:12px; color:var(--fg2); overflow-wrap:anywhere}
.sval{margin-left:auto; font-size:13px; font-weight:650; padding:2px 4px}
.staticval{color:var(--fg3)}
.stag{font-size:9.5px; border-radius:4px; padding:0 5px; line-height:15px; flex:none}
.stag.dyn{color:var(--green); border:1px solid rgba(76,214,141,.4)}
.stag.ov{color:var(--accent); border:1px solid var(--accent)}
.stag.st{color:var(--fg3); border:1px solid var(--border)}
.stag.mod{color:var(--accent); background:var(--accent-soft); border:1px solid var(--accent); font-weight:650}
.stag.errt{color:var(--red); border:1px solid rgba(242,105,92,.5)}
.sr-desc{font-size:11px; color:var(--fg3); margin-top:4px}
/* 输入框对齐 .field input 规范：默认 border 静默，focus 才亮 accent */
.sinput{width:150px; margin-left:auto; background:var(--panel); border:1px solid var(--border); border-radius:7px;
  padding:4px 10px; color:var(--fg); font-family:var(--mono); font-size:12.5px; outline:none; transition:border-color .15s, box-shadow .15s}
.sinput:focus{border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-soft)}
.sinput.bad{border-color:var(--red); box-shadow:0 0 0 3px rgba(242,105,92,.15)}
/* 脏值 footer：主题 token，静默分隔 */
.cfg-dirty{flex:none; display:flex; align-items:center; gap:9px;
  padding:10px 16px; background:var(--panel); border-top:1px solid var(--border); animation:cfgdirty .2s ease-out}
@keyframes cfgdirty{from{opacity:0; transform:translateY(8px)}to{opacity:1; transform:none}}
.db-txt{font-size:12px; color:var(--fg2)}
.db-txt b{color:var(--accent)}
/* Tabs 岛宿主：eu-tabs 自带 border-bottom，这里只补侧距 */
.idx-tabs-host :deep(.eu-tabs){padding:0 12px}
/* 分片按分片序行 */
.shard-line{display:flex; align-items:center; gap:9px; padding:5px 0; border-bottom:1px solid var(--border)}
.shard-line .sl{width:26px; font-size:11px; color:var(--fg3); font-weight:650}
/* Mapping 字段表 + 添加字段 */
.ftab{width:100%; border-collapse:collapse; font-size:12px}
.ftab th{text-align:left; font-weight:500; color:var(--fg3); font-size:11px; padding:0 8px 6px 2px; border-bottom:1px solid var(--border)}
.ftab td{padding:6px 8px 6px 2px; border-bottom:1px solid var(--border)}
.ftab td:first-child{color:var(--fg)}
.tp{font-size:11px; padding:0 8px; border-radius:9px; background:var(--accent-soft); color:var(--accent); line-height:17px; display:inline-block}
.tp.sub{background:none; border:1px solid var(--border); color:var(--fg3); margin-left:4px}
.mf-form{border:1px solid var(--border); border-radius:11px; padding:12px; margin-bottom:12px; background:var(--panel)}
.mf-label{font-size:12px; color:var(--fg2); display:flex; flex-direction:column; gap:5px}
.mf-label input, .mf-label select{background:var(--panel); border:1px solid var(--border); border-radius:7px; padding:6px 10px; font-size:12.5px; color:var(--fg)}
/* 类型下拉 = Combobox 岛:撑满表单列 */
.mf-label .easy-island{width:100%}
.mf-label .eu-cmb{width:100%}
.alias-add{display:flex; align-items:center; gap:9px}
.alias-add input{flex:1; background:var(--panel); border:1px solid var(--border); border-radius:7px; padding:5px 10px; font-size:12px; color:var(--fg); outline:none}
.alias-add input:focus{border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-soft)}
.al-chips{display:flex; align-items:center; gap:6px; flex-wrap:wrap}
.al{font-size:11px; padding:2px 9px; border-radius:10px; background:var(--accent-soft); color:var(--accent); display:inline-flex; align-items:center; gap:5px}
.al-x{border:none; background:none; color:var(--accent); cursor:pointer; font-size:10px; padding:0; opacity:.7}
.al-x:hover{opacity:1}
.diff-old{color:var(--fg3); text-decoration:line-through}
</style>
