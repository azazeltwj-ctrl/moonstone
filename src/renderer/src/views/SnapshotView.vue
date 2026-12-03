<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useClusterStore } from '../stores/cluster.js'
import { useUiStore } from '../stores/ui.js'
import Modal from '../components/Modal.vue'
import EasyIsland from '../components/EasyIsland.vue'
import { Combobox as EuCombobox, Button as EuButton } from '../../../easyui/index.js'

/** 快照管理（PRD F7）：仓库列表/注册/删除 · 快照列表/创建/删除 · 恢复向导。
 *  2026-11-18：全部动作按钮统一 easyui Button 岛（eb-btn 语言），本地 .btn 退役 */
const cs = useClusterStore()
const ui = useUiStore()
const loading = ref(false)

/* ── 仓库 ── */
const repos = ref([])           // [{ id, type, settings }]
const activeRepo = ref('')      // 当前查看快照的仓库
async function loadRepos() {
  const r = await window.obsidian.esRequest({ method: 'GET', path: '/_cat/repositories?format=json' })
  if (!r.ok) { ui.toast('仓库列表获取失败：' + r.error, 'err'); return }
  const list = Array.isArray(r.data) ? r.data : []
  const detailed = await Promise.all(list.map(async (rep) => {
    const d = await window.obsidian.esRequest({ method: 'GET', path: `/_snapshot/${encodeURIComponent(rep.id)}` })
    let settings = {}
    try {
      const body = d.data && d.data[rep.id]
      settings = (body && body.settings) || {}
    } catch {}
    return { id: rep.id, type: rep.type, settings }
  }))
  repos.value = detailed
  if (!activeRepo.value && detailed.length) activeRepo.value = detailed[0].id
}

/* ── 仓库注册 / 删除 ── */
const regOpen = ref(false)
const regForm = ref({ name: '', type: 'fs', location: '', url: '' })
const regBusy = ref(false)
function openRegister() {
  regForm.value = { name: '', type: 'fs', location: '', url: '' }
  regOpen.value = true
}
async function doRegister() {
  const f = regForm.value
  if (!f.name.trim()) return
  const settings = f.type === 'url' ? { url: f.url } : { location: f.location }
  regBusy.value = true
  const r = await window.obsidian.esRequest({
    method: 'PUT', path: `/_snapshot/${encodeURIComponent(f.name.trim())}`,
    body: JSON.stringify({ type: f.type, settings })
  })
  regBusy.value = false
  if (r.ok) { regOpen.value = false; ui.toast(`仓库 ${f.name} 已注册`, 'ok'); await loadRepos() }
  else ui.toast('注册失败：' + extractErr(r), 'err', 6000)
}
function delRepo(name) {
  askConfirm({
    title: '删除仓库', api: `DELETE /_snapshot/${name}`, danger: true,
    body: `将删除仓库 <b class="mono">${name}</b> 的注册信息（快照数据文件不会被删除）。`,
    run: async () => {
      const r = await window.obsidian.esRequest({ method: 'DELETE', path: `/_snapshot/${encodeURIComponent(name)}` })
      if (r.ok) { ui.toast(`仓库 ${name} 已删除`, 'ok'); if (activeRepo.value === name) activeRepo.value = ''; await loadRepos() }
      else ui.toast('删除失败：' + extractErr(r), 'err', 6000)
    }
  })
}

/* ── 快照列表（跟随选中仓库） ── */
const snaps = ref([])
const snapsLoading = ref(false)
async function loadSnaps(repo) {
  if (!repo) { snaps.value = []; return }
  snapsLoading.value = true
  const r = await window.obsidian.esRequest({ method: 'GET', path: `/_cat/snapshots/${encodeURIComponent(repo)}?format=json&h=id,status,start_epoch,end_epoch,duration,indices,successful_shards,total_shards&order_by=start_time` })
  snapsLoading.value = false
  if (r.ok && Array.isArray(r.data)) snaps.value = r.data.map((s) => ({
    ...s,
    startText: s.start_epoch ? new Date(Number(s.start_epoch)).toLocaleString('zh-CN', { hour12: false }) : '—',
    endText: s.end_epoch ? new Date(Number(s.end_epoch)).toLocaleString('zh-CN', { hour12: false }) : '—'
  }))
  else snaps.value = []
}
watch(activeRepo, (v) => loadSnaps(v))
onMounted(async () => { loading.value = true; await loadRepos(); loading.value = false })

