<script setup>
/**
 * 索引模板页 · 整页重构(原型 v1.html)
 * ① 密表 + 常驻详情面板:选中即看,免反复开关抽屉;↑↓ 键切换
 * ② 反查:输入索引名 → 接管/让位/同优先级并列警告(纯客户端;生效顺序:组合 P 降序 > 传统 order 降序)
 * ③ 模拟 _simulate_index:建前验证;来源标注由客户端归因(组合本体/组件/传统)
 * ④ Sheet 编辑:patterns 标签输入 / composed_of 勾选 / JSON 即时校验 / 从现有索引提取
 *    组件模板 CRUD 闭环(创建/编辑 _component_template)
 * ⑤ 冲突扫描:同优先级且模式重叠的组合模板 → ES 归属未定义,页内体检
 * ⑥ 删除 = Drag to Confirm
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Modal from '../components/Modal.vue'
import MenuPopover from '../components/MenuPopover.vue'
import EasyIsland from '../components/EasyIsland.vue'
import { SettleModal as EuSettle, SplitButton as EuSplit, Combobox as EuCombobox, SlidePagination as EuSlidePag } from '../../../easyui/index.js'
import { toast } from '../../../easyui/Toast.jsx'
import { useClusterStore } from '../stores/cluster.js'

/* ═══════════ 数据层 ═══════════ */
const cs = useClusterStore()
const loading = ref(false)
/** 三类模板原始数据(kind: C=组合 K=组件 L=传统),保留全量 body 供详情/编辑/模拟归因 */
const tpls = ref([])
/** 选中项;反查高亮状态由 rev 驱动 */
const sel = ref('')
/** 单一输入框:非空即筛选(名称/模式);筛不到任何模板或检出并列时进入反查态(revMode) */
const q = ref('')
const sortMode = ref('eff')
/* 审计 P3：ES 内部模板优先级 2147483647 缩写为 INT_MAX */
const fmtPri = (p) => (p === 2147483647 ? 'INT_MAX' : p)   // eff=生效优先级 | name | hits

async function load() {
  loading.value = true
  const [ct, cpt, lg] = await Promise.all([
    window.obsidian.esRequest({ method: 'GET', path: '/_index_template' }),
    window.obsidian.esRequest({ method: 'GET', path: '/_component_template' }),
    window.obsidian.esRequest({ method: 'GET', path: '/_template' })
  ])
  loading.value = false
  tpls.value = [
    ...(ct.ok && ct.data && Array.isArray(ct.data.index_templates)
      ? ct.data.index_templates.map((t) => ({
          kind: 'C', name: t.name, body: t.index_template || {},
          pats: (t.index_template && t.index_template.index_patterns) || [],
          p: t.index_template && t.index_template.priority
        }))
      : []),
    ...(cpt.ok && cpt.data
      ? Object.entries(cpt.data).map(([name, t]) => ({ kind: 'K', name, body: t, pats: [], p: null, refs: 0 }))
      : []),
    ...(lg.ok && lg.data
      ? Object.entries(lg.data).map(([name, t]) => ({ kind: 'L', name, body: t, pats: t.index_patterns || [], p: t.order }))
      : [])
  ]
  // 组件模板被引用数 = 组合模板 composed_of 计数
  tpls.value.forEach((t) => {
    if (t.kind === 'K') t.refs = tpls.value.filter((x) => x.kind === 'C' && (x.body.composed_of || []).includes(t.name)).length
  })
  if (!sel.value || !tpls.value.some((t) => t.name === sel.value)) {
    sel.value = tpls.value.length ? tpls.value[0].name : ''
  }
}
load()
/* ── 展示推导:配置摘要 / 命中索引(全量 body 直读,免额外请求) ── */
function tplSettings(t) { return t.kind === 'L' ? (t.body.settings || {}) : ((t.body.template && t.body.template.settings) || {}) }
function tplMappings(t) { return t.kind === 'L' ? (t.body.mappings || {}) : ((t.body.template && t.body.template.mappings) || {}) }
function findSetting(t, suffix) {
  // settings 可能是 {index:{...}} 嵌套形态,先拍平再按后缀匹配
  const flat = flattenObj(tplSettings(t), '', {})
  for (const [k, v] of Object.entries(flat)) {
    if (k === suffix || k === 'index.' + suffix || String(k).endsWith('.' + suffix)) return v
  }
  return null
}
function fieldCount(m) {
  if (!m || !m.properties) return 0
  return Object.keys(m.properties).reduce((n, k) => {
    const v = m.properties[k]
    if (v && v.properties) return n + fieldCount({ properties: v.properties })
    if (v && v.fields) return n + 1 + Object.keys(v.fields).length
    return n + 1
  }, 0)
}
function globToRe(p) {
  const esc = p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp('^' + esc + '$')
}
function matchedCount(name) {
  const t = tpls.value.find((x) => x.name === name)
  if (!t || t.kind === 'K' || !t.pats) return null
  return cs.indexRows.filter((r) => t.pats.some((p) => globToRe(p).test(r.index))).length
}

/* ── 主表:分组(索引模板 / 组件模板)+ 排序 ── */
const rows = computed(() => {
  const k = q.value.trim().toLowerCase()
  const hit = (t) => (t.kind === 'K' ? t.refs : matchedCount(t.name))
  const f = (t) => !k || t.name.toLowerCase().includes(k) || (t.pats || []).some((p) => p.toLowerCase().includes(k))
  const cs2 = tpls.value.filter((t) => t.kind === 'C' && f(t))
  const ls = tpls.value.filter((t) => t.kind === 'L' && f(t))
  const ks = tpls.value.filter((t) => t.kind === 'K' && f(t))
  const byName = (a, b) => a.name.localeCompare(b.name)
  const byHits = (a, b) => ((hit(b) || 0) - (hit(a) || 0)) || byName(a, b)
  if (sortMode.value === 'name') { cs2.sort(byName); ls.sort(byName); ks.sort(byName) }
  else if (sortMode.value === 'hits') {
    cs2.sort(byHits); ls.sort(byHits)
    ks.sort((a, b) => ((b.refs || 0) - (a.refs || 0)) || byName(a, b))
  } else {
    cs2.sort((a, b) => ((b.p || 0) - (a.p || 0)) || byName(a, b))
    ls.sort((a, b) => ((b.p || 0) - (a.p || 0)) || byName(a, b))
  }
  return [...cs2, ...ls, ...ks]
})
function switchSort(m) { sortMode.value = m }

