<script setup>
import { ref, onMounted } from 'vue'

/* 分词能力弹层（集群级·纯展示， P1）：①分词器合集 ②全集群插件明细。
   试分词是操作 → 落控制台快捷请求模板（C1 方案 A）；分词是集群属性而非节点属性（2026-11-02 用户拍板）。 */
const emit = defineEmits(['close'])

const data = ref(null)
const busy = ref(true)
const error = ref('')

onMounted(load)
async function load() {
  busy.value = true
  error.value = ''
  try {
    const r = await window.obsidian.pluginsAll()
    if (r.ok) data.value = r.data
    else error.value = r.error
  } finally { busy.value = false }
}

/* 集群级插件聚合：按 component 去重，标注安装节点数（部分节点安装 = 滚动升级/异构） */
const nodeCount = () => Object.keys((data.value && data.value.nodes) || {}).length
const aggPlugins = () => {
  if (!data.value) return []
  const map = new Map()
  for (const list of Object.values(data.value.nodes || {})) {
    for (const p of list) {
      if (!map.has(p.component)) map.set(p.component, { ...p, nodes: [] })
      map.get(p.component).nodes.push(p)
    }
  }
  return [...map.values()]
    .map((p) => ({ ...p, cnt: p.nodes.length, partial: nodeCount() > 0 && p.nodes.length < nodeCount() }))
    .sort((a, b) => ((b.isAnalysis ? 1 : 0) - (a.isAnalysis ? 1 : 0)) || a.component.localeCompare(b.component))
}
</script>

<template>
  <div class="ob-mask" @click.self="emit('close')">
    <div class="ob-modal glass tok-modal">
      <div class="mh">
        <svg><use href="#i-tag"/></svg>
        <span class="nm">分词能力</span>
        <span class="meta" v-if="data">集群可用分词器 {{ data.analyzers.length }} 个 · 已装插件 {{ aggPlugins().length }} 个</span>
        <span class="meta" v-else-if="busy">加载中…</span>
      </div>
      <div class="mb">
        <div v-if="error" class="tls-warn" style="margin:0 0 10px">{{ error }}</div>
        <div v-if="busy" class="tok-empty"><span class="spin"></span>加载插件清单…</div>
        <template v-else-if="data">
          <!-- ① 集群分词器合集（B4 创建索引向导的地基；试分词 → 控制台「快捷请求」） -->
          <div class="tok-h">① 集群分词器（Mapping analyzer 可用）<span class="hint" style="margin-left:8px; font-weight:400">试分词请用控制台「快捷请求 → POST /_analyze」</span></div>
          <div class="tok-chips">
            <span v-for="a in data.analyzers" :key="a" class="tok-chip mono">{{ a }}</span>
            <span v-if="!data.analyzers.length" style="color:var(--fg3); font-size:12px">未检出分词类插件（内置 standard/keyword 等 analyzer 仍可用）</span>
          </div>

          <!-- ② 已装插件明细（全集群聚合） -->
          <div class="tok-h">② 已装插件（{{ aggPlugins().length }} 个 · 分词类排前）</div>
          <div v-for="p in aggPlugins()" :key="p.component" class="pl-row">
            <span class="pl-tag">{{ p.isAnalysis ? '分词' : '插件' }}</span>
            <span class="pl-nm mono">{{ p.component }}</span>
            <span class="pl-ver">{{ p.version }}</span>
            <span class="pl-desc">{{ p.desc }}</span>
            <span class="pl-nodes" :title="p.nodes.length + ' / ' + nodeCount() + ' 节点安装'">{{ p.cnt }}/{{ nodeCount() }} 节点<template v-if="p.partial"> · 部分节点</template></span>
          </div>
          <div v-if="!aggPlugins().length" class="tok-empty" style="padding:6px 0">未取得插件清单</div>
        </template>
        <div v-else class="tok-empty">插件清单未加载</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tok-modal{width:640px}
.tok-h{font-size:12px; font-weight:650; color:var(--fg2); margin:12px 0 8px}
.tok-modal .tok-h:first-child{margin-top:0}
.tok-chips{display:flex; gap:6px; flex-wrap:wrap}
.tok-chip{font-size:12px; color:var(--fg); background:var(--accent-soft); border-radius:5px; padding:3px 9px; font-family:ui-monospace,'Cascadia Mono',Consolas,monospace}
.tok-empty{color:var(--fg3); font-size:12.5px; padding:4px 0}
.pl-row{display:flex; align-items:center; gap:10px; padding:7px 8px; border-bottom:1px solid var(--border); font-size:12px; flex-wrap:wrap}
.pl-row:last-of-type{border-bottom:none}
.pl-tag{flex:none; font-size:10.5px; font-weight:600; color:var(--violet); background:rgba(167,143,224,.14); border-radius:5px; padding:2px 8px}
.pl-nm{font-weight:600; color:var(--fg)}
.pl-ver{flex:none; font-size:11px; color:var(--fg3)}
.pl-desc{flex:1; min-width:200px; font-size:11.5px; color:var(--fg3); overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.pl-nodes{flex:none; margin-left:auto; font-size:11px; color:var(--fg3); white-space:nowrap}
</style>
