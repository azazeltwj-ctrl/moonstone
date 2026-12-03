<script setup>
import { ref, computed, onMounted } from 'vue'
import { useUiStore } from '../stores/ui.js'
import Modal from '../components/Modal.vue'
import { toast } from '../../../easyui/Toast.jsx'

/**
 * 集群配置：
 * - 一设置族一卡，收起态 = 键+说明成组、值右对齐的干净表（无 chips 无重复）
 * - 编辑 = 同一张表 value 变 input + 底部浮出保存条（其余零跳变）
 * - 静态锁态 / 摘除 Alert 条（行内取消摘除 = cluster:undrain 闭环）
 * - Pending Tasks 已迁往「任务」页（任务不属配置维度——用户定案 2026-11-09）
 */
const ui = useUiStore()

const loaded = ref(null)
const busy = ref(false)
const error = ref('')
const edits = ref({})           // { key: 新值 }
const editingKey = ref('')      // 当前编辑中的族 key（watermark | recovery | ''）
const saveOpen = ref(false)
const saving = ref(false)
const alertClosed = ref(false)

async function load() {
  busy.value = true
  error.value = ''
  edits.value = {}
  editingKey.value = ''
  alertClosed.value = false
  try {
    const r = await window.obsidian.clusterSettings()
    if (r.ok) loaded.value = r.data
    else error.value = r.error || '加载失败'
  } finally { busy.value = false }
}
onMounted(load)

const dirtyEntries = computed(() => {
  if (!loaded.value) return []
  return loaded.value.fields
    .filter((f) => edits.value[f.key] !== undefined && edits.value[f.key] !== f.value)
    .map((f) => ({ key: f.key, label: f.label, old: f.value, val: String(edits.value[f.key]).trim() }))
})

const groups = computed(() => {
  if (!loaded.value) return []
  return [
    { id: 'watermark', title: '磁盘水位线', dim: '低于 high 开始迁移 · 低于 flood 只读', fields: loaded.value.fields.filter((f) => f.group === 'watermark') },
    { id: 'recovery', title: '恢复与并发', dim: '分片再平衡与恢复限速', fields: loaded.value.fields.filter((f) => f.group === 'recovery') }
  ]
})

const saveDiff = computed(() => dirtyEntries.value.map((e) => ({ key: e.key, from: e.old, to: e.val })))
const putPreview = computed(() => {
  const body = { persistent: {} }
  for (const e of dirtyEntries.value) {
    const parts = e.key.split('.')
    let o = body.persistent
    for (let i = 0; i < parts.length - 1; i++) { o[parts[i]] = o[parts[i]] || {}; o = o[parts[i]] }
    o[parts[parts.length - 1]] = e.val
  }
  return 'PUT /_cluster/settings\n' + JSON.stringify(body, null, 2)
})

function startEdit(groupId) { editingKey.value = groupId }
function cancelEdit(groupId) {
  editingKey.value = ''
  // 按族清理 edits
  const groupFields = groups.value.find((g) => g.id === groupId)
  if (groupFields) for (const f of groupFields.fields) delete edits.value[f.key]
}
async function save() {
  saving.value = true
  try {
    const r = await window.obsidian.clusterSettingsSave(dirtyEntries.value)
    if (r.ok) {
      saveOpen.value = false
      editingKey.value = ''
      toast('集群设置已保存', 'ok')
      load()
    } else toast('保存失败：' + (r.error || r.status), 'error')
  } finally { saving.value = false }
}

const excludedList = computed(() => (loaded.value && loaded.value.excludeName ? loaded.value.excludeName.split(',').map((x) => x.trim()).filter(Boolean) : []))

