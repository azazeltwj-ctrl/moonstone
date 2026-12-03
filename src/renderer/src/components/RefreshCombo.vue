<script setup>
import { ref, computed } from 'vue'
import MenuPopover from './MenuPopover.vue'

/**
 * 统一刷新组合控件：
 * 主按钮 = 立即刷新一次；▾ = 自动刷新频率菜单（「关」在首位，当前项 accent+✓）。
 * 自动开启时当前频率常驻显示在三角侧——不点菜单也知道在不在刷、多久刷。
 * 每页独立实例 + 独立 storage-key，页面间零联动（M4 二轮定案）。
 * 用法：<RefreshCombo storage-key="ob-idx-auto" v-model:auto-ms="ms" :options="[0,5000,15000,30000,60000]"
 *                      :busy="inflight" @refresh="manual" @change="restartAuto" />
 */
const props = defineProps({
  autoMs: { type: Number, required: true },
  options: { type: Array, default: () => [0, 5000, 15000, 30000, 60000] },
  storageKey: { type: String, required: true },
  busy: { type: Boolean, default: false },
  label: { type: String, default: '刷新' }
})
const emit = defineEmits(['update:autoMs', 'change', 'refresh'])

const menuRef = ref(null)
const labelOf = (ms) => (ms === 0 ? '关' : `${ms / 1000}s`)
const items = computed(() => props.options.map((ms) => ({
  id: String(ms),
  label: labelOf(ms),
  active: props.autoMs === ms,
  title: ms === 0 ? '关闭自动刷新' : `每 ${ms / 1000} 秒自动刷新`
})))
const triLabel = computed(() => (props.autoMs > 0 ? `${props.autoMs / 1000}s ▾` : '▾'))

function onPick(id) {
  const ms = Number(id)
  if (ms === props.autoMs) return
  emit('update:autoMs', ms)
  try { localStorage.setItem(props.storageKey, String(ms)) } catch { /* 无痕环境忽略 */ }
  emit('change', ms)
}
function toggleMenu(e) { menuRef.value && menuRef.value.toggle(e) }
</script>

<template>
  <span class="rc" :class="{ busy }">
    <button type="button" class="rc-main" :disabled="busy" title="立即刷新" @click="emit('refresh')">
      <svg class="ic"><use href="#i-rotate"/></svg>{{ label }}
    </button>
    <button type="button" class="rc-tri" title="自动刷新频率" @click.stop="toggleMenu">{{ triLabel }}</button>
    <MenuPopover ref="menuRef" no-teleport :items="items" @select="onPick" />
  </span>
</template>
