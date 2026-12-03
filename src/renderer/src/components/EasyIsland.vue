<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { mountEasyUI } from '../../../easyui/index.js'

/**
 * Vue ↔ React 岛通用挂载桥：任意 easyui 岛组件的 Vue 包装。
 * islandProps 变化 → mountEasyUI 同容器重 render（复用 root，岛内 props 动画生效）。
 * 事件直接放 islandProps.onXxx 回调（React 约定），数据进/事件出，岛无状态。
 */
const props = defineProps({
  component: { type: [Object, Function], required: true },
  islandProps: { type: Object, default: () => ({}) },
  tag: { type: String, default: 'div' }
})
const el = ref(null)
let un = null
function render() {
  if (!el.value) return
  un = mountEasyUI(props.component, el.value, { props: props.islandProps })
}
watch(() => props.islandProps, () => render(), { deep: true })
onMounted(render)
onBeforeUnmount(() => { if (un) { un(); un = null } })
</script>
<template>
  <component :is="tag" ref="el" class="easy-island" />
</template>
<style scoped>
.easy-island{display:contents}
</style>
