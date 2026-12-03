<script setup>
import { computed, ref, watch, nextTick } from 'vue'
import Modal from './Modal.vue'
import { useClusterStore, baseName } from '../stores/cluster.js'
import { useUiStore } from '../stores/ui.js'

/**
 * 分片矩阵：行为索引（按基础名分组折叠），列为节点 + 未分配伪列。
 * 主分片实底 / 副本描边 / 未分配黄块 / 迁移中绿；列头三色 meter（CPU/heap/磁盘）。
 * 未分配格点击 → allocation explain 弹层 + 重试分配。
 * highlight：外部（索引页）传入要聚焦的索引名 → 展开所属组并滚动高亮。
 */
const props = defineProps({ highlight: { type: String, default: '' } })
const cs = useClusterStore()
const ui = useUiStore()

const flashBase = ref('')
watch(() => props.highlight, async (idx) => {
  if (!idx) return
  const base = baseName(idx)
  cs.collapsedGroups[base] = false
  await nextTick()
  const el = document.getElementById('mgrp-' + CSS.escape(base))
  if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  flashBase.value = base
  setTimeout(() => { if (flashBase.value === base) flashBase.value = '' }, 1800)
})

const explainOpen = ref(false)
const explainBusy = ref(false)
const explain = ref(null)     // { shard, res|error }

const meterClass = (pct, hotAt = 85) => (pct == null ? '' : pct >= 90 ? 'hot' : pct >= hotAt ? 'warn' : '')

const cellTitle = (c) => {
  const kind = c.prirep === 'p' ? 'P' : 'R'
  if (c.state === 'UNASSIGNED') return `${kind}${c.shard} · ${c.index} · 未分配（${c['unassigned.reason'] || '?'}）`
  const size = c.store || ''
  return `${kind}${c.shard} · ${size} · ${c.node || '?'}${c.state === 'RELOCATING' ? ' · 迁移中' : c.state === 'INITIALIZING' ? ' · 初始化' : ''}`
}

async function openExplain(c) {
  explain.value = { shard: c, res: null, error: '' }
  explainOpen.value = true
  explainBusy.value = true
  const r = await cs.explainShard(c)
  explainBusy.value = false
  if (r.ok) explain.value.res = r.data
  else explain.value.error = r.error || ('HTTP ' + r.status)
}

const rerouteOpen = ref(false)
const rerouteBusy = ref(false)
async function doReroute() {
  rerouteBusy.value = true
  const r = await cs.rerouteRetryFailed()
  rerouteBusy.value = false
  rerouteOpen.value = false
  ui.toast(r.ok ? '已提交重试分配（retry_failed）' : ('重试失败：' + r.error), r.ok ? 'ok' : 'err')
  if (r.ok) cs.refresh()
}

const explainReason = computed(() => {
  const r = explain.value && explain.value.res
  if (!r) return ''
  const parts = []
  if (r.unassigned_info && r.unassigned_info.reason) parts.push('原因 ' + r.unassigned_info.reason)
  if (r.node_allocation_decisions) {
    for (const d of r.node_allocation_decisions) {
      for (const dec of d.deciders || []) {
        if (dec.decision === 'NO') parts.push(`${d.node_name}: ${dec.explanation}`)
      }
    }
  }
  return parts.slice(0, 4).join(' ｜ ')
})
</script>

