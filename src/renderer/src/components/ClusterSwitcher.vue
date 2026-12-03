<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useUiStore } from '../stores/ui.js'
import { useClusterStore } from '../stores/cluster.js'
import EasyIsland from './EasyIsland.vue'
import { Button as EuButton, Combobox as EuCombobox, TextBox as EuTextBox, FormMessage as EuFormMsg } from '../../../easyui/index.js'

/**
 * 多集群切换器：壳顶栏触发，集群簿下拉。
 * - 切换 = connReconnectEntry（establish 直换当前连接；各集群观测数据按 uuid 分区并存，切换零清理）
 * - 添加 = connConnect 就地建立新连接并记入集群簿（不退出登录；失败时当前连接不受影响）
 * - 健康点 = connProbeEntry 只探不切（60s 缓存）；红态/不可达切换需确认
 * - 集群簿管理 = 改名/删除（connBookUpdate），不影响当前连接
 * - 控件全部走 easyui 岛（Button/Combobox/TextBox/FormMessage），不自绘
 * - 添加卡片只能点「取消」关闭（遮罩点击/Esc 不关，防误触丢表单）
 */
const ui = useUiStore()
const cs = useClusterStore()

const open = ref(false)
const entries = ref([])
const probe = ref({})          // id -> { status: green|yellow|red|down, at }
const busyId = ref(null)
const confirmRed = ref(null)   // 待确认的红态条目
const addOpen = ref(false)
const addForm = ref({ scheme: 'http://', host: '', authType: 'none', username: '', password: '', apiKey: '' })
const addBusy = ref(false)
const addErr = ref('')
const mgOpen = ref(false)
const renameId = ref(null)
const renameVal = ref('')
const delArm = ref(null)
const hov = ref(null)
const rootRef = ref(null)
const PROBE_TTL = 60e3

const SCHEME_OPTS = [{ value: 'http://', label: 'http://' }, { value: 'https://', label: 'https://' }]
const AUTH_OPTS = [
  { value: 'none', label: '无认证' },
  { value: 'basic', label: '用户名密码' },
  { value: 'apiKey', label: 'API Key' }
]

const currentEntry = computed(() => entries.value.find((e) => isCurrent(e)) || null)
const dotOf = (e) => {
  const p = probe.value[e.id]
  if (!p) return ''
  return p.status === 'green' ? 'g' : p.status === 'yellow' ? 'y' : 'r'
}
function isCurrent(e) {
  if (!ui.conn) return false
  if (e.clusterUuid && ui.conn.clusterUuid) return e.clusterUuid === ui.conn.clusterUuid
  return e.url === ui.conn.url
}
function authLabel(e) {
  if (e.authType === 'apiKey') return 'API Key'
  if (e.authType === 'basic' || e.authType === 'password' || e.username) return '用户名密码'
  return '无认证'
}

async function loadEntries() {
  const r = await window.obsidian.connList()
  if (r.ok) entries.value = r.entries
}
async function toggle() {
  open.value = !open.value
  if (open.value) {
    await loadEntries()
    for (const e of entries.value) probeEntry(e)
  }
}
async function probeEntry(e) {
  const c = probe.value[e.id]
  if (c && Date.now() - c.at < PROBE_TTL) return
  const r = await window.obsidian.connProbeEntry(e.id)
  probe.value = { ...probe.value, [e.id]: { status: r.ok ? (r.data.status || 'red') : 'down', at: Date.now() } }
}

function switchTo(e) {
  if (busyId.value || isCurrent(e)) return
  if (dotOf(e) === 'r' && (!confirmRed.value || confirmRed.value.id !== e.id)) { confirmRed.value = e; return }
  confirmRed.value = null
  doSwitch(e.id, e.url, e.name)
}
async function doSwitch(id, url, name) {
  busyId.value = id
  const r = await window.obsidian.connReconnectEntry(id)
  busyId.value = null
  if (!r.ok) { ui.toast(`连接失败：${r.error || ''}`, 'err'); return }
  cs.stop()
  ui.setConnected({ ...r.data, url })
  cs.start()
  open.value = false
  ui.toast(`已连接 ${r.data.clusterName || name} · 观测链路切换完成`, 'ok')
}