/* ── 创建快照（索引多选） ── */
const createOpen = ref(false)
const createForm = ref({ snapName: '', indices: '*(所有索引)', includeGlobal: true })
const createBusy = ref(false)
const idxPickOpen = ref(false)
const idxSearch = ref('')
const pickedIdx = ref([])
function openCreate(repo) {
  createForm.value = { snapName: '', indices: '*(所有索引)', includeGlobal: true }
  pickedIdx.value = []
  createOpen.value = true
}
const createRepo = ref('')
function openCreateFor(repo) {
  createRepo.value = repo
  activeRepo.value = repo
  openCreate()
}
async function doCreate() {
  const name = createForm.value.snapName.trim()
  if (!name || !createRepo.value) return
  const body = {
    indices: pickedIdx.value.length ? pickedIdx.value : '*',
    include_global_state: createForm.value.includeGlobal
  }
  createBusy.value = true
  const r = await window.obsidian.esRequest({
    method: 'PUT',
    path: `/_snapshot/${encodeURIComponent(createRepo.value)}/${encodeURIComponent(name)}?wait_for_completion=false`,
    body: JSON.stringify(body)
  })
  createBusy.value = false
  if (r.ok) {
    createOpen.value = false
    ui.toast(`快照 ${name} 已提交（后台执行），稍后刷新查看状态`, 'ok', 6000)
    await loadSnaps(createRepo.value)
  } else ui.toast('创建失败：' + extractErr(r), 'err', 8000)
}
const idxList = computed(() => cs.indexRows.filter((r) => !idxSearch.value || r.index.toLowerCase().includes(idxSearch.value.toLowerCase())))
function togglePick(name) {
  const i = pickedIdx.value.indexOf(name)
  i >= 0 ? pickedIdx.value.splice(i, 1) : pickedIdx.value.push(name)
}
const pickedLabel = computed(() => (pickedIdx.value.length ? `${pickedIdx.value.length} 个索引` : '*(所有索引)'))

/* ── 删除快照 / 恢复向导 ── */
const delSnap = ref(null)      // { repo, id }
const restoreOpen = ref(false)
const restoreForm = ref({ renamePattern: '', renameReplacement: '', includeGlobal: false, indices: '' })
const restoreBusy = ref(false)
function delSnapAsk(s) {
  delSnap.value = { repo: activeRepo.value, id: s.id }
}
function openRestore(s) {
  restoreForm.value = { renamePattern: '', renameReplacement: 'restored_', includeGlobal: false, indices: '' }
  restoreOpen.value = true
}
async function doRestore() {
  const repo = activeRepo.value
  const snap = restoreSnapName.value
  const f = restoreForm.value
  const body = { include_global_state: f.includeGlobal }
  if (f.indices.trim()) body.indices = f.indices.trim().split(',').map((x) => x.trim()).filter(Boolean)
  if (f.renamePattern.trim()) {
    body.rename_pattern = f.renamePattern
    body.rename_replacement = f.renameReplacement
  }
  restoreBusy.value = true
  const r = await window.obsidian.esRequest({
    method: 'POST', path: `/_snapshot/${encodeURIComponent(repo)}/${encodeURIComponent(snap)}/_restore?wait_for_completion=false`,
    body: JSON.stringify(body)
  })
  restoreBusy.value = false
  if (r.ok) { restoreOpen.value = false; ui.toast('恢复已提交（后台执行），可在索引页查看恢复出的索引', 'ok', 8000) }
  else ui.toast('恢复失败：' + extractErr(r), 'err', 8000)
}
const restoreSnapName = ref('')
function openRestoreFor(s) {
  restoreSnapName.value = s.id
  openRestore(s)
}

