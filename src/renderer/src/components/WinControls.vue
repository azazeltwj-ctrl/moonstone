<script setup>
import { ref, onMounted } from 'vue'

/** 自绘窗口控制钮（titleBarStyle hidden）：最小化 / 最大化还原 / 关闭
 *  浏览器在线体验（window.obsidian.surface==='browser'）下整组隐藏——窗口操作是桌面专属 */
const inBrowser = typeof window !== 'undefined' && window.obsidian && window.obsidian.surface === 'browser'
const maximized = ref(false)
onMounted(() => { if (!inBrowser) window.obsidian.onWinMaximize((v) => { maximized.value = !!v }) })
const doMin = () => window.obsidian.winMinimize()
const doMax = () => window.obsidian.winToggleMaximize()
const doClose = () => window.obsidian.winClose()
</script>

<template>
  <div v-if="!inBrowser" class="win-controls">
    <button type="button" aria-label="最小化" @click="doMin">
      <svg viewBox="0 0 12 12"><path d="M1 6h10" stroke="currentColor" stroke-width="1.2" fill="none"/></svg>
    </button>
    <button type="button" :aria-label="maximized ? '还原' : '最大化'" @click="doMax">
      <svg v-if="!maximized" viewBox="0 0 12 12"><rect x="1.5" y="1.5" width="9" height="9" rx="1" stroke="currentColor" stroke-width="1.2" fill="none"/></svg>
      <svg v-else viewBox="0 0 12 12"><rect x="1.5" y="3.5" width="7" height="7" rx="1" stroke="currentColor" stroke-width="1.2" fill="none"/><path d="M3.5 3.5v-1a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1" stroke="currentColor" stroke-width="1.2" fill="none"/></svg>
    </button>
    <button type="button" class="close" aria-label="关闭" @click="doClose">
      <svg viewBox="0 0 12 12"><path d="M1.5 1.5l9 9m0-9-9 9" stroke="currentColor" stroke-width="1.2" fill="none"/></svg>
    </button>
  </div>
</template>