/* ── 添加集群：就地连接，不断开当前 ── */
function openAdd() {
  addForm.value = { scheme: 'http://', host: '', authType: 'none', username: '', password: '', apiKey: '' }
  addErr.value = ''
  addOpen.value = true
}
function onAddKey(ev) { if (ev.key === 'Enter') submitAdd() }
async function submitAdd() {
  if (addBusy.value) return
  addErr.value = ''
  const host = addForm.value.host.trim()
  if (!host) { addErr.value = '请填写主机与端口'; return }
  const url = addForm.value.scheme + host
  addBusy.value = true
  const r = await window.obsidian.connConnect({ ...addForm.value, url })
  addBusy.value = false
  if (!r.ok) { addErr.value = r.error || '连接失败'; return }
  await loadEntries()
  cs.stop()
  ui.setConnected({ ...r.data, url })
  cs.start()
  addOpen.value = false
  open.value = false
  ui.toast(`已连接 ${r.data.clusterName} · 已记入集群簿`, 'ok')
}

/* ── 集群簿管理 ── */
function startRename(e) { renameId.value = e.id; renameVal.value = e.name || '' }
async function saveRename(e) {
  const r = await window.obsidian.connBookUpdate(e.id, { name: renameVal.value })
  if (r.ok) { entries.value = r.entries; renameId.value = null }
  else ui.toast(r.error || '改名失败', 'err')
}
async function delEntry(e) {
  if (delArm.value !== e.id) { delArm.value = e.id; return }
  const r = await window.obsidian.connBookUpdate(e.id, { remove: true })
  if (r.ok) { entries.value = r.entries; delArm.value = null }
  else ui.toast(r.error || '删除失败', 'err')
}