/* ── 分页（客户端，与索引/数据页同款 pg-bar）：rows 为纯模板行，直接切片 ── */
const TPL_PAGE_OPTS = [{ value: '25', label: '25' }, { value: '50', label: '50' }, { value: '100', label: '100' }, { value: '200', label: '200' }]
const tplPage = ref(1)
const tplPageSize = ref(50)
const pagedRows = computed(() => rows.value.slice((tplPage.value - 1) * tplPageSize.value, tplPage.value * tplPageSize.value))
const tplMaxPage = computed(() => Math.max(1, Math.ceil(rows.value.length / tplPageSize.value)))
function setTplPageSize(n) { tplPageSize.value = n; tplPage.value = 1 }
function goTplPage(p) {
  if (!Number.isFinite(Number(p)) || p < 1 || p > tplMaxPage.value) return
  tplPage.value = p
  const el = document.querySelector('.tpl-mdl')
  if (el) el.scrollTop = 0
}
/* 筛选/排序变化时页码越界收敛 */
watch(() => rows.value.length, (n) => { if (tplPage.value > tplMaxPage.value) tplPage.value = tplMaxPage.value })
function pick(name) { sel.value = name }
/* ── 反查(纯客户端):输入文本 → 接管/让位/同优先级并列;筛不到或并列时进入反查态 ── */
const rev = computed(() => {
  const term = q.value.trim()
  if (!term) return null
  const cands = tpls.value.filter((t) => t.kind === 'C' && (t.pats || []).some((p) => globToRe(p).test(term)))
    .sort((a, b) => ((b.p || 0) - (a.p || 0)))
  const legacy = tpls.value.filter((t) => t.kind === 'L' && (t.pats || []).some((p) => globToRe(p).test(term)))
    .sort((a, b) => ((b.p || 0) - (a.p || 0)))
  const top = cands.filter((t) => t.p === (cands[0] && cands[0].p))
  if (top.length > 1) return { kind: 'tie', tie: top, lose: legacy }
  const winner = cands[0] || legacy[0]
  if (!winner) return { kind: 'none' }
  const lose = (cands.length && winner.kind === 'C' ? cands.slice(1) : []).concat(legacy.filter((l) => l !== winner))
  return { kind: 'ok', winner, lose }
})
const revMode = computed(() => Boolean(q.value.trim()) && (rows.value.length === 0 || (rev.value && rev.value.kind === 'tie')))
function qEnter() {
  if (rev.value && rev.value.kind === 'ok' && revMode.value) { sel.value = rev.value.winner.name; return }
  const first = rows.value.find((r) => !r.grp)
  if (first) sel.value = first.name
}
/* ── 行状态类:sel / rev-win / lose / dimrow / tie ── */
const tieFlash = ref([])
let tieTimer = null
function rowCls(t) {
  let c = 'trow'
  if (revMode.value && rev.value) {
    if (rev.value.kind === 'tie') c = rev.value.tie.some((x) => x.name === t.name) ? c + ' tie' : c + ' dimrow'
    else if (rev.value.kind === 'ok') {
      if (rev.value.winner.name === t.name) c += ' rev-win'
      else if (rev.value.lose.some((x) => x.name === t.name)) c += ' lose'
      else c += ' dimrow'
    } else c += ' dimrow'
  }
  if (tieFlash.value.includes(t.name)) c += ' tie'
  if (t.name === sel.value) c += ' sel'
  return c
}
/* ── 冲突扫描:同 P 且模式重叠的组合模板 ── */
const confShow = ref(false)
const conflictList = computed(() => {
  const arr = tpls.value.filter((t) => t.kind === 'C')
  const out = []
  for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
    const a = arr[i], b = arr[j]
    if (a.p == null || a.p !== b.p) continue
    const pat = a.pats.find((pa) => b.pats.some((pb) => globToRe(pa).test(pb) || globToRe(pb).test(pa)))
    if (pat) out.push({ p: a.p, a: a.name, b: b.name, pat })
  }
  return out
})
function confLocate(c) {
  sel.value = c.a
  tieFlash.value = [c.a, c.b]
  if (tieTimer) clearTimeout(tieTimer)
  tieTimer = setTimeout(() => { tieFlash.value = [] }, 2500)
}

/* ── 详情面板:即点即看;命中索引 chip 点击 → 一键模拟 ── */
const detail = computed(() => tpls.value.find((x) => x.name === sel.value) || null)
const sum = computed(() => {
  const t = detail.value
  if (!t) return null
  return { shards: findSetting(t, 'number_of_shards'), replicas: findSetting(t, 'number_of_replicas'), refresh: findSetting(t, 'refresh_interval'), fields: fieldCount(tplMappings(t)) }
})
const matchedIndices = computed(() => {
  const t = detail.value
  if (!t || t.kind === 'K') return []
  return cs.indexRows.filter((r) => t.pats.some((p) => globToRe(p).test(r.index))).map((r) => ({ index: r.index, docs: r.docs }))
})
function jump(name) { if (tpls.value.some((x) => x.name === name)) sel.value = name }
/* 详情操作:收进 ⋯ 菜单(索引页行菜单同款),标题行只留单钮保持聚焦 */
const dtMenuItems = computed(() => {
  const t = detail.value
  if (!t) return []
  const items = []
  if (t.kind !== 'K') items.push({ id: 'sim', label: '模拟', icon: 'i-zap' })
  items.push({ id: 'json', label: '查看 JSON', icon: 'i-tag' })
  if (t.kind !== 'L') items.push({ id: 'edit', label: '编辑', icon: 'i-edit' })
  items.push({ id: 'del', label: '删除', icon: 'i-trash', danger: true })
  return items
})
function onDtMenu(id) {
  if (id === 'sim') openSim()
  else if (id === 'json') viewJson()
  else if (id === 'edit') openEdit(sel.value)
  else if (id === 'del') beginDelete()
}
const refsOf = computed(() => detail.value ? tpls.value.filter((x) => x.kind === 'C' && (x.body.composed_of || []).includes(detail.value.name)) : [])
const chainOf = computed(() => detail.value && detail.value.kind === 'C' ? (detail.value.body.composed_of || []) : [])
const matchedIdxShown = computed(() => matchedIndices.value.slice(0, 8))
const compAlive = (n) => tpls.value.some((x) => x.kind === 'K' && x.name === n)
function hitOf(t) { return t.kind === 'K' ? '↩ ' + t.refs : matchedCount(t.name) }
const patInEl = ref(null)
function focusPat() { if (patInEl.value) patInEl.value.focus() }
const compsForPick = computed(() => tpls.value.filter((x) => x.kind === 'K').map((x) => ({ name: x.name, refs: x.refs })).sort((a, b) => a.name.localeCompare(b.name)))
function onCreateMenu(id) {
  if (id === 'blank') openCreate('C')
  else if (id === 'extract') { openCreate('C'); openExtract() }
}
function srcCls(src) { return src === 'body' ? 'body' : src === 'legacy' ? 'legacy' : (src && src.startsWith('comp:')) ? 'comp' : '' }

/* ── 查看 JSON(全量 body) ── */
const jsonOpen = ref(false)
const jsonTitle = ref('')
const jsonData = ref('')
const copied = ref(false)
function viewJson() {
  const t = detail.value
  if (!t) return
  jsonTitle.value = t.name
  jsonData.value = JSON.stringify(t.body, null, 2)
  jsonOpen.value = true
}
function copyJson() {
  navigator.clipboard.writeText(jsonData.value).then(
    () => { copied.value = true; setTimeout(() => { copied.value = false }, 1500) },
    () => toast('复制失败:剪贴板不可用', 'err'))
}

/* ── 删除确认 = easyui SettleModal 岛(与索引页删除同款;targets + 短语校验) ── */
const delOpen = ref(false)
const delPhrase = ref('')
const delBusy = ref(false)
const delApi = computed(() => {
  const t = detail.value
  if (!t) return ''
  return 'DELETE ' + (t.kind === 'C' ? `/_index_template/${t.name}`
    : t.kind === 'K' ? `/_component_template/${t.name}`
    : `/_template/${t.name}`)
})
const delConfirmOk = computed(() => Boolean(detail.value) && delPhrase.value.trim() === detail.value.name)
function beginDelete() { delPhrase.value = ''; delOpen.value = true }
async function doDelete() {
  const t = detail.value
  if (!t || delBusy.value) return
  delBusy.value = true
  const path = t.kind === 'C' ? `/_index_template/${encodeURIComponent(t.name)}`
    : t.kind === 'K' ? `/_component_template/${encodeURIComponent(t.name)}`
    : `/_template/${encodeURIComponent(t.name)}`
  const r = await window.obsidian.esRequest({ method: 'DELETE', path })
  delBusy.value = false
  delOpen.value = false
  if (r.ok) { toast(`模板 ${t.name} 已删除`, 'ok'); load() }
  else toast('删除失败:' + r.error, 'err')
}