/* ── 取消摘除（cluster:undrain）：低风险可逆操作，普通确认即可，不用短语校验 ── */
const undrainNode = ref('')
const undrainOpen = ref(false)
const undraining = ref(false)
function askUndrain(node) { undrainNode.value = node; undrainOpen.value = true }
async function doUndrain() {
  undraining.value = true
  try {
    const r = await window.obsidian.clusterUndrain({ node: undrainNode.value })
    if (r.ok) {
      undrainOpen.value = false
      toast('已恢复 ' + undrainNode.value + ' 的分片分配', 'ok')
      load()   // excludeName 刷新；名单清空则横幅整体消失
    } else toast('取消摘除失败：' + (r.error || r.status), 'error')
  } finally { undraining.value = false }
}

</script>

<template>
  <div class="view-col">
    <div class="view-scroll">
      <div v-if="error" class="error-line"><svg class="ic" style="flex:none"><use href="#i-alert"/></svg><span>{{ error }}</span></div>

      <div v-if="loaded && excludedList.length && !alertClosed" class="cfg-alert">
        <span class="cfg-alert-t">摘除中</span>
        <span class="cfg-alert-bd">
          <span class="exn" v-for="n in excludedList" :key="n">
            <span class="mono">{{ n }}</span>
            <button type="button" class="eb-btn eb-xs" @click="askUndrain(n)">取消摘除</button>
          </span>
          <span class="cfg-fact">已从分片分配排除 · 恢复后自动补齐</span>
        </span>
        <span style="flex:1"></span>
        <button type="button" class="eb-btn eb-xs" @click="alertClosed = true">收起</button>
      </div>

      <div v-if="busy && !loaded" style="padding:30px; color:var(--fg3)">读取集群设置…</div>

      <template v-if="loaded">
        <div v-for="g in groups" :key="g.id" class="peek" :class="{ editing: editingKey === g.id }">
          <div class="peek-h">
            <span class="peek-t">{{ g.title }}</span>
            <span class="peek-dim">{{ g.dim }}</span>
            <span class="sp"></span>
            <template v-if="editingKey === g.id">
              <button type="button" class="eb-btn eb-xs" @click="cancelEdit(g.id)">取消</button>
            </template>
            <button v-else type="button" class="eb-btn eb-xs" @click="startEdit(g.id)">编辑</button>
          </div>
          <div class="cf-body">
            <div v-for="f in g.fields" :key="f.key" class="cf-row">
              <div class="cf-l">
                <div class="cf-key">{{ f.key }}</div>
                <div class="cf-desc">{{ f.desc }}</div>
              </div>
              <div class="cf-val">
                <template v-if="editingKey === g.id">
                  <input v-model="edits[f.key]" :placeholder="f.value || '（默认值）'" spellcheck="false">
                </template>
                <template v-else>
                  <span class="cf-v tnum" :class="{ ovr: f.overridden }">{{ f.value != null ? f.value : '—' }}</span>
                  <span v-if="f.overridden" class="ov-tag">覆盖</span>
                </template>
              </div>
            </div>
          </div>
          <div v-if="editingKey === g.id" class="peek-f">
            <button type="button" class="eb-btn eb-xs" @click="cancelEdit(g.id)">取消</button>
            <button type="button" class="eb-btn eb-xs eb-primary" :disabled="!dirtyEntries.length" @click="saveOpen = true">保存到集群…</button>
          </div>
        </div>

      <div class="peek">
          <div class="peek-h">
            <span class="peek-t">静态设置（只读）</span>
            <span class="peek-dim">需修改 elasticsearch.yml 并逐节点重启</span>
            <span class="sp"></span>
            <svg class="ic" style="color:var(--fg3)"><use href="#i-lock"/></svg>
          </div>
          <div class="cf-body">
            <div v-for="s in loaded.statics" :key="s.key" class="cf-row">
              <div class="cf-l">
                <div class="cf-key">{{ s.key }}</div>
                <div class="cf-desc">elasticsearch.yml 配置</div>
              </div>
              <div class="cf-val"><span class="cf-v tnum" style="color:var(--fg3); font-weight:400">{{ s.value != null ? s.value : '—' }}</span></div>
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- 取消摘除确认 -->
    <Modal v-if="undrainOpen" title="恢复分片分配" icon="i-check" confirm-text="恢复分配" :busy="undraining" @confirm="doUndrain" @close="undrainOpen = false">
      <template #body>
        <div style="font-size:12.5px; line-height:1.6">
          将 <b class="mono">{{ undrainNode }}</b> 移出 allocation exclude 名单，该节点恢复承接新分片；已有分片不迁移。
        </div>
      </template>
    </Modal>

    <!-- 保存确认 -->
    <Modal v-if="saveOpen" title="保存集群设置" icon="i-check" confirm-text="确认保存" :busy="saving" @confirm="save" @close="saveOpen = false">
      <template #body>
        <div style="display:flex; flex-direction:column; gap:6px; font-size:12.5px">
          <div v-for="d in saveDiff" :key="d.key">
            {{ d.key }}：<span class="mono diff-old">{{ d.from == null ? '（默认值）' : d.from }}</span> → <b>{{ d.to }}</b>
          </div>
        </div>
        <div style="font-size:12px;color:var(--fg3)">动态设置，PUT 即时生效，无需重启节点。</div>
        <pre class="json-pre">{{ putPreview }}</pre>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.peek{background:var(--panel); border:1px solid var(--border); border-radius:12px; margin-bottom:12px; overflow:hidden; transition:border-color 150ms}