function onDocClick(e) {
  if (open.value && rootRef.value && !rootRef.value.contains(e.target)) open.value = false
}
function onKey(e) {
  if (e.key !== 'Escape') return
  /* 添加卡片只认「取消」；Esc 仅收红态确认/管理弹窗 */
  if (confirmRed.value) confirmRed.value = null
  else if (mgOpen.value) mgOpen.value = false
  else if (open.value) open.value = false
}
onMounted(() => {
  document.addEventListener('click', onDocClick)
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div class="csw" ref="rootRef">
    <button
      type="button" class="csw-btn" :class="{ open }"
      :disabled="busyId != null" :title="busyId ? '正在切换集群…' : '切换集群'"
      @click="toggle"
    >
      <span class="dot" :class="currentEntry ? (dotOf(currentEntry) || 'g') : 'g'"></span>
      <span class="nm">{{ ui.conn ? ui.conn.clusterName : '—' }}</span>
      <span v-if="ui.conn && ui.conn.demo" class="demo-chip">DEMO</span>
      <span class="cv">v{{ ui.conn ? ui.conn.version : '?' }}</span>
      <span class="chev">▾</span>
    </button>

    <div v-if="open" class="csw-menu">
      <div class="csw-h">集群簿</div>
      <div
        v-for="e in entries" :key="e.id"
        class="csw-row" :class="{ cur: isCurrent(e) }"
        @mouseenter="hov = e.id" @mouseleave="hov === e.id && (hov = null)"
      >
        <span class="dot" :class="dotOf(e)"></span>
        <div class="meta">
          <div class="nm">{{ e.name }}</div>
          <div class="url">{{ e.url }}</div>
          <div class="chips">
            <span class="chip">{{ e.version || '?' }}</span>
            <span v-if="e.adapter" class="chip">{{ e.adapter }}</span>
            <span class="chip">{{ authLabel(e) }}</span>
          </div>
        </div>
        <span v-if="isCurrent(e)" class="pill">当前</span>
        <span v-else-if="busyId === e.id" class="connecting"><i></i>连接中</span>
        <span v-else class="go" :class="{ show: hov === e.id }">
          <EasyIsland :component="EuButton" :island-props="{ variant: 'primary', size: 'xs', children: '连接', onClick: () => switchTo(e) }" />
        </span>
      </div>
      <div v-if="!entries.length" class="csw-empty">簿中暂无集群</div>
      <div class="csw-f">
        <EasyIsland :component="EuButton" :island-props="{ children: '＋ 添加集群', onClick: openAdd }" />
        <EasyIsland :component="EuButton" :island-props="{ children: '管理集群簿…', onClick: () => (mgOpen = true) }" />
      </div>
    </div>

    <Teleport to="body">
      <!-- 红态切换确认（点遮罩/Esc 可关）/ 添加集群（只认「取消」） -->
      <div v-if="confirmRed || addOpen" class="csw-mask" @click.self="confirmRed = null">
        <div class="csw-card">
          <template v-if="confirmRed">
            <h3>连接到异常集群</h3>
            <p>
              目标集群 <b>{{ confirmRed.name }}</b> 当前状态为 <b class="bad">{{ dotOf(confirmRed) === 'r' ? 'red / 不可达' : confirmRed.status }}</b>，仍要切换过去吗？
            </p>
            <div class="acts">
              <EasyIsland :component="EuButton" :island-props="{ children: '取消', onClick: () => (confirmRed = null) }" />
              <EasyIsland :component="EuButton" :island-props="{ variant: 'primary', children: '仍要连接', onClick: () => { const t = confirmRed; confirmRed = null; doSwitch(t.id, t.url, t.name) } }" />
            </div>
          </template>
          <template v-else>
            <h3>添加集群</h3>
            <div class="frm">
              <label class="lb">集群地址</label>
              <div class="scheme-row">
                <EasyIsland :component="EuCombobox" :island-props="{ gid: 'csw-scheme', value: addForm.scheme, searchable: false, width: 108, options: SCHEME_OPTS, onValueChange: (v) => (addForm.scheme = v) }" />
                <EasyIsland class="scheme-host" :component="EuTextBox" :island-props="{ value: addForm.host, mono: true, autoFocus: true, placeholder: '127.0.0.1:9200', onChange: (v) => (addForm.host = v), onKeyDown: onAddKey }" />
              </div>
              <label class="lb">认证方式</label>
              <EasyIsland :component="EuCombobox" :island-props="{ gid: 'csw-auth', value: addForm.authType, searchable: false, width: '100%', options: AUTH_OPTS, onValueChange: (v) => (addForm.authType = v) }" />
              <template v-if="addForm.authType === 'basic'">
                <label class="lb">用户名</label>
                <EasyIsland :component="EuTextBox" :island-props="{ value: addForm.username, onChange: (v) => (addForm.username = v), onKeyDown: onAddKey }" />
                <label class="lb">密码</label>
                <EasyIsland :component="EuTextBox" :island-props="{ value: addForm.password, type: 'password', onChange: (v) => (addForm.password = v), onKeyDown: onAddKey }" />
              </template>
              <template v-if="addForm.authType === 'apiKey'">
                <label class="lb">API Key</label>
                <EasyIsland :component="EuTextBox" :island-props="{ value: addForm.apiKey, type: 'password', onChange: (v) => (addForm.apiKey = v), onKeyDown: onAddKey }" />
              </template>
              <EasyIsland :component="EuFormMsg" :island-props="{ error: addErr }" />
            </div>
            <div class="acts">
              <EasyIsland :component="EuButton" :island-props="{ children: '取消', onClick: () => (addOpen = false) }" />
              <EasyIsland :component="EuButton" :island-props="{ variant: 'primary', loading: addBusy, children: '连接', onClick: submitAdd }" />
            </div>
          </template>
        </div>
      </div>

      <!-- 管理集群簿 -->
      <div v-if="mgOpen" class="csw-mask" @click.self="mgOpen = false">
        <div class="csw-card mg">
          <h3>管理集群簿</h3>
          <div v-for="e in entries" :key="e.id" class="mg-row">
            <template v-if="renameId === e.id">
              <EasyIsland class="mg-tb" :component="EuTextBox" :island-props="{ value: renameVal, autoFocus: true, onChange: (v) => (renameVal = v), onKeyDown: (ev) => { if (ev.key === 'Enter') saveRename(e) } }" />
              <EasyIsland :component="EuButton" :island-props="{ size: 'xs', children: '取消', onClick: () => (renameId = null) }" />
              <EasyIsland :component="EuButton" :island-props="{ variant: 'primary', size: 'xs', children: '保存', onClick: () => saveRename(e) }" />
            </template>
            <template v-else>
              <div class="meta">
                <div class="nm">{{ e.name }}</div>
                <div class="url">{{ e.url }}</div>
              </div>
              <span class="chip">{{ e.version || '?' }}</span>
              <EasyIsland :component="EuButton" :island-props="{ size: 'xs', children: '改名', onClick: () => startRename(e) }" />
              <EasyIsland :component="EuButton" :island-props="{ size: 'xs', variant: delArm === e.id ? 'danger' : 'default', children: delArm === e.id ? '确认删除' : '删除', onClick: () => delEntry(e) }" />
            </template>
          </div>
          <div v-if="!entries.length" class="csw-empty">簿中暂无集群</div>
          <div class="acts"><EasyIsland :component="EuButton" :island-props="{ children: '关闭', onClick: () => (mgOpen = false) }" /></div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.csw{position:relative;display:flex;align-items:center}
.csw-btn{display:flex;align-items:center;gap:9px;border:1px solid var(--border);background:var(--raised);border-radius:9px;padding:6px 12px;cursor:pointer;font-family:inherit;font-size:13px;color:var(--fg);transition:border-color .15s}
.csw-btn:hover:not([disabled]){border-color:var(--fg3)}
.csw-btn.open{border-color:var(--accent)}
.csw-btn[disabled]{opacity:.55;cursor:not-allowed}
.csw-btn .nm{font-weight:650}
.csw-btn .cv{font-size:11px;color:var(--fg3);font-family:var(--mono)}
.demo-chip{font-size:9px;font-weight:700;letter-spacing:.08em;color:var(--accent);border:1px solid var(--accent);border-radius:4px;padding:0 4px;line-height:1.5;flex-shrink:0}
.csw-btn .chev{color:var(--fg3);font-size:10px;transition:transform .15s}
.csw-btn.open .chev{transform:rotate(180deg)}
.csw-menu{position:absolute;top:calc(100% + 8px);left:0;width:360px;background:var(--panel);border:1px solid var(--border);border-radius:12px;box-shadow:var(--shadow-pop);padding:6px;z-index:40}
.csw-h{font-size:11px;color:var(--fg3);padding:7px 10px 4px;letter-spacing:.4px}
.csw-row{display:flex;align-items:center;gap:9px;padding:9px 10px;border-radius:9px;cursor:default}
.csw-row:hover{background:var(--hoverbg)}
.csw-row .nm{font-weight:650;font-size:13px;color:var(--fg)}
.csw-row.cur .nm{color:var(--accent)}
.csw-row .meta{flex:1;min-width:0}
.csw-row .url{font-size:11px;color:var(--fg3);font-family:var(--mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.csw-row .chips{display:flex;gap:6px;align-items:center;margin-top:2px}
.csw-row .go{opacity:0;transition:opacity .12s;display:inline-flex;flex:none}
.csw-row:hover .go{opacity:1}
.csw-row .go.show{opacity:1}
.csw-empty{padding:18px 0;text-align:center;color:var(--fg3);font-size:12.5px}
.csw-f{border-top:1px solid var(--border);margin-top:5px;padding:7px 6px 3px;display:flex;gap:6px}
.csw-f :deep(.eb-btn){flex:1}
.dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--fg3)}
.dot.g{background:var(--green)}
.dot.y{background:var(--yellow)}
.dot.r{background:var(--red)}
.pill{font-size:11px;font-weight:700;border-radius:999px;padding:2px 10px;color:var(--ok);border:1px solid rgba(13,158,110,.35);flex:none}
.connecting{display:inline-flex;align-items:center;gap:6px;color:var(--accent);font-size:11.5px;flex:none}
.connecting i{width:10px;height:10px;border:2px solid var(--accent);border-top-color:transparent;border-radius:50%;animation:csw-spin .7s linear infinite;display:inline-block}
@keyframes csw-spin{to{transform:rotate(360deg)}}
/* 确认 / 添加 / 管理卡片 */
.csw-mask{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:95;display:flex;align-items:center;justify-content:center}
.csw-card{width:min(460px,92vw);background:var(--panel);border:1px solid var(--border);border-radius:14px;padding:20px 22px;box-shadow:var(--shadow-pop)}
.csw-card h3{font-size:15px;margin:0 0 12px;color:var(--fg)}
.csw-card p{font-size:13px;color:var(--fg2);margin:0 0 16px;line-height:1.7}
.csw-card p .bad{color:var(--red)}
.csw-card .acts{display:flex;gap:9px;justify-content:flex-end}
.csw-card .acts :deep(.eb-btn){min-width:74px}
.csw-card.mg{width:min(520px,92vw);max-height:76vh;overflow:auto}
.frm{display:flex;flex-direction:column;gap:7px;margin-bottom:16px}
.frm .lb{font-size:11.5px;color:var(--fg3);margin-top:4px}
.scheme-row{display:flex;gap:8px;align-items:center}
.scheme-host{flex:1;min-width:0}
.mg-row{display:flex;align-items:center;gap:8px;padding:9px 0;border-bottom:1px solid var(--border)}
.mg-row:last-of-type{border-bottom:none}
.mg-row .meta{flex:1;min-width:0}
.mg-row .nm{font-weight:650;font-size:13px;color:var(--fg)}
.mg-row .url{font-size:11px;color:var(--fg3);font-family:var(--mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-tb{flex:1;min-width:0}
</style>