/* ── 模拟:POST /_index_template/_simulate_index/{name} + 客户端来源归因 ── */
function flattenObj(o, pre, out) {
  Object.entries(o || {}).forEach(([k, v]) => {
    const key = pre ? pre + '.' + k : k
    if (v && typeof v === 'object' && !Array.isArray(v)) flattenObj(v, key, out)
    else out[key] = v
  })
  return out
}
const normKey = (k) => String(k).replace(/^index\./, '')
function flatSettingsMap(t) {
  const raw = flattenObj(tplSettings(t), '', {})
  const out = {}
  Object.entries(raw).forEach(([k, v]) => { out[normKey(k)] = v })
  return out
}
function fieldMap(m) {
  const out = {}
  const walk = (props, pre) => {
    Object.entries(props || {}).forEach(([name, def]) => {
      const key = pre ? pre + '.' + name : name
      if (def && def.properties) walk(def.properties, key)
      else out[key] = (def && def.type) || 'object'
    })
  }
  walk(m && m.properties, '')
  return out
}
function tplAliases(t) { return t.kind === 'L' ? (t.body.aliases || {}) : ((t.body.template && t.body.template.aliases) || {}) }
/** 归因层:组件按 composed_of 顺序,本体最后(后者覆盖前者,与 ES 合并规则一致) */
function simLayers(winner) {
  const layers = []
  if (winner.kind === 'C') {
    (winner.body.composed_of || []).forEach((cn) => {
      const c = tpls.value.find((x) => x.kind === 'K' && x.name === cn)
      layers.push(c
        ? { src: 'comp:' + cn, settings: flatSettingsMap(c), fields: fieldMap(tplMappings(c)), aliases: Object.keys(tplAliases(c)) }
        : { src: 'comp:' + cn + '(缺失)', settings: {}, fields: {}, aliases: [] })
    })
  }
  layers.push({ src: winner.kind === 'L' ? 'legacy' : 'body', settings: flatSettingsMap(winner), fields: fieldMap(tplMappings(winner)), aliases: Object.keys(tplAliases(winner)) })
  return layers
}
const srcLabel = (src) => !src ? 'ES 合并' : src === 'body' ? '本体' : src === 'legacy' ? '传统' : src.startsWith('comp:') ? src.slice(5) : src
function attrOf(map, layers, key) {
  let src = null
  layers.forEach((l) => { if (key in l.settings || key in l.fields || l.aliases.includes(key)) src = l.src })
  return src
}
/* ── 模拟 sheet 状态 ── */
const simOpen = ref(false)
const simName = ref('')
const simBusy = ref(false)
const simErr = ref('')
const simResult = ref(null)   // {kind:'ok'|'tie'|'none', winner, tie, lose, settings:[{k,v,src}], fields:[{f,t,src}], aliases:[{a,src}]}
function openSim(preset) {
  const d = detail.value
  simName.value = preset || (d && d.pats && d.pats.length && d.pats[0] !== '*'
    ? d.pats[0].replace(/\*+$/, '') + '-' + String(Date.now()).slice(-6)
    : 'tpl-sim-' + String(Date.now()).slice(-6))
  simResult.value = null
  simErr.value = ''
  simOpen.value = true
}
function closeSim() { simOpen.value = false }
async function runSim() {
  const name = simName.value.trim()
  if (!name || simBusy.value) return
  simBusy.value = true
  simErr.value = ''
  try {
    // ① 客户端先解析胜者/并列(头部信息 + 归因依据)
    const cands = tpls.value.filter((t) => t.kind === 'C' && (t.pats || []).some((p) => globToRe(p).test(name))).sort((a, b) => ((b.p || 0) - (a.p || 0)))
    const legacy = tpls.value.filter((t) => t.kind === 'L' && (t.pats || []).some((p) => globToRe(p).test(name))).sort((a, b) => ((b.p || 0) - (a.p || 0)))
    const top = cands.filter((t) => t.p === (cands[0] && cands[0].p))
    const tie = top.length > 1 ? top : null
    const winner = tie ? tie[0] : (cands[0] || legacy[0] || null)
    // ② 真实 API:合并后的生效配置
    const r = await window.obsidian.esRequest({ method: 'POST', path: `/_index_template/_simulate_index/${encodeURIComponent(name)}` })
    if (!r.ok) { simErr.value = (r.error || 'HTTP ' + r.status) + '(模拟需要 ES 7.8+)'; return }
    const tpl = (r.data && r.data.template) || {}
    const layers = winner ? simLayers(winner) : []
    const rawSettings = flattenObj(tpl.settings || {}, '', {})
    const fields = fieldMap(tpl.mappings)
    simResult.value = {
      kind: tie ? 'tie' : winner ? 'ok' : 'none',
      winner, tie,
      lose: winner ? (tie ? [] : cands.slice(1).concat(legacy.filter((l) => l !== winner))) : [],
      settings: Object.entries(rawSettings).map(([k, v]) => ({ k, v, src: attrOf(null, layers, normKey(k)) })),
      fields: Object.entries(fields).map(([f, t2]) => ({ f, t: t2, src: attrOf(null, layers, f) })),
      aliases: Object.keys(tpl.aliases || {}).map((a) => ({ a, src: attrOf(null, layers, a) }))
    }
  } finally { simBusy.value = false }
}

/* ── 编辑/创建 Sheet ── */
const editOpen = ref(false)
const editBusy = ref(false)
const editErr = ref('')
const edit = ref(null)   // {kind:'C'|'K', isNew, id, name, p, pats:[], comp:[], settings, mappings}
const editKindC = computed(() => edit.value && edit.value.kind === 'C')
function openEdit(name) {
  const t = tpls.value.find((x) => x.name === name)
  if (!t || t.kind === 'L') return
  edit.value = {
    kind: t.kind, isNew: false, id: t.name, name: t.name,
    p: t.p == null ? 100 : t.p,
    pats: [...(t.pats || [])],
    comp: [...(t.body.composed_of || [])],
    settings: JSON.stringify(tplSettings(t), null, 2),
    mappings: JSON.stringify(tplMappings(t), null, 2)
  }
  editErr.value = ''
  editOpen.value = true
}
function openCreate(kind) {
  edit.value = kind === 'K'
    ? { kind: 'K', isNew: true, id: '', name: '', p: null, pats: [], comp: [], settings: '{\n  \n}', mappings: '' }
    : { kind: 'C', isNew: true, id: '', name: '', p: 100, pats: [], comp: [], settings: '{\n  "number_of_shards": 1\n}', mappings: '' }
  editErr.value = ''
  editOpen.value = true
}
function closeEdit() { if (!editBusy.value) editOpen.value = false }
/* patterns 标签输入(回车/逗号成芯片,Backspace 删尾) */
const patIn = ref('')
function patKey(e) {
  if (e.key === 'Enter' || e.key === ',') {
    e.preventDefault()
    const v = patIn.value.trim()
    if (v && !edit.value.pats.includes(v)) { edit.value.pats.push(v); patIn.value = '' }
  } else if (e.key === 'Backspace' && !patIn.value && edit.value.pats.length) {
    edit.value.pats.pop()
  }
}
function rmPat(i) { edit.value.pats.splice(i, 1) }
function toggleComp(n) {
  const c = edit.value.comp
  const i = c.indexOf(n)
  if (i > -1) c.splice(i, 1)
  else c.push(n)
}
/* JSON 即时校验 */
function jsonState(txt) {
  if (!txt || !txt.trim()) return { ok: true, val: undefined }
  try { return { ok: true, val: JSON.parse(txt) } } catch (e) { return { ok: false, msg: String(e.message || e) } }
}
const settingsSt = computed(() => jsonState(edit.value && edit.value.settings))
const mappingsSt = computed(() => jsonState(edit.value && edit.value.mappings))
/* ── 保存(composable → _index_template;component → _component_template) ── */
async function saveTemplate() {
  const f = edit.value
  if (!f || editBusy.value) return
  const name = (f.name || '').trim()
  if (!name) { editErr.value = '模板名不能为空'; return }
  if (f.kind === 'C' && !f.pats.length) { editErr.value = '至少一个匹配模式(index_patterns)'; return }
  const s = jsonState(f.settings)
  if (!s.ok) { editErr.value = 'settings 不是合法 JSON:' + s.msg; return }
  const m = jsonState(f.mappings)
  if (!m.ok) { editErr.value = 'mappings 不是合法 JSON:' + m.msg; return }
  if (f.isNew && tpls.value.some((x) => x.name === name)) { editErr.value = '模板名已存在'; return }
  editBusy.value = true
  editErr.value = ''
  let path, body
  if (f.kind === 'C') {
    body = { index_patterns: f.pats, template: {} }
    if (f.p != null && Number.isFinite(Number(f.p))) body.priority = Number(f.p)
    if (f.comp.length) body.composed_of = f.comp
    if (s.val) body.template.settings = s.val
    if (m.val) body.template.mappings = m.val
    path = `/_index_template/${encodeURIComponent(name)}`
  } else {
    body = { template: {} }
    if (s.val) body.template.settings = s.val
    if (m.val) body.template.mappings = m.val
    path = `/_component_template/${encodeURIComponent(name)}`
  }
  const r = await window.obsidian.esRequest({ method: 'PUT', path, body: JSON.stringify(body) })
  editBusy.value = false
  if (r.ok) {
    editOpen.value = false
    toast(`模板 ${name} 已${f.isNew ? '创建' : '保存'}`, 'ok')
    await load()
    sel.value = name
  } else editErr.value = r.error || ('HTTP ' + r.status)
}
/* ── 从现有索引提取:GET _settings/_mapping → 过滤系统键 → 预填表单 ── */
const pickOpen = ref(false)
const pickKw = ref('')
const pickBusy = ref(false)
const pickList = computed(() => {
  const k = pickKw.value.trim().toLowerCase()
  return cs.indexRows.filter((r) => !k || r.index.toLowerCase().includes(k)).slice(0, 30)
})
function openExtract() {
  if (!editOpen.value) return
  pickKw.value = ''
  pickOpen.value = true
}
const EXTRACT_DROP = new Set(['uuid', 'version', 'creation_date', 'provided_name', 'routing', 'resize', 'source_only', 'history', 'downsample', 'verified_before_close', 'sync_id', 'shard_path', 'data_path'])
async function doExtract(row) {
  if (pickBusy.value || !edit.value) return
  pickBusy.value = true
  const enc = encodeURIComponent(row.index)
  const [sr, mr] = await Promise.all([
    window.obsidian.esRequest({ method: 'GET', path: `/${enc}/_settings` }),
    window.obsidian.esRequest({ method: 'GET', path: `/${enc}/_mapping` })
  ])
  pickBusy.value = false
  if (!sr.ok || !mr.ok) { toast('读取索引配置失败:' + (sr.error || mr.error), 'err'); return }
  const raw = (sr.data && sr.data[row.index] && sr.data[row.index].settings) || {}
  const idxPart = raw.index || {}
  const kept = {}
  Object.entries(idxPart).forEach(([k, v]) => { if (!EXTRACT_DROP.has(k)) kept[k] = v })
  const mappings = (mr.data && mr.data[row.index] && mr.data[row.index].mappings) || {}
  edit.value.settings = JSON.stringify({ index: kept }, null, 2)
  edit.value.mappings = mappings && Object.keys(mappings).length ? JSON.stringify(mappings, null, 2) : ''
  pickOpen.value = false
  toast(`已按 ${row.index} 预填 settings/mappings(系统键已过滤)`, 'ok')
}