/* ── 通用确认 ── */
const confirmState = ref({ open: false, busy: false, title: '', body: '', api: '', danger: false, run: null })
function askConfirm({ title, body, api, danger = false, run }) {
  confirmState.value = { open: true, busy: false, title, body, api, danger, run }
}
async function doConfirm() {
  confirmState.value.busy = true
  try { await confirmState.value.run() } finally { confirmState.value.busy = false; confirmState.value.open = false }
}
function extractErr(r) {
  try {
    const d = typeof r.text === 'string' ? JSON.parse(r.text) : r.data
    return (d && d.error && (d.error.reason || d.error.type)) || ('HTTP ' + r.status)
  } catch { return 'HTTP ' + (r.status || '?') }
}
const stClass = (s) => (s === 'SUCCESS' ? 'ok' : s === 'PARTIAL' ? 'warn' : s === 'FAILED' || s === 'INCOMPATIBLE' ? 'danger-pill' : 'run')
function fmtDur(d) { return d || '—' }
function fmtTime(ep) { return ep ? new Date(Number(ep)).toLocaleString('zh-CN', { hour12: false }) : '—' }
</script>

<template>
  <div class="view-col">
    <div class="view-head">
      <div class="ob-toolbar">
        <span class="cnt">快照仓库 · 备份与恢复（对位 cerebro Snapshot）</span>
        <span class="grow"></span>
        <EasyIsland :component="EuButton" :island-props="{ variant: 'ghost', size: 'xs', children: '刷新', disabled: loading, onClick: () => loadRepos() }" />
        <EasyIsland :component="EuButton" :island-props="{ variant: 'primary', size: 'xs', children: '注册仓库', onClick: openRegister }" />
      </div>
    </div>

    <div class="view-scroll snap-body">
      <div v-if="loading" style="padding:16px; color:var(--fg3); font-size:12.5px">加载中…</div>
      <template v-else>
        <div v-if="!repos.length" class="snap-empty">
          尚未注册任何快照仓库。注册需要集群已配置 <span class="mono">path.repo</span>（elasticsearch.yml），
          常见类型：<span class="mono">fs</span>（本地/共享文件系统）、<span class="mono">url</span>、<span class="mono">s3/hdfs/azure</span> 等。
        </div>

        <div v-for="rep in repos" :key="rep.id" class="panel-card snap-repo" :class="{ on: activeRepo === rep.id }">
          <div class="sr-head" @click="activeRepo = activeRepo === rep.id ? '' : rep.id">
            <svg class="ic"><use href="#i-db"/></svg>
            <span class="sr-name mono">{{ rep.id }}</span>
            <span class="pill role">{{ rep.type }}</span>
            <span class="grow"></span>
            <EasyIsland :component="EuButton" :island-props="{ variant: 'default', size: 'xs', children: '创建快照', onClick: () => openCreateFor(rep.id) }" />
            <EasyIsland :component="EuButton" :island-props="{ variant: 'danger', size: 'xs', children: '删除仓库', onClick: () => delRepo(rep.id) }" />
          </div>
          <div class="sr-settings mono" v-if="rep.settings && Object.keys(rep.settings).length">
            <span v-for="(v, k) in rep.settings" :key="k" class="pill role mono">{{ k }}: {{ v }}</span>
          </div>

          <div v-if="activeRepo === rep.id" class="sr-snaps">
            <div v-if="snapsLoading" style="padding:10px; color:var(--fg3); font-size:12px">加载快照中…</div>
            <div v-else-if="!snaps.length" style="padding:10px; color:var(--fg3); font-size:12px">该仓库暂无快照——点击右上角「创建快照」开始备份。</div>
            <table v-else class="ob-table snap-table">
              <thead><tr><th>快照</th><th>状态</th><th>开始时间</th><th>结束时间</th><th class="num">耗时</th><th class="num">索引</th><th class="num">分片</th><th style="width:150px">操作</th></tr></thead>
              <tbody>
                <tr v-for="s in snaps" :key="s.id">
                  <td class="idxname">{{ s.id }}</td>
                  <td><span class="pill" :class="stClass(s.status)">{{ s.status }}</span></td>
                  <td class="dim">{{ s.startText }}</td>
                  <td class="dim">{{ s.endText }}</td>
                  <td class="num">{{ fmtDur(s.duration) }}</td>
                  <td class="num tnum">{{ s.indices || 0 }}</td>
                  <td class="num tnum">{{ s.successful_shards || 0 }}/{{ s.total_shards || 0 }}</td>
                  <td>
                    <div class="snap-ops">
                      <EasyIsland :component="EuButton" :island-props="{ variant: 'default', size: 'xs', children: '恢复', onClick: () => openRestoreFor(s) }" />
                      <EasyIsland :component="EuButton" :island-props="{ variant: 'danger', size: 'xs', children: '删除', onClick: () => delSnapAsk(s) }" />
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </div>

    <!-- 注册仓库 -->
    <Modal v-if="regOpen" title="注册快照仓库" icon="i-db" confirm-text="注册" :busy="regBusy" @confirm="doRegister" @close="regOpen = false">
      <template #body>
        <div class="field"><label>仓库名称</label><input v-model="regForm.name" type="text" placeholder="backup-repo" spellcheck="false"></div>
        <div class="field"><label>类型</label>
          <EasyIsland :component="EuCombobox" :island-props="{ gid: 'snap-repo-type', value: regForm.type, options: [
            { value: 'fs', label: 'fs（文件系统）' },
            { value: 'url', label: 'url（只读 URL）' },
            { value: 'source', label: 'source（源仓库）' }
          ], searchable: false, width: '100%', onValueChange: (v) => (regForm.type = v) }" />
        </div>
        <div class="field" v-if="regForm.type === 'fs'"><label>location（需在集群 path.repo 允许列表内）</label><input v-model="regForm.location" type="text" placeholder="/mnt/backups 或 D:/backups" spellcheck="false"></div>
        <div class="field" v-if="regForm.type === 'url'"><label>url</label><input v-model="regForm.url" type="text" placeholder="file:///mnt/backups" spellcheck="false"></div>
        <div class="warn-line">注册报 repository_exception 时，请确认集群 elasticsearch.yml 已配置 path.repo 且包含该路径。</div>
      </template>
    </Modal>

    <!-- 创建快照 -->
    <Modal v-if="createOpen" :title="'创建快照 · ' + createRepo" icon="i-db" confirm-text="创建快照" :busy="createBusy" @confirm="doCreate" @close="createOpen = false">
      <template #body>
        <div class="field"><label>快照名称</label><input v-model="createForm.snapName" type="text" placeholder="snap-2026.10.30" spellcheck="false"></div>
        <div class="field"><label>包含索引</label>
          <div class="pick-toggle">
            <EasyIsland :component="EuButton" :island-props="{ variant: 'default', size: 'xs', children: pickedLabel, onClick: () => (idxPickOpen = !idxPickOpen) }" />
          </div>
          <div v-if="idxPickOpen" class="idx-pick">
            <input v-model="idxSearch" type="text" placeholder="筛选索引…" style="width:100%; margin-bottom:6px">
            <div class="idx-pick-list">
              <label v-for="r in idxList" :key="r.index" class="idx-pick-item">
                <input type="checkbox" :checked="pickedIdx.includes(r.index)" @change="togglePick(r.index)">
                <span class="mono">{{ r.index }}</span>
                <span class="dim" style="margin-left:auto">{{ r.size }}</span>
              </label>
              <div v-if="!idxList.length" style="padding:8px; color:var(--fg3); font-size:12px">没有匹配的索引</div>
            </div>
          </div>
        </div>
        <label class="chk"><input type="checkbox" v-model="createForm.includeGlobal"> 包含集群全局状态（include_global_state）</label>
        <div class="warn-line">创建为后台任务（wait_for_completion=false），完成后刷新列表查看状态。</div>
      </template>
    </Modal>

    <!-- 删除快照 -->
    <Modal v-if="delSnap" title="删除快照" icon="i-alert" danger confirm-text="删除快照" @confirm="async () => {
      const r = await window.obsidian.esRequest({ method: 'DELETE', path: `/_snapshot/${encodeURIComponent(delSnap.repo)}/${encodeURIComponent(delSnap.id)}` })
      if (r.ok) { ui.toast(`快照 ${delSnap.id} 已删除`, 'ok'); await loadSnaps(delSnap.repo) } else ui.toast('删除失败：' + extractErr(r), 'err', 6000)
      delSnap = null
    }" @close="delSnap = null">
      <template #body><div>将删除快照 <b class="mono">{{ delSnap.id }}</b>（仓库 {{ delSnap.repo }}）。删除后不可恢复，请确认。</div></template>
    </Modal>

    <!-- 恢复向导 -->
    <Modal v-if="restoreOpen" title="恢复快照" icon="i-check" confirm-text="开始恢复" :busy="restoreBusy" @confirm="doRestore" @close="restoreOpen = false">
      <template #body>
        <div class="field"><label>恢复哪些索引（留空=快照内全部）</label><input v-model="restoreForm.indices" type="text" placeholder="index-a,index-b" spellcheck="false"></div>
        <div class="field"><label>重命名匹配（rename_pattern，可选）</label><input v-model="restoreForm.renamePattern" type="text" placeholder="(.+)" spellcheck="false"></div>
        <div class="field"><label>重命名替换（rename_replacement，可选）</label><input v-model="restoreForm.renameReplacement" type="text" placeholder="restored_$1" spellcheck="false"></div>
        <label class="chk"><input type="checkbox" v-model="restoreForm.includeGlobal"> 恢复集群全局状态</label>
        <div class="warn-line">同名索引已存在且打开时恢复会失败；建议设置重命名规则恢复为副本索引。</div>
      </template>
    </Modal>

    <!-- 通用确认 -->
    <Modal v-if="confirmState.open" :title="'确认' + confirmState.title" icon="i-alert" :danger="confirmState.danger" confirm-text="确认执行" :busy="confirmState.busy" @confirm="doConfirm" @close="confirmState.open = false">
      <template #body>
        <div v-html="confirmState.body"></div>
        <div v-if="confirmState.api" class="mono" style="font-size:12px; color:var(--fg3); background:var(--panel); border:1px solid var(--border); border-radius:7px; padding:7px 11px">{{ confirmState.api }}</div>
        <div class="warn-line">该操作将立即生效，请确认。</div>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.snap-body{display:flex; flex-direction:column; gap:12px}
