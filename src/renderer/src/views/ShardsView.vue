<script setup>
import { ref, computed, watch } from 'vue'
import { useClusterStore } from '../stores/cluster.js'
import ShardMatrix from '../components/ShardMatrix.vue'

/** 分片分配独立页（PRD F2 扩展）：全宽分配矩阵 + 恢复进度（_cat/recovery）。
 *  矩阵数据走 cluster store 15s 轮询；恢复进度本页按需拉取，切集群（clusterSeq）自动重载。 */
const cs = useClusterStore()

const relocating = computed(() => cs.shards.filter((x) => x.state === 'RELOCATING' || x.state === 'INITIALIZING'))

/* ── 恢复进度 ── */
const recoveryRows = ref([])
const recLoading = ref(false)
const recError = ref('')
const recUpdated = ref(null)
const ACTIVE_STAGES_EXCLUDED = ['done', 'synced']
async function loadRecovery() {
  recLoading.value = true
  recError.value = ''
  try {
    const r = await window.obsidian.esRequest({
      method: 'GET',
      path: '/_cat/recovery?format=json&h=index,shard,time,type,stage,source_node,target_node,repository,snapshot,files,files_recovered,files_percent,bytes,bytes_recovered,bytes_percent,translog,translog_recovered,translog_percent,start_time',
      timeoutMs: 15000
    })
    if (r.ok) recoveryRows.value = Array.isArray(r.data) ? r.data : []
    else recError.value = r.error || ('HTTP ' + r.status)
    recUpdated.value = new Date()
  } catch (e) {
    recError.value = String(e.message || e)
  } finally {
    recLoading.value = false
  }
}
watch(() => cs.clusterSeq, loadRecovery, { immediate: true })

const activeRecs = computed(() => recoveryRows.value.filter((x) => x.stage && !ACTIVE_STAGES_EXCLUDED.includes(x.stage)))
const doneRecs = computed(() => recoveryRows.value
  .filter((x) => !x.stage || ACTIVE_STAGES_EXCLUDED.includes(x.stage))
  .slice()
  .reverse()
  .slice(0, 50))
const pctOf = (v) => {
  const n = parseFloat(v)
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null
}
const stageLabel = (s) => ({ init: '初始化', index: '写入段', start: '启动', finalize: '收尾', translog: '事务回放' }[s] || s)
</script>