.peek.editing{border-color:var(--accent)}
.peek-h{display:flex; align-items:center; gap:10px; padding:12px 16px 10px}
.peek-t{font-weight:650; font-size:13px; color:var(--fg)}
.peek-dim{font-size:11px; color:var(--fg3)}
.sp{flex:1}

/* 键值行：键+说明成组靠左，值固定右列——三列横排的松散感收敛为两段式 */
.cf-body{padding:2px 0 4px}
.cf-row{display:flex; align-items:center; gap:16px; padding:8px 16px; border-top:1px solid var(--border)}
.cf-row:first-child{border-top:none}
.cf-l{flex:1; min-width:0}
.cf-key{font-family:var(--mono); font-size:12px; color:var(--fg2); overflow-wrap:anywhere}
.cf-desc{font-size:11px; color:var(--fg3); margin-top:2px; line-height:1.5}
.cf-val{flex:none; display:flex; align-items:center; gap:6px}
.cf-v{font-family:var(--mono); font-size:12.5px; color:var(--fg); font-weight:600}
.cf-v.ovr{color:var(--accent); font-weight:650}
.ov-tag{font-size:9.5px; color:var(--accent); border:1px solid var(--accent); border-radius:4px; padding:0 4px; font-weight:650}
.cf-val input{width:210px; background:var(--raised); border:1px solid var(--accent); border-radius:6px; padding:6px 10px; color:var(--fg); font-family:var(--mono); font-size:12px; outline:none}
.cf-val input:focus{box-shadow:0 0 0 3px var(--accent-soft)}
.peek-f{display:flex; gap:8px; justify-content:flex-end; padding:9px 16px; background:rgba(0,0,0,.12)}
.cfg-alert{display:flex; align-items:center; gap:10px; padding:9px 14px; font-size:12px; background:rgba(240,185,90,.07); border:1px solid rgba(240,185,90,.3); border-radius:9px; margin-bottom:14px}
.cfg-alert-t{color:var(--yellow); font-weight:650; flex:none}
.cfg-alert-bd{display:flex; align-items:center; gap:8px; flex-wrap:wrap; min-width:0}
.exn{display:inline-flex; align-items:center; gap:7px; background:var(--raised); border:1px solid var(--border); border-radius:8px; padding:3px 4px 3px 9px; font-size:11.5px}
.exn .mono{color:var(--fg); font-weight:600}
.cfg-fact{color:var(--fg3); font-size:11px}
.diff-old{font-family:var(--mono); font-size:11px; color:var(--fg3); text-decoration:line-through}
</style>