/* ── 键盘 ↑↓ 切换选中(输入控件聚焦时跳过) ── */
function onKey(e) {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
  e.preventDefault()
  const list = rows.value.filter((r) => !r.grp)
  if (!list.length) return
  const i = list.findIndex((r) => r.name === sel.value)
  const next = e.key === 'ArrowDown' ? Math.min(list.length - 1, i < 0 ? 0 : i + 1) : Math.max(0, i - 1)
  sel.value = list[next].name
}
/* ── 刷新:easyui SplitButton 岛(与索引页同款) ── */
const autoRefreshMs = ref(Number(localStorage.getItem('ob-tpl-auto')) || 0)
let autoTimer = null
function restartAuto() {
  if (autoTimer) clearInterval(autoTimer)
  if (autoRefreshMs.value > 0) autoTimer = setInterval(() => { if (document.visibilityState === 'visible') load() }, autoRefreshMs.value)
}
/* 刷新 = easyui SplitButton 岛(与索引页同款):主钮立即刷新,▾ 自动刷新频率 */
const REFRESH_OPTS = [
  { id: '0', label: '关' }, { id: '5000', label: '5s' }, { id: '15000', label: '15s' },
  { id: '30000', label: '30s' }, { id: '60000', label: '60s' }
]
const refreshLabel = computed(() => (autoRefreshMs.value > 0 ? `刷新 · ${autoRefreshMs.value / 1000}s` : '刷新'))
function setAutoRefresh(id) {
  const ms = Number(id)
  if (ms === autoRefreshMs.value) return
  autoRefreshMs.value = ms
  try { localStorage.setItem('ob-tpl-auto', String(ms)) } catch { /* 无痕环境忽略 */ }
  restartAuto()
}
onMounted(restartAuto)
/* 切集群/重连（cs.start() 会话序号 +1）：模板清单跟当前连接走，重载并清选中 */
const stopWatchSeq = watch(() => cs.clusterSeq, () => { sel.value = ''; load() })
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  stopWatchSeq()
  if (autoTimer) clearInterval(autoTimer)
})
</script>