<template>
  <div class="view-col">
    <div class="view-head">
      <div class="ob-toolbar" style="margin-bottom:12px">
        <div class="shard-stats">
          <span class="stat"><b>{{ cs.shards.length }}</b>总分片</span>
          <span class="stat"><b class="c-green">{{ cs.shards.filter((x) => x.state === 'STARTED').length }}</b>已分配</span>
          <span class="stat"><b :class="cs.unassignedShards.length ? 'c-yellow' : ''">{{ cs.unassignedShards.length }}</b>未分配</span>
          <span class="stat"><b class="c-green">{{ relocating.length }}</b>迁移/初始化</span>
          <span class="stat"><b class="c-green">{{ activeRecs.length }}</b>恢复中</span>
        </div>
        <span class="grow"></span>
        <button type="button" class="btn xs" :disabled="recLoading" @click="loadRecovery">
          <svg class="ic" style="width:12px;height:12px" :class="{ spin: recLoading }"><use href="#i-rotate"/></svg>
          刷新恢复进度
        </button>
      </div>
    </div>

    <div class="view-scroll shards-body">
      <ShardMatrix />

      <div class="panel-card rec-card">
        <div class="panel-head">
          <svg><use href="#i-rotate"/></svg>恢复进度
          <span class="hint">进行中的分片恢复显示文件/字节双进度条；最近完成保留最近 50 条</span>
        </div>

        <div v-if="recError" class="rec-err">{{ recError }}</div>

        <template v-if="activeRecs.length">
          <div class="rec-sec-h">进行中 · {{ activeRecs.length }}</div>
          <div v-for="(r, i) in activeRecs" :key="'a' + i" class="rec-row">
            <div class="rec-line">
              <span class="mono rec-idx">{{ r.index }}</span>
              <span class="mono">shard {{ r.shard }}</span>
              <span class="pill" style="font-size:10.5px">{{ stageLabel(r.stage) }}</span>
              <span class="mono rt">{{ r.type === 'snapshot' ? '快照恢复 · ' + (r.repository || '') : '节点间复制' }}</span>
              <span class="mono rt">{{ r.source_node || '—' }} → {{ r.target_node || '—' }}</span>
            </div>
            <div class="rec-bars">
              <span class="rl">文件 {{ r.files_recovered }}/{{ r.files }}</span>
              <span class="meter"><i :style="{ width: (pctOf(r.files_percent) || 0) + '%' }"></i></span>
              <span class="rv">{{ r.files_percent }}</span>
              <span class="rl">字节 {{ r.bytes_recovered }}/{{ r.bytes }}</span>
              <span class="meter"><i class="m2" :style="{ width: (pctOf(r.bytes_percent) || 0) + '%' }"></i></span>
              <span class="rv">{{ r.bytes_percent }}</span>
            </div>
          </div>
        </template>
        <div v-else class="rec-empty">当前无进行中的恢复</div>

        <template v-if="doneRecs.length">
          <div class="rec-sec-h" style="margin-top:14px">最近完成 · {{ doneRecs.length }}</div>
          <div v-for="(r, i) in doneRecs" :key="'d' + i" class="rec-row done">
            <span class="mono rec-idx">{{ r.index }}</span>
            <span class="mono">shard {{ r.shard }}</span>
            <span class="pill" style="font-size:10.5px">完成</span>
            <span class="mono rt">{{ r.type === 'snapshot' ? '快照恢复' : '节点间复制' }}</span>
            <span class="mono rt">{{ r.source_node || '—' }} → {{ r.target_node || '—' }}</span>
            <span class="grow"></span>
            <span class="cnt">{{ r.time }} · {{ r.start_time }}</span>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.shards-body{display:flex; flex-direction:column; gap:12px; padding-bottom:18px; flex:1; min-height:0}
.shard-stats{display:flex; align-items:center; gap:18px; font-size:12px; color:var(--fg2)}
.shard-stats .stat b{font-size:15px; font-weight:700; color:var(--fg); margin-right:5px; font-family:var(--x-mono, ui-monospace, monospace)}
.shard-stats .stat b.c-green{color:var(--green)}
.shard-stats .stat b.c-yellow{color:var(--yellow)}
.rec-card{flex:none}
.rec-err{padding:10px 12px; color:var(--red); font-size:12.5px}
.rec-sec-h{font-size:11.5px; color:var(--fg3); padding:8px 4px 6px; letter-spacing:.4px}
.rec-row{display:flex; flex-direction:column; gap:5px; padding:8px 10px; border-radius:9px}
.rec-row:hover{background:var(--hoverbg)}
.rec-row.done{flex-direction:row; align-items:center; gap:9px; font-size:12px}
.rec-line{display:flex; align-items:center; gap:10px; font-size:12px}
.rec-idx{color:var(--fg); font-weight:650}
.rt{color:var(--fg2)}
.rec-bars{display:flex; align-items:center; gap:8px; font-size:11px; color:var(--fg2)}
.rec-bars .rl{width:150px; flex:none; font-family:var(--x-mono, ui-monospace, monospace)}
.rec-bars .meter{flex:1; height:6px; border-radius:4px; background:var(--panel); overflow:hidden; display:block}
.rec-bars .meter i{display:block; height:100%; background:var(--accent); border-radius:4px; transition:width 300ms var(--spring-std, ease)}
.rec-bars .meter i.m2{background:var(--data, var(--accent))}
.rec-bars .rv{width:56px; text-align:right; flex:none; font-family:var(--x-mono, ui-monospace, monospace)}
.rec-row .cnt{font-size:11px; color:var(--fg3)}
.spin{animation:spin 900ms linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
</style>
