<script setup>
import { ref, computed, onMounted } from 'vue'

/** M1 占位总览：集群健康概要 + 档案（全部真实数据，验证 es:request 数据通路）；完整总览在 M2 交付 */
const health = ref(null)
const root = ref(null)
const error = ref('')

const buildDate = computed(() =>
  root.value && root.value.version ? root.value.version.build_date.slice(0, 10) : null)

onMounted(async () => {
  const [h, r] = await Promise.all([
    window.obsidian.esRequest({ method: 'GET', path: '/_cluster/health' }),
    window.obsidian.esRequest({ method: 'GET', path: '/' })
  ])
  if (h.ok) health.value = h.data
  if (r.ok) root.value = r.data
  if (!h.ok) error.value = h.error || ('HTTP ' + h.status)
})

function stClass(s) {
  return s === 'green' ? 'st-green' : s === 'yellow' ? 'st-yellow' : 'st-red'
}
</script>

<template>
  <div>
    <div v-if="error" class="error-line">
      <svg class="ic" style="flex:none"><use href="#i-alert"/></svg><span>健康查询失败：{{ error }}</span>
    </div>

    <template v-if="health">
      <div class="info-row">
        <div class="info-card">
          <div class="k">集群状态</div>
          <div class="v"><span :class="stClass(health.status)" style="text-transform:uppercase">{{ health.status }}</span></div>
        </div>
        <div class="info-card"><div class="k">节点</div><div class="v tnum">{{ health.number_of_nodes }}</div></div>
        <div class="info-card"><div class="k">活跃分片</div><div class="v tnum">{{ health.active_shards }}<small>主 {{ health.active_primary_shards }}</small></div></div>
        <div class="info-card"><div class="k">未分配</div><div class="v tnum">{{ health.unassigned_shards }}<small>迁移 {{ health.relocating_shards }} · 初始化 {{ health.initializing_shards }}</small></div></div>
      </div>

      <div class="panel-card">
        <div class="panel-head"><svg><use href="#i-db"/></svg>集群档案</div>
        <div class="kv-grid">
          <div class="kv"><span class="k">集群名</span><span class="v">{{ health.cluster_name }}</span></div>
          <div class="kv"><span class="k">集群 UUID</span><span class="v mono">{{ health.cluster_uuid }}</span></div>
          <div class="kv"><span class="k">ES 版本</span><span class="v mono">{{ root && root.version ? root.version.number : '—' }}</span></div>
          <div class="kv"><span class="k">Lucene</span><span class="v mono">{{ root && root.version ? root.version.lucene_version : '—' }}</span></div>
          <div class="kv"><span class="k">构建日期</span><span class="v tnum">{{ buildDate || '—' }}</span></div>
          <div class="kv"><span class="k">节点名</span><span class="v">{{ root ? root.name : '—' }}</span></div>
          <div class="kv"><span class="k">数据节点</span><span class="v tnum">{{ health.number_of_data_nodes }}</span></div>
          <div class="kv"><span class="k">待处理任务</span><span class="v tnum">{{ health.number_of_pending_tasks }}</span></div>
        </div>
      </div>
    </template>

    <div class="milestone-line" style="margin-top:16px">
      <svg class="ic" style="width:13px;height:13px"><use href="#i-check"/></svg>
      <span><b>M1 已交付</b> 壳工程 · 连接管理 · ESClient 适配层 · 三主题 · 数据通路</span>
      <span style="margin-left:auto"><b>下一站 M2</b> 总览色带 · 分片矩阵 · 索引运维</span>
    </div>
  </div>
</template>