.snap-empty{padding:20px 22px; color:var(--fg2); font-size:12.5px; line-height:1.9; background:var(--panel); border:1px dashed var(--border); border-radius:12px}
.snap-repo{padding:0}
.snap-repo.on{border-color:var(--accent)}
.sr-head{display:flex; align-items:center; gap:10px; padding:12px 16px; cursor:pointer}
.sr-name{font-size:13.5px; font-weight:650; color:var(--fg)}
.sr-settings{display:flex; gap:6px; flex-wrap:wrap; padding:0 16px 10px 42px}
.sr-snaps{border-top:1px solid var(--border)}
.snap-table{margin:0}
.snap-ops{display:flex; align-items:center; gap:6px}
.pick-toggle{display:flex}
.pick-toggle :deep(.eb-btn){flex:1; justify-content:center}
.chk{display:flex; align-items:center; gap:8px; font-size:12.5px; color:var(--fg2); margin:4px 0}
.idx-pick{margin-top:8px; background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:8px}
.idx-pick input[type=text]{background:var(--bg); border:1px solid var(--border); border-radius:6px; padding:6px 10px; color:var(--fg); font-size:12px}
.idx-pick-list{max-height:220px; overflow:auto; display:flex; flex-direction:column}
.idx-pick-item{display:flex; align-items:center; gap:8px; padding:4px 6px; font-size:12px; cursor:pointer; border-radius:5px}
.idx-pick-item:hover{background:var(--hoverbg)}
.run{background:rgba(240,185,90,.14); color:var(--yellow); border:1px solid rgba(240,185,90,.4); border-radius:5px; padding:2px 8px; font-size:11px}
.danger-pill{background:rgba(242,105,92,.16); color:var(--red); border:1px solid rgba(242,105,92,.4); border-radius:5px; padding:2px 8px; font-size:11px}
</style>