<template>
<div class="view-col">
  <div class="view-head">
    <div class="ob-toolbar" style="margin-bottom:12px">
      <span class="srch tpl-q"><svg><use href="#i-zap"/></svg><input v-model="q" type="text" placeholder="按索引名或模板名筛选…" @keydown.enter="qEnter" spellcheck="false"></span>
      <span style="flex:1"></span>
      <button v-if="conflictList.length" type="button" class="tpl-conf-chip" :class="{ show: confShow }" @click="confShow = !confShow">
        <svg class="ic"><use href="#i-alert"/></svg>冲突 {{ conflictList.length }}
      </button>
      <span class="tpl-create">
        <button type="button" class="tpl-create-main" @click="openCreate('C')">
          <svg class="ic" style="width:11px;height:11px"><use href="#i-plus"/></svg>创建模板
        </button>
        <button type="button" class="tpl-create-tri" title="更多创建方式" @click="$refs.createMenu.toggle($event)">▾</button>
        <MenuPopover ref="createMenu" no-teleport :items="[
          { id: 'blank', label: '新建空白模板', icon: 'i-plus' },
          { id: 'extract', label: '从现有索引提取…', icon: 'i-layers', title: '拉取索引 settings/mappings 预填表单' }
        ]" @select="onCreateMenu" />
      </span>
      <EasyIsland :component="EuSplit" :island-props="{ label: refreshLabel, icon: '#i-rotate', activeId: String(autoRefreshMs), options: REFRESH_OPTS, onMainClick: () => load(), onOptionSelect: setAutoRefresh }" />
    </div>
    <div v-if="confShow && conflictList.length" class="tpl-banner">
      <span class="t"><svg class="ic"><use href="#i-alert"/></svg> 冲突扫描</span>
      <ul>
        <li v-for="c in conflictList" :key="c.a + '|' + c.b">
          <span class="mono">{{ c.pat }}</span> · 同为 P{{ c.p }}:<span class="mono">{{ c.a }}</span> ⚡ <span class="mono">{{ c.b }}</span>
          <button type="button" class="eb-btn eb-xs" @click="confLocate(c)">定位</button>
        </li>
      </ul>
    </div>
    <div v-if="q && rev && revMode" class="tpl-strip" :class="{ warn: rev.kind === 'tie' || rev.kind === 'none' }">
      <span class="q mono">{{ q.trim() }}</span> →
      <template v-if="rev.kind === 'ok'">
        <span class="win">接管 {{ rev.winner.name }} ({{ rev.winner.kind === 'C' ? 'P' : 'O' }}{{ rev.winner.p }})</span>
        <span class="lose">{{ rev.lose.length ? '让位:' + rev.lose.map((l) => l.name + ' (' + (l.kind === 'C' ? 'P' : 'O') + l.p + ')').join('、') : '无竞争' }}</span>
      </template>
      <template v-else-if="rev.kind === 'tie'">
        <span class="tie">⚠ {{ rev.tie.map((t) => t.name).join(' 与 ') }} 同为 P{{ rev.tie[0].p }} 且都匹配 —— 归属未定义</span>
      </template>
      <template v-else><span class="lose">没有任何模板匹配,将使用 ES 默认设置</span></template>
      <button type="button" class="x" @click="q = ''">✕</button>
    </div>
  </div>
  <div class="tpl-md">
    <div class="tpl-mdl">
      <div v-if="loading" class="tpl-skl">
        <div v-for="i in 8" :key="i" class="eu-skel" :style="{ height: '13px', width: (44 + (i * 17) % 38) + '%', marginBottom: '12px' }"></div>
      </div>
      <div v-else-if="!rows.length" class="tpl-empty">没有匹配的模板</div>
      <table v-else class="ob-table tpl-tbl">
        <thead><tr>
          <th class="sortable" @click="switchSort('name')">名称<span v-if="sortMode === 'name'" class="arr">▾</span></th>
          <th>类型</th>
          <th class="sortable" @click="switchSort('eff')">优先级<span v-if="sortMode === 'eff'" class="arr">▾</span></th>
          <th>匹配模式</th>
          <th class="num sortable" @click="switchSort('hits')">命中<span v-if="sortMode === 'hits'" class="arr">▾</span></th>
        </tr></thead>
        <tbody>
          <template v-for="(r, i) in pagedRows" :key="r.grp ? 'g' + i : r.name">
            <tr v-if="r.grp" class="tpl-grp">
              <td colspan="5">{{ r.label }}</td>
            </tr>
            <tr v-else :class="rowCls(r)" @click="pick(r.name)">
              <td class="mono tnm">{{ r.name }}<span v-if="revMode && rev && rev.kind === 'ok' && rev.winner.name === r.name" class="winmark">✓ 接管</span></td>
              <td><span class="ty" :class="r.kind.toLowerCase()">{{ { C: '组合', K: '组件', L: '传统' }[r.kind] }}</span></td>
              <td class="mono tpri">{{ r.kind === 'K' ? '—' : (r.kind === 'C' ? 'P' : 'O') + fmtPri(r.p) }}</td>
              <td class="mono tpat" :title="(r.pats || []).join('  ')">{{ r.kind === 'K' ? '—' : (r.pats.join('  ') || '—') }}</td>
              <td class="num thigh">{{ hitOf(r) }}</td>
            </tr>
          </template>
        </tbody>
      </table>
      <div class="pg-bar" v-if="rows.length">
        <span class="cnt">第 {{ (tplPage - 1) * tplPageSize + 1 }}–{{ Math.min(tplPage * tplPageSize, rows.length) }} 条 · 共 {{ rows.length.toLocaleString('zh-CN') }} 条</span>
        <span class="grow"></span>
        <span class="cnt">每页</span>
        <EasyIsland :component="EuCombobox" :island-props="{ gid: 'tpl-pagesize', value: String(tplPageSize), options: TPL_PAGE_OPTS, placeholder: '50', width: 86, searchable: false, onValueChange: (v) => setTplPageSize(Number(v)) }" />
        <span class="vsep"></span>
        <EasyIsland :component="EuSlidePag" :island-props="{ pageCount: tplMaxPage, page: tplPage, siblingCount: 1, showControls: true, pillId: 'tpl-page', onChange: goTplPage }" />
      </div>
    </div>
    <div class="tpl-mdr">
      <template v-if="detail">
        <div class="dt-h">
          <span class="nm mono">{{ detail.name }}</span>
          <span class="ty" :class="detail.kind.toLowerCase()">{{ { C: '组合', K: '组件', L: '传统' }[detail.kind] }}</span>
          <span v-if="detail.kind !== 'K'" class="pri mono">{{ detail.kind === 'C' ? 'P' : 'O' }}{{ fmtPri(detail.p) }}</span>
          <span v-else class="pill ok">被引 {{ detail.refs }}</span>
          <span class="sp"></span>
          <button type="button" class="eb-btn eb-xs tpl-dt-more" title="模板操作" @click="$refs.dtMenu.toggle($event)">
            <svg class="ic"><use href="#i-ellipsis"/></svg>
          </button>
          <MenuPopover ref="dtMenu" no-teleport :items="dtMenuItems" @select="onDtMenu" />
        </div>
        <div class="dt-b">
          <template v-if="detail.kind === 'K'">
            <div class="dt-sec">
              <div class="k">被以下组合模板引用</div>
              <div class="pills">
                <span v-for="x in refsOf" :key="x.name" class="pill ref mono" @click="jump(x.name)">{{ x.name }}</span>
                <span v-if="!refsOf.length" class="dt-dim">暂无引用</span>
              </div>
            </div>
          </template>
          <template v-else>
            <div class="dt-sec">
              <div class="k">匹配模式</div>
              <div class="pills">
                <span v-for="p in detail.pats" :key="p" class="pill pat mono">{{ p }}</span>
                <span v-if="!detail.pats.length" class="dt-dim">—</span>
              </div>
            </div>
            <div v-if="chainOf.length" class="dt-sec">
              <div class="k">组合链</div>
              <div class="chain">
                <span class="me mono">{{ detail.name }}</span>
                <template v-for="c in chainOf" :key="c">
                  <span class="plus">+</span>
                  <span class="pill cp mono" :class="{ dead: !compAlive(c) }" :title="compAlive(c) ? '' : '组件不存在(可能已被删除)'" @click="compAlive(c) && jump(c)">{{ c }}</span>
                </template>
              </div>
            </div>
          </template>
          <div v-if="detail.kind !== 'K'" class="dt-sec">
            <div class="k">命中现有索引 <b>{{ matchedIndices.length }}</b></div>
            <div class="pills">
              <span v-for="m in matchedIdxShown" :key="m.index" class="pill idx" @click="openSim(m.index)">{{ m.index }}</span>
              <span v-if="matchedIndices.length > 8" class="more" title="完整列表在索引页按模式过滤查看">+{{ matchedIndices.length - 8 }} 更多</span>
              <span v-if="!matchedIndices.length" class="dt-dim">当前没有匹配的索引。</span>
            </div>
          </div>
          <div v-if="sum" class="sum-grid">
            <div class="cell"><div class="kk">shards</div><div class="vv mono">{{ sum.shards ?? '—' }}</div></div>
            <div class="cell"><div class="kk">replicas</div><div class="vv mono">{{ sum.replicas ?? '—' }}</div></div>
            <div class="cell"><div class="kk">refresh</div><div class="vv mono">{{ sum.refresh ?? '—' }}</div></div>
            <div class="cell"><div class="kk">mapping 字段</div><div class="vv mono">{{ sum.fields ?? '—' }}</div></div>
          </div>
        </div>
      </template>
      <div v-else class="tpl-empty" style="margin:auto">在左侧选择一个模板</div>
    </div>
  </div>
  <Teleport to="body">
    <div class="idx-sheet-mask" v-if="simOpen" @click.self="closeSim">
      <div class="idx-sheet tpl-sheet">
        <div class="idx-sheet-h">
          <svg class="ic" style="color:var(--data)"><use href="#i-zap"/></svg>
          <span class="idx-sheet-nm">模拟{{ detail ? ' · ' + detail.name : '' }}</span>
          <span style="flex:1"></span>
          <button type="button" class="eb-btn eb-xs" @click="closeSim">✕</button>
        </div>
        <div class="idx-sheet-b">
          <div class="f-lbl">模拟索引名
            <span class="sim-run">
              <input class="f-in mono" v-model="simName" @keydown.enter="runSim" spellcheck="false">
              <button type="button" class="eb-btn eb-xs eb-primary" :disabled="simBusy" @click="runSim"><svg class="ic"><use href="#i-play"/></svg>{{ simBusy ? '模拟中…' : '模拟' }}</button>
            </span>
          </div>
          <div v-if="simErr" class="tls-warn">{{ simErr }}</div>
          <template v-if="simResult">
            <div class="sim-head" :class="{ ok: simResult.kind === 'ok', tie: simResult.kind === 'tie', info: simResult.kind === 'none' }">
              <template v-if="simResult.kind === 'ok'">
                <span class="ok-t">✓ 接管</span>
                <span class="who mono">{{ simResult.winner.name }}</span>
                <span class="dim-t">({{ simResult.winner.kind === 'C' ? 'P' : 'O' }}{{ simResult.winner.p }} · {{ simResult.winner.kind === 'C' ? (simLayers(simResult.winner).length > 1 ? '组合模板 · 组件 +' + (simLayers(simResult.winner).length - 1) : '组合模板 · 无组件') : '传统模板' }}{{ simResult.lose.length ? ' · ' + simResult.lose.length + ' 个让位' : ' · 无竞争' }})</span>
              </template>
              <template v-else-if="simResult.kind === 'tie'">
                <span class="tie-t">⚠ 并列</span>
                <span>{{ simResult.tie.map((t) => t.name).join(' 与 ') }} 同为 P{{ simResult.tie[0].p }} 且都匹配 —— 归属未定义</span>
              </template>
              <template v-else><span>没有任何模板匹配 → 将使用 ES 默认设置</span></template>
            </div>
            <div class="tpl-sim-group">
            <div v-if="simResult.settings.length" class="panel-card tpl-sim-card">
              <div class="panel-head"><svg><use href="#i-settings"/></svg>Settings<span class="hint">{{ simResult.settings.length }} 项</span></div>
              <div class="tpl-sim-body">
                <table class="sim-tbl"><tbody>
                    <tr v-for="row in simResult.settings" :key="row.k">
                      <td class="sk mono">{{ row.k }}</td>
                      <td><div class="sv-line"><span class="sv mono">{{ row.v }}</span><span class="src" :class="srcCls(row.src)">{{ srcLabel(row.src) }}</span></div></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div v-if="simResult.fields.length" class="panel-card tpl-sim-card">
              <div class="panel-head"><svg><use href="#i-layers"/></svg>Mappings<span class="hint">{{ simResult.fields.length }} 个字段</span></div>
              <div class="tpl-sim-body">
                <table class="sim-tbl"><tbody>
                    <tr v-for="row in simResult.fields" :key="row.f">
                      <td class="sf mono">{{ row.f }}</td>
                      <td><div class="sv-line"><span class="st">{{ row.t }}</span><span class="src" :class="srcCls(row.src)">{{ srcLabel(row.src) }}</span></div></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div v-if="simResult.aliases.length" class="panel-card tpl-sim-card">
              <div class="panel-head"><svg><use href="#i-tag"/></svg>Aliases<span class="hint">{{ simResult.aliases.length }} 个</span></div>
              <div class="tpl-sim-body" style="padding:10px 13px">
                <div class="pills">
                  <template v-for="row in simResult.aliases" :key="row.a">
                    <span class="pill pat mono">{{ row.a }}</span>
                    <span class="src" :class="srcCls(row.src)" style="align-self:center">{{ srcLabel(row.src) }}</span>
                  </template>
                </div>
              </div>
            </div>
            </div>
          </template>
        </div>
      </div>
    </div>
  </Teleport>

  <Teleport to="body">
    <div class="idx-sheet-mask" v-if="editOpen" @click.self="closeEdit">
      <div class="idx-sheet tpl-sheet">
        <div class="idx-sheet-h">
          <svg class="ic" style="color:var(--accent)"><use href="#i-edit"/></svg>
          <span class="idx-sheet-nm">{{ edit && edit.isNew ? (editKindC ? '创建模板' : '创建组件模板') : '编辑模板 · ' + (edit && edit.id) }}</span>
          <span style="flex:1"></span>
          <button type="button" class="eb-btn eb-xs" @click="closeEdit">✕</button>
        </div>
        <div class="idx-sheet-b">
          <template v-if="edit">
            <div class="f-sec">
              <div class="f-sec-t">基础信息</div>
              <div class="f-row">
                <label class="f-lbl"><span>模板名 <b class="req">*</b></span>
                  <input class="f-in mono" v-model="edit.name" :disabled="!edit.isNew" placeholder="如 app-logs-template" spellcheck="false">
                </label>
                <label v-if="editKindC" class="f-lbl">优先级 priority
                  <input class="f-in" v-model.number="edit.p" type="number">
                </label>
              </div>
            </div>
            <div v-if="editKindC" class="f-sec">
              <div class="f-sec-t">匹配与组合</div>
              <div class="f-lbl"><span>匹配模式 index_patterns <b class="req">*</b></span>
                <div class="taged" @click="focusPat">
                  <span v-for="(p, i) in edit.pats" :key="p" class="tag mono">{{ p }}<i @click="rmPat(i)">✕</i></span>
                  <input ref="patInEl" v-model="patIn" @keydown="patKey" placeholder="logs-app-*" spellcheck="false">
                </div>
              </div>
              <div class="f-lbl">组合组件 composed_of
                <div class="cps">
                  <button v-for="c in compsForPick" :key="c.name" type="button" class="cp-t mono" :class="{ on: edit.comp.includes(c.name) }" @click="toggleComp(c.name)">
                    {{ c.name }}<span class="refs">{{ c.refs }} 引用</span>
                  </button>
                </div>
              </div>
            </div>
            <div class="f-sec">
              <div class="f-sec-t">索引配置</div>
              <label class="f-lbl">template.settings(JSON)
                <textarea class="f-in" v-model="edit.settings" rows="6" spellcheck="false" :class="{ bad: !settingsSt.ok }"></textarea>
                <div v-if="!settingsSt.ok" class="f-err">✕ {{ settingsSt.msg }}</div>
              </label>
              <label class="f-lbl">template.mappings(JSON)
                <textarea class="f-in" v-model="edit.mappings" rows="6" spellcheck="false" :class="{ bad: !mappingsSt.ok }"></textarea>
                <div v-if="!mappingsSt.ok" class="f-err">✕ {{ mappingsSt.msg }}</div>
              </label>
            </div>
            <div v-if="editErr" class="tls-warn">{{ editErr }}</div>
          </template>
        </div>
        <div class="idx-sheet-f">
          <button v-if="editKindC" type="button" class="xlink" @click="openExtract"><svg class="ic"><use href="#i-layers"/></svg>从现有索引提取…</button>
          <span style="flex:1"></span>
          <button type="button" class="eb-btn eb-xs" :disabled="editBusy" @click="closeEdit">取消</button>
          <button type="button" class="eb-btn eb-xs eb-primary" :disabled="editBusy" @click="saveTemplate">{{ editBusy ? '保存中…' : '保存模板' }}</button>
        </div>
      </div>
    </div>
  </Teleport>
  <Modal v-if="jsonOpen" wide :body-scroll="false" :title="'模板 JSON · ' + jsonTitle" icon="i-search" confirm-text="关闭" @confirm="jsonOpen = false" @close="jsonOpen = false">
    <template #body>
      <div class="json-wrap">
        <button type="button" class="copy-fab" @click="copyJson">
          <svg class="ic" style="width:11px;height:11px"><use :href="copied ? '#i-check' : '#i-tag'"/></svg>{{ copied ? '已复制' : '复制 JSON' }}
        </button>
        <pre class="json-pre">{{ jsonData }}</pre>
      </div>
    </template>
  </Modal>

  <Modal v-if="pickOpen" class="tpl-top" wide title="从现有索引提取 · 选择参照索引" icon="i-layers" confirm-text="关闭" @confirm="pickOpen = false" @close="pickOpen = false">
    <template #body>
      <span class="srch pick-srch">
        <svg><use href="#i-search"/></svg>
        <input v-model="pickKw" type="text" placeholder="按索引名筛选…" spellcheck="false">
      </span>
      <div class="pick-list">
        <div v-for="r in pickList" :key="r.index" class="pick-row" @click="doExtract(r)">
          <span class="nm mono">{{ r.index }}</span>
          <span class="ds mono">{{ r.docs == null ? '—' : r.docs.toLocaleString('zh-CN') }} docs · {{ r.size }}</span>
        </div>
        <div v-if="!pickList.length" class="dt-dim" style="padding:12px 2px">没有匹配的索引</div>
      </div>
    </template>
  </Modal>

  <!-- 删除确认(easyui SettleModal 岛,与索引页删除同款):targets + 短语校验 -->
  <EasyIsland :component="EuSettle" :island-props="{ open: delOpen, title: '删除模板', icon: '#i-trash', danger: true, description: '已存在的索引不受影响,删除只改变之后创建的匹配索引的配置。', targets: detail ? [detail.name] : [], api: delApi, warn: '请输入完整的模板名以确认:', requirePhrase: true, phrase: delPhrase, phrasePlaceholder: detail ? detail.name : '', onPhraseChange: (v) => (delPhrase = v), confirmText: '删除', busy: delBusy, confirmDisabled: !delConfirmOk, onClose: () => (delOpen = false), onConfirm: doDelete }" />
  </div>
