<script setup>
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useUiStore } from '../stores/ui.js'
import { useClusterStore } from '../stores/cluster.js'

/** 全局命令面板（Ctrl/Cmd+K）：导航跳转 + 常用动作，模糊过滤 + 键盘导航 */
const ui = useUiStore()
const cs = useClusterStore()
const emit = defineEmits(['close'])

const q = ref('')
const sel = ref(0)
const inputEl = ref(null)

const commands = computed(() => [
  ...[
    ['overview', '总览'], ['indices', '索引'], ['templates', '模板'], ['nodes', '节点'],
    ['dashboard', '仪表盘'], ['alerts', '告警'], ['config', '配置'], ['console', '控制台'], ['snapshots', '快照']
  ].map(([id, label]) => ({
    id: 'nav:' + id, icon: 'i-chev-r', label: '前往 · ' + label,
    run: () => { ui.activeView = id }
  })),
  { id: 'act:refresh', icon: 'i-rotate', label: '刷新集群数据', run: () => cs.refresh() },
  { id: 'act:health', icon: 'i-heart', label: '查看集群健康（跳转总览）', run: () => { ui.activeView = 'overview' } },
  ...[['glacial', '冰川'], ['obsidian', '曜石']].map(([t, label]) => ({
    id: 'theme:' + t, icon: 'i-spark', label: '主题 · ' + label,
    run: () => ui.setTheme(t)
  })),
  { id: 'act:disconnect', icon: 'i-x', label: '断开当前连接', danger: true, run: () => ui.disconnect() }
])

const filtered = computed(() => {
  const qv = q.value.trim().toLowerCase()
  if (!qv) return commands.value
  return commands.value.filter((c) => (c.label + c.id).toLowerCase().includes(qv))
})

function move(d) {
  if (!filtered.value.length) return
  sel.value = (sel.value + d + filtered.value.length) % filtered.value.length
  nextTick(() => {
    const el = document.querySelector('.cmdp-item.on')
    el && el.scrollIntoView({ block: 'nearest' })
  })
}
function run(item) {
  item.run()
  emit('close')
}
function onKey(e) {
  if (e.key === 'ArrowDown') { move(1); e.preventDefault() }
  else if (e.key === 'ArrowUp') { move(-1); e.preventDefault() }
  else if (e.key === 'Enter') { const it = filtered.value[sel.value]; if (it) run(it); e.preventDefault() }
  else if (e.key === 'Escape') { emit('close'); e.preventDefault() }
}
onMounted(() => nextTick(() => inputEl.value && inputEl.value.focus()))
</script>

<template>
  <div class="cmdp-mask" @click.self="emit('close')" @keydown="onKey">
    <div class="cmdp">
      <input ref="inputEl" v-model="q" class="cmdp-input" type="text" placeholder="输入命令或页面名称…" @keydown="onKey" spellcheck="false">
      <div class="cmdp-list">
        <div v-for="(c, i) in filtered" :key="c.id" class="cmdp-item" :class="{ on: i === sel, danger: c.danger }" @click="run(c)" @mousemove="sel = i">
          <svg class="ic"><use :href="'#' + c.icon"/></svg>{{ c.label }}
        </div>
        <div v-if="!filtered.length" class="cmdp-item dim">没有匹配的命令</div>
      </div>
      <div class="cmdp-foot">↑↓ 选择 · Enter 执行 · Esc 关闭</div>
    </div>
  </div>
</template>

<style scoped>
.cmdp-mask{position:fixed; inset:0; background:rgba(8,6,12,.55); z-index:400; display:flex; justify-content:center; align-items:flex-start; padding-top:12vh}
.cmdp{width:min(560px, calc(100vw - 48px)); background:var(--chrome); border:1px solid var(--border);
  border-radius:14px; box-shadow:0 24px 64px rgba(0,0,0,.5); overflow:hidden}
.cmdp-input{width:100%; border:none; background:transparent; padding:15px 18px; font-size:14.5px; color:var(--fg); outline:none; border-bottom:1px solid var(--border)}
.cmdp-list{max-height:46vh; overflow:auto; padding:6px}
.cmdp-item{display:flex; align-items:center; gap:10px; padding:9px 12px; border-radius:8px; font-size:13px; color:var(--fg2); cursor:pointer}
.cmdp-item .ic{width:14px; height:14px; color:var(--fg3)}
.cmdp-item.on{background:var(--accent-soft); color:var(--fg)}
.cmdp-item.on .ic{color:var(--accent)}
.cmdp-item.danger{color:var(--red)}
.cmdp-item.dim{color:var(--fg3); cursor:default}
.cmdp-foot{padding:8px 14px; font-size:11px; color:var(--fg3); border-top:1px solid var(--border)}
</style>
