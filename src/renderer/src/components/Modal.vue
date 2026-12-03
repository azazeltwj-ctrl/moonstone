<script setup>
/**
 * 通用弹层：标题/正文 slot/确认钮（可 danger）。
 * 用法：<Modal v-if="show" title="…" confirm-text="删除" danger @confirm="…" @close="show=false">
 *         <template #body>…（如 delete 需输入索引名的自定义内容）</template>
 *       </Modal>
 */
defineProps({
  title: { type: String, required: true },
  icon: { type: String, default: 'i-alert' },
  confirmText: { type: String, default: '确认' },
  cancelText: { type: String, default: '取消' },
  danger: { type: Boolean, default: false },
  confirmDisabled: { type: Boolean, default: false },
  busy: { type: Boolean, default: false }
, bodyScroll: { type: Boolean, default: true }, wide: { type: Boolean, default: false } })
const emit = defineEmits(['confirm', 'close'])
</script>

<template>
  <div class="ob-mask" @click.self="emit('close')">
    <div class="ob-modal" :class="{ wide }">
      <div class="mh" :class="{ 'mh-danger': danger }">
        <svg><use :href="'#' + icon"/></svg>
        <slot name="title">{{ title }}</slot>
      </div>
      <div class="mb" :class="{ noscroll: !bodyScroll }"><slot name="body" /></div>
      <div class="mf">
        <button type="button" class="btn" :disabled="busy" @click="emit('close')">{{ cancelText }}</button>
        <button
          type="button" class="btn" :class="danger ? 'danger' : 'primary'"
          :disabled="busy || confirmDisabled" @click="emit('confirm')"
        >{{ busy ? '执行中…' : confirmText }}</button>
      </div>
    </div>
  </div>
</template>