<template>
  <div class="panel-card">
    <div class="panel-head">
      <svg><use href="#i-layers"/></svg>分片矩阵
      <span class="hint">主分片实底 · 副本描边 · 未分配黄块 · 点组名折叠 · 未分配格点击看原因</span>
    </div>
    <div class="matrix-scroll">
      <table class="ob-matrix">
        <thead>
          <tr>
            <th style="width:210px">索引</th>
            <th v-for="n in cs.matrixNodes" :key="n.name" style="min-width:104px">
              <div class="nhead">
                <span class="nn" :class="{ hot: (n.cpuPct || 0) >= 90 }">{{ n.name }}<template v-if="n.cpuPct != null"> · {{ n.cpuPct }}%</template></span>
                <span class="meter"><i :class="meterClass(n.cpuPct, 85)" :style="{ width: (n.cpuPct || 0) + '%' }"></i></span>
                <span class="meter"><i class="m2" :class="meterClass(n.heapPct, 85)" :style="{ width: (n.heapPct || 0) + '%' }"></i></span>
                <span class="meter"><i class="m3" :class="meterClass(n.diskPct)" :style="{ width: (n.diskPct || 0) + '%' }"></i></span>
              </div>
            </th>
            <th style="min-width:88px"><div class="nhead"><span class="nn" style="color:var(--yellow)">未分配 · {{ cs.unassignedShards.length }}</span></div></th>
          </tr>
        </thead>
        <tbody>
          <template v-for="g in cs.matrixGroups" :key="g.base">
            <tr class="grp" :class="{ open: !cs.collapsedGroups[g.base], flash: flashBase === g.base }" :id="'mgrp-' + g.base" @click="cs.toggleGroup(g.base)">
              <td class="idx">
                <svg><use href="#i-chev-d"/></svg>{{ g.base }}<span class="cnt">{{ g.count }} 个索引</span>
              </td>
              <td v-for="n in cs.matrixNodes" :key="'g' + n.name"></td>
              <td></td>
            </tr>
            <template v-if="!cs.collapsedGroups[g.base]">
              <tr v-for="row in g.indices" :key="row.index" class="sub">
                <td class="idx">{{ row.index }}</td>
                <td v-for="n in cs.matrixNodes" :key="row.index + n.name">
                  <div
                    v-for="c in row.cells.filter((x) => x.node === n.name)" :key="c.prirep + c.shard"
                    class="shard" :class="{ p: c.prirep === 'p' && c.state === 'STARTED', r: c.prirep === 'r' && c.state === 'STARTED', rel: c.state === 'RELOCATING' || c.state === 'INITIALIZING' }"
                    :title="cellTitle(c)"
                  >{{ (c.prirep === 'p' ? 'P' : 'R') + c.shard }}{{ c.state === 'RELOCATING' ? ' ⟳' : '' }}</div>
                </td>
                <td>
                  <div
                    v-for="c in row.cells.filter((x) => x.state === 'UNASSIGNED')" :key="'u' + c.prirep + c.shard"
                    class="shard u" :title="cellTitle(c)" @click="openExplain(c)"
                  >{{ (c.prirep === 'p' ? 'P' : 'R') + c.shard }}</div>
                </td>
              </tr>
            </template>
          </template>
          <tr v-if="!cs.shards.length">
            <td style="padding:16px 14px; color:var(--fg3)">暂无分片数据…</td>
          </tr>
        </tbody>
      </table>
      <div class="ob-legend">
        <span><span class="sw" style="background:var(--accent)"></span>主分片</span>
        <span><span class="sw" style="background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--border)"></span>副本</span>
        <span><span class="sw" style="background:rgba(224,174,77,.75)"></span>未分配</span>
        <span><span class="sw" style="background:rgba(62,189,114,.5)"></span>迁移/初始化</span>
        <span style="margin-left:auto">列头三色条 = CPU / heap / 磁盘</span>
      </div>
    </div>

    <Modal
      v-if="explainOpen" title="未分配分片 · allocation explain" icon="i-alert"
      :confirm-text="'重试分配…'" @confirm="explainOpen = false; rerouteOpen = true" @close="explainOpen = false"
    >
      <template #body>
        <div v-if="explainBusy">查询中…</div>
        <template v-else>
          <div style="font-family:var(--x-mono, ui-monospace, monospace); font-size:12.5px">
            {{ explain.shard.index }} · {{ explain.shard.prirep === 'p' ? 'primary' : 'replica' }}[{{ explain.shard.shard }}]
          </div>
          <div v-if="explain.error" class="tls-warn" style="margin-top:8px">{{ explain.error }}</div>
          <template v-else>
            <div style="margin-top:8px; font-size:12.5px; color:var(--fg2)">{{ explainReason || '未返回明确的分配决策说明。' }}</div>
            <div style="margin-top:8px; font-size:11.5px; color:var(--fg3)">重试分配将对全集群执行 POST _cluster/reroute?retry_failed=true。</div>
          </template>
        </template>
      </template>
    </Modal>

    <Modal
      v-if="rerouteOpen" title="重试失败分配" icon="i-alert" danger
      confirm-text="确认重试" :busy="rerouteBusy" @confirm="doReroute" @close="rerouteOpen = false"
    >
      <template #body>
        <div>将对本集群执行 <b class="mono">POST _cluster/reroute?retry_failed=true</b>，重新尝试所有被标记为分配失败的分片。</div>
        <div class="warn-line" style="margin-top:8px">该操作在节点磁盘水位等根因未解除前可能再次失败，确认继续？</div>
      </template>
    </Modal>
  </div>
</template>
