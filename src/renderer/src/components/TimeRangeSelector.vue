<script setup>
/**
 * 统一时间范围选择器：seg 胶囊，与 RefreshCombo 同族语言。
 * 选项由页面注入 [{id, label, ms}]（id 持久化到 storage-key，ms 供页面算窗口）。
 * 用法：<TimeRangeSelector storage-key="ob-dash-span" v-model="spanId" :options="SPANS" @change="fn" />
 */
const props = defineProps({
  modelValue: { type: String, required: true },
  options: { type: Array, default: () => [] },
  storageKey: { type: String, required: true },
  label: { type: String, default: '时间范围' },
  disabled: { type: Boolean, default: false }
})
const emit = defineEmits(['update:modelValue', 'change'])

function pick(o) {
  if (props.disabled || o.id === props.modelValue) return
  emit('update:modelValue', o.id)
  try { localStorage.setItem(props.storageKey, o.id) } catch { /* 无痕环境忽略 */ }
  emit('change', o)
}
</script>

<template>
  <span class="tr-sel">
    <span class="ctl-lbl">{{ label }}</span>
    <span class="seg">
      <button v-for="o in options" :key="o.id" type="button" :class="{ on: modelValue === o.id }"
        :disabled="disabled" :title="o.title || `查看最近 ${o.label}`" @click="pick(o)">{{ o.label }}</button>
    </span>
  </span>
</template>
