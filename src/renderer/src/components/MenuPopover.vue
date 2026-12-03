<script setup>
import { ref, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'

/**
 * 轻量弹出菜单（fixed 定位，teleport 到 body，避免被容器裁剪）。
 * 用法：<button @click="menu.open($event)">…</button>
 *       <MenuPopover ref="menu" :items="[{id,label,danger?,icon?,title?,sep?}]" @select="fn" align="right" />
 * noTeleport：原地渲染（menu-anchor relative 内 absolute 定位），供工具栏组合按钮等场景。
 */
const { items, align, noTeleport } = defineProps({
  items: { type: Array, default: () => [] },
  align: { type: String, default: 'right' },  // right | left
  noTeleport: { type: Boolean, default: false }
})
const emit = defineEmits(['select'])

const open = ref(false)
const style = ref({})
const rootEl = ref(null)
let anchorEl = null

watch(open, (v) => { if (v) nextTick(place) })
function toggle(e) {
  console.log('[menu-pop] toggle called, will open:', !open.value)
  if (open.value) return close()
  anchorEl = e.currentTarget
  open.value = true
  nextTick(place)
}
function place() {
  console.log('[menu-pop] place, rootEl:', !!rootEl.value)
  if (!anchorEl || !rootEl.value) return
  const r = anchorEl.getBoundingClientRect()
  const h = rootEl.value.offsetHeight || 180
  const top = Math.min(r.bottom + 6, window.innerHeight - h - 10)
  const left = align === 'left'
    ? Math.max(10, r.left)
    : Math.max(10, r.right - (rootEl.value.offsetWidth || 160))
  style.value = { top: top + 'px', left: left + 'px' }
}
function close() { console.log('[menu-pop] close called'); open.value = false }
function onDoc(e) {
  if (open.value && rootEl.value && !rootEl.value.contains(e.target) && anchorEl && !anchorEl.contains(e.target)) close()
}
function pick(it) {
  if (it.disabled) return
  close()
  emit('select', it.id)
}
onMounted(() => document.addEventListener('click', onDoc))
onBeforeUnmount(() => document.removeEventListener('click', onDoc))

defineExpose({ toggle, close })
</script>

<template>
  <teleport to="body" :disabled="noTeleport">
    <div v-show="open" ref="rootEl" class="menu-pop" :class="{ inline: noTeleport }" :style="noTeleport ? {} : style">
      <template v-for="(it, i) in items" :key="i">
        <div v-if="it.sep" class="sep"></div>
        <button v-else type="button" class="mi" :class="{ danger: it.danger, active: it.active, warn: it.tone === 'warn', ok: it.tone === 'ok' }" :title="it.title" @click="pick(it)">
          <svg v-if="it.icon"><use :href="'#' + it.icon"/></svg>{{ it.label }}
        </button>
      </template>
    </div>
  </teleport>
</template>