</template>

<style scoped>
/* ═══ master-detail 主体 ═══ */
.tpl-md{flex:1; min-height:0; display:grid; grid-template-columns:minmax(0, 7fr) minmax(320px, 5fr); border-top:1px solid var(--border)}
.tpl-mdl{min-width:0; overflow-y:auto; scrollbar-width:none}
.tpl-mdl::-webkit-scrollbar{display:none}
.tpl-tbl th{position:sticky; top:0; background:var(--bg); z-index:2}
.tpl-tbl th.sortable{cursor:pointer}
.tpl-tbl th.sortable:hover{color:var(--fg2)}
.tpl-tbl .arr{font-size:9px; margin-left:3px; color:var(--accent)}
.tpl-tbl td{cursor:pointer; transition:background 130ms, opacity 200ms}
.tpl-tbl tr.tpl-grp td{cursor:default; padding:6px 14px; font-size:10.5px; letter-spacing:1px; color:var(--fg3); background:var(--hoverbg)}
.tpl-tbl .tnm{font-weight:600; font-size:12px; max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.tpl-tbl .winmark{color:var(--green); font-size:11px; margin-left:5px}
.tpl-tbl .tpri{color:var(--accent); font-weight:650}
.tpl-tbl .tpat{font-size:11px; color:var(--data); max-width:200px; overflow:hidden; text-overflow:ellipsis}
.tpl-tbl .thigh{font-weight:600; color:var(--fg); font-variant-numeric:tabular-nums}
.ty{display:inline-block; font-size:10px; border-radius:4.5px; padding:1.5px 7px; font-weight:650}
.ty.c{color:var(--data); background:rgba(76,202,193,.1)}
.ty.k{color:var(--violet); background:rgba(167,143,224,.12)}
.ty.l{color:var(--fg3); background:rgba(127,127,140,.12)}
/* 反查高亮:接管=绿圈 · 让位=微淡 · 不匹配=淡化 · 并列=红圈 */
.tpl-tbl tr.trow.rev-win{box-shadow:inset 0 0 0 1px rgba(76,214,141,.55); background:rgba(76,214,141,.07)}
.tpl-tbl tr.trow.lose{opacity:.72}
.tpl-tbl tr.trow.dimrow{opacity:.34}
.tpl-tbl tr.trow.tie{box-shadow:inset 0 0 0 1px rgba(242,105,92,.55); background:rgba(242,105,92,.07)}
.tpl-tbl tr.trow.sel{background:var(--accent-soft); box-shadow:inset 2px 0 0 var(--accent)}
.tpl-tbl tr.trow.sel td{color:var(--fg)}
.tpl-tbl tr.trow.sel.rev-win{box-shadow:inset 2px 0 0 var(--accent), inset 0 0 0 1px rgba(76,214,141,.55)}
.tpl-tbl tr.trow.sel.tie{box-shadow:inset 2px 0 0 var(--accent), inset 0 0 0 1px rgba(242,105,92,.55)}
.tpl-empty{padding:26px 16px; text-align:center; color:var(--fg3); font-size:12.5px}
.tpl-skl{padding:26px 16px}   /* 加载骨架（复用全局 .eu-skel shimmer）：模板清单拉取期间占位 */
/* ═══ 详情面板 ═══ */
.tpl-mdr{display:flex; flex-direction:column; min-width:0; border-left:1px solid var(--border); overflow-y:auto; scrollbar-width:none}
.tpl-mdr::-webkit-scrollbar{display:none}
.dt-h{display:flex; align-items:center; gap:8px; padding:12px 15px; border-bottom:1px solid var(--border); flex-wrap:wrap; position:relative}
.dt-h .sp{flex:1}
.tpl-dt-more{width:30px; justify-content:center; padding:5px 0}
.tpl-dt-more .ic{color:var(--fg2); width:15px; height:15px}
.tpl-dt-more:hover .ic{color:var(--accent)}
.dt-h .nm{font-weight:700; font-size:14px; color:var(--fg)}
.dt-h .pri{font-size:9.5px; color:var(--accent); border:1px solid var(--accent); border-radius:4px; padding:0 5px; font-weight:650}
.dt-b{padding:12px 15px; display:flex; flex-direction:column; gap:13px; flex:1}
.dt-sec .k{font-size:10.5px; letter-spacing:1px; color:var(--fg3); font-weight:650; margin-bottom:7px; display:flex; align-items:center; gap:6px}
.dt-sec .k b{color:var(--accent)}
.dt-sec .k i{font-weight:400; font-style:normal; opacity:.8}
.dt-dim{font-size:12px; color:var(--fg3)}
.pills{display:flex; gap:5px; flex-wrap:wrap; align-items:center}
.pill.pat{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace; color:var(--data); background:rgba(76,202,193,.09)}
.pill.cp{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace; color:var(--violet); background:rgba(167,143,224,.12); cursor:pointer}
.pill.cp:hover{background:rgba(167,143,224,.25)}
.pill.cp.dead{color:var(--fg3); background:rgba(127,127,140,.12); text-decoration:line-through}
.pill.idx{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace; color:var(--fg2); background:var(--raised); cursor:pointer; transition:filter 130ms}
.pill.idx:hover{filter:brightness(1.25); color:var(--fg)}
.pill.ref{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace; color:var(--data); background:rgba(76,202,193,.09); cursor:pointer}
.pill.ref:hover{filter:brightness(1.25)}
.chain{display:flex; align-items:center; gap:5px; flex-wrap:wrap; font-size:11px}
.chain .plus{color:var(--fg3)}
.chain .me{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace; color:var(--fg); background:var(--raised); border-radius:4px; padding:1px 6px; font-weight:650}
.more{font-size:11px; color:var(--data); cursor:pointer; padding:2px 8px; border-radius:5px}
.more:hover{background:var(--hoverbg)}
.sum-grid{display:grid; grid-template-columns:1fr 1fr; gap:8px}
.sum-grid{gap:7px}
.sum-grid .cell{background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:6px 10px}
.sum-grid .kk{font-size:10px; color:var(--fg3)}
.sum-grid .vv{font-size:13px; font-weight:650; font-variant-numeric:tabular-nums}
/* ═══ 工具栏附件:合并筛选框 / 创建分体钮(对齐 .rc 形态) / 冲突 chip / 横幅 / 反查条 ═══ */
.ob-toolbar .tpl-q{max-width:360px}
/* 创建分体钮:骨架对齐 .rc(统一外壳 var(--raised)+var(--border),主钮 accent 渐变,三角段 token 色) */
.tpl-create{position:relative; display:inline-flex; align-items:stretch; background:var(--raised); border:1px solid var(--border); border-radius:7px}
.tpl-create .tpl-create-main{border:none; background:linear-gradient(135deg, color-mix(in srgb, var(--accent) 78%, #fff), var(--accent)); color:#fff; font-size:11.5px; font-weight:600; padding:5px 12px; display:inline-flex; align-items:center; gap:6px; cursor:pointer; border-radius:6px 0 0 6px; font-family:inherit; transition:filter 150ms}
.tpl-create .tpl-create-main:hover{filter:brightness(1.08)}
.tpl-create .tpl-create-tri{border:none; background:transparent; color:var(--fg3); font-size:11px; padding:5px 10px 5px 9px; border-left:1px solid var(--border); border-radius:0 6px 6px 0; cursor:pointer; font-family:var(--mono); transition:color 150ms, background 150ms}
.tpl-create .tpl-create-tri:hover{color:var(--accent); background:var(--hoverbg)}
/* 提取选择器等二层弹窗:压过编辑 Sheet(z-index 90) */
.ob-mask.tpl-top{z-index:130}
/* 提取弹窗内的筛选框:脱离 .ob-toolbar 语境,自行补齐尺寸 */
.pick-srch{display:flex; align-items:center; gap:7px; background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:7px 11px; margin-bottom:10px; color:var(--fg3)}
.pick-srch:focus-within{border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-soft)}
.pick-srch svg{width:13px; height:13px; flex:none}
.pick-srch input{border:none; background:none; outline:none; font-size:12.5px; width:100%; color:var(--fg)}
/* 创建菜单项不换行 */
.tpl-create :deep(.menu-pop){min-width:200px}
.tpl-create :deep(.menu-pop .mi){white-space:nowrap}
.tpl-conf-chip{display:inline-flex; align-items:center; gap:6px; font-size:11px; border-radius:6px; padding:3px 9px; font-weight:650; cursor:pointer; color:var(--red); background:rgba(242,105,92,.1); border:1px solid rgba(242,105,92,.35)}
.tpl-conf-chip:hover, .tpl-conf-chip.show{background:rgba(242,105,92,.18)}
.tpl-banner{display:flex; align-items:flex-start; gap:10px; margin:0 0 12px; padding:10px 13px; border-radius:10px; background:rgba(242,105,92,.08); border:1px solid rgba(242,105,92,.3); font-size:12px; color:var(--fg2)}
.tpl-banner .t{color:var(--red); font-weight:650; flex:none}
.tpl-banner ul{margin:0; padding:0; list-style:none; display:flex; flex-direction:column; gap:5px}
.tpl-banner li{display:flex; align-items:center; gap:8px; flex-wrap:wrap}
.tpl-strip{display:flex; align-items:center; gap:9px; flex-wrap:wrap; margin:0 0 12px; padding:9px 13px; border-radius:10px; background:rgba(76,202,193,.07); border:1px solid rgba(76,202,193,.28); font-size:12.5px}
.tpl-strip.warn{background:rgba(242,105,92,.08); border-color:rgba(242,105,92,.3)}
.tpl-strip .q{font-weight:650; color:var(--fg)}
.tpl-strip .win{color:var(--green); font-weight:650}
.tpl-strip .lose{color:var(--fg3)}
.tpl-strip .tie{color:var(--red); font-weight:650}
.tpl-strip .x{margin-left:auto; border:none; background:none; color:var(--fg3); cursor:pointer; font-size:13px}
.tpl-strip .x:hover{color:var(--fg)}
/* ═══ Sheet(模拟/编辑共用加宽) ═══ */
.tpl-sheet{width:min(660px, 94vw)}
.f-row{display:grid; grid-template-columns:1fr 150px; gap:10px}
/* 表单分区:accent 竖条小节标题,给平铺表单建立视觉层级 */
.f-sec{display:flex; flex-direction:column; gap:12px}
.f-sec + .f-sec{margin-top:16px; padding-top:16px; border-top:1px solid var(--border)}
.f-sec-t{display:flex; align-items:center; gap:8px; font-size:11px; font-weight:650; letter-spacing:1.5px; color:var(--fg2)}
.f-sec-t::before{content:''; width:3px; height:12px; border-radius:2px; background:var(--accent)}
.f-lbl{font-size:11.5px; color:var(--fg2); display:flex; flex-direction:column; gap:5px; min-width:0; margin-bottom:12px}
.f-lbl .req{color:var(--accent)}
.f-in{background:var(--panel); border:1px solid var(--border); border-radius:8px; color:var(--fg); font-family:inherit; font-size:12px; padding:8px 10px; outline:none; width:100%; transition:border-color 150ms, box-shadow 150ms}
.f-in.mono{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace}
.f-in:focus{border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-soft)}
.f-in.bad{border-color:var(--red); box-shadow:0 0 0 3px rgba(242,105,92,.12)}
.f-in[disabled]{opacity:.55}
textarea.f-in{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace; font-size:11.5px; line-height:1.6; resize:vertical; min-height:74px}
.f-err{font-size:11px; color:var(--red); margin-top:4px}
.f-hint{font-size:10.5px; color:var(--fg3); font-weight:400}
.sim-run{display:flex; gap:8px}
.sim-run .f-in{flex:1}
.sim-head{display:flex; align-items:center; gap:9px; padding:12px 14px; border-radius:10px; font-size:12.5px; flex-wrap:wrap; margin-bottom:12px}
.sim-head.ok{background:rgba(76,214,141,.07); border:1px solid rgba(76,214,141,.3); border-left:3px solid var(--green)}
.sim-head.info{background:rgba(127,127,140,.08); border:1px solid var(--border); border-left:3px solid var(--fg3)}
.sim-head.tie{background:rgba(242,105,92,.08); border:1px solid rgba(242,105,92,.3); border-left:3px solid var(--red)}
.sim-head .who{font-weight:700; color:var(--fg); font-size:13.5px}
.sim-head .ok-t, .sim-head .tie-t{font-size:13px}
.sim-head .ok-t{color:var(--green); font-weight:650}
.sim-head .tie-t{color:var(--red); font-weight:650}
.sim-head .dim-t{color:var(--fg3)}
.src{display:inline-block; font-size:9.5px; border-radius:4px; padding:1px 6px; font-weight:650; font-family:ui-monospace,'Cascadia Mono',Consolas,monospace; white-space:nowrap}
.src.body{color:var(--accent); background:var(--accent-soft)}
.src.comp{color:var(--violet); background:rgba(167,143,224,.12)}
.src.legacy{color:var(--fg3); background:rgba(127,127,140,.14)}
.sim-tbl{width:100%; border-collapse:collapse; font-size:12px; table-layout:fixed}
.sim-tbl td{padding:6.5px 10px; border-bottom:1px solid var(--border)}
.sim-tbl tr:last-child td{border-bottom:none}
.sim-tbl td:first-child{width:46%}
.sim-tbl .sk{color:var(--fg2); overflow-wrap:break-word}
.sim-tbl .sv{color:var(--fg); font-weight:600; overflow-wrap:anywhere}
.sv-line{display:flex; align-items:center; justify-content:space-between; gap:10px}
.sv-line .src{flex:none}
.sim-tbl .sf{color:var(--data); overflow-wrap:break-word}
.sim-tbl .st{color:var(--fg3); font-size:11px}
.sim-tbl .ss{white-space:nowrap; text-align:right}
.legend{display:flex; gap:12px; align-items:center; font-size:10.5px; color:var(--fg3); flex-wrap:wrap}
.legend .src{vertical-align:-1px}
/* 模拟结果卡片:内容区限高内滚,长字段表不撑爆抽屉 */
.tpl-sim-group{display:flex; flex-direction:column; gap:10px}
.tpl-sim-card .tpl-sim-body{max-height:280px; overflow-y:auto; scrollbar-width:none}
.tpl-sim-card .tpl-sim-body::-webkit-scrollbar{display:none}
.sim-tbl tr:last-child td{border-bottom:none}
/* patterns 标签输入 */
.taged{display:flex; gap:5px; flex-wrap:wrap; padding:5px 6px; background:var(--panel); border:1px solid var(--border); border-radius:8px; cursor:text; min-height:36px}
.taged:focus-within{border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-soft)}
.taged .tag{display:inline-flex; align-items:center; gap:5px; font-size:11.5px; color:var(--data); background:rgba(76,202,193,.09); border-radius:5px; padding:2.5px 8px}
.taged .tag i{font-style:normal; cursor:pointer; color:var(--fg3); font-size:12px; line-height:1}
.taged .tag i:hover{color:var(--red)}
.taged input{flex:1; min-width:90px; border:none; background:none; outline:none; color:var(--fg); font-family:ui-monospace,'Cascadia Mono',Consolas,monospace; font-size:12px; padding:3px 2px}
/* composed_of 勾选 chips */
.cps{display:flex; gap:6px; flex-wrap:wrap}
.cps .cp-t{display:inline-flex; align-items:center; gap:6px; font-size:11.5px; border-radius:6px; padding:4px 10px; cursor:pointer; color:var(--fg3); background:rgba(127,127,140,.1); border:1px solid transparent; transition:all 140ms}
.cps .cp-t:hover{color:var(--fg2)}
.cps .cp-t.on{color:var(--violet); background:rgba(167,143,224,.14); border-color:rgba(167,143,224,.4); font-weight:650}
.cps .cp-t .refs{font-size:9.5px; opacity:.7}
/* 从现有索引提取 picker */
.pick-list{display:flex; flex-direction:column; gap:6px}
.pick-row{display:flex; align-items:center; gap:10px; padding:9px 12px; border:1px solid var(--border); border-radius:9px; cursor:pointer; transition:all 130ms}
.pick-row:hover{border-color:var(--accent); background:var(--accent-soft)}
.pick-row .nm{font-weight:650; color:var(--fg); font-size:12.5px}
.pick-row .ds{font-size:11px; color:var(--fg3); margin-left:auto}
.xlink{border:none; background:none; color:var(--data); font-size:11.5px; cursor:pointer; padding:0; display:inline-flex; gap:5px; align-items:center}
.xlink:hover{text-decoration:underline}
</style>
