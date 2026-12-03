<script setup>
import { ref, shallowRef, onMounted, onBeforeUnmount, watch } from 'vue'
import { EditorView, keymap, placeholder as cmPlaceholder, lineNumbers } from '@codemirror/view'
import { EditorState, Compartment } from '@codemirror/state'
import { json } from '@codemirror/lang-json'
import { oneDark } from '@codemirror/theme-one-dark'
import { HighlightStyle, syntaxHighlighting, foldGutter, foldAll, unfoldAll } from '@codemirror/language'
import { autocompletion } from '@codemirror/autocomplete'
import { tags as t } from '@lezer/highlight'
import { indentWithTab } from '@codemirror/commands'

/**
 * CM6 JSON 编辑器（受控 value + 双向 emit；Ctrl/Cmd+Enter 发送）。
 * - completions: [{label, detail?, type?}] 词级补全（REST 控制台 body 字段/DSL 关键字）
 * - lineNumbers/fold: 控制台响应面板的 Dev Tools 观感（行号 + 折叠槽）
 */
const props = defineProps({
  modelValue: { type: String, default: '' },
  dark: { type: Boolean, default: true },
  placeholder: { type: String, default: '' },
  fill: { type: Boolean, default: false },
  completions: { type: Array, default: null },
  lineNumbers: { type: Boolean, default: false },
  fold: { type: Boolean, default: false }
})
const emit = defineEmits(['update:modelValue', 'send'])

/* 审计 P2：浅色主题补语法着色（之前 light=无高亮扩展=素文本）——颜色走主题 token */
const lightJsonHl = HighlightStyle.define([
  { tag: [t.propertyName], color: 'var(--accent)' },
  { tag: [t.string], color: 'var(--ok, #0d9e6e)' },
  { tag: [t.number], color: 'var(--warn, #c98a06)' },
  { tag: [t.bool, t.null], color: 'var(--red, #d64545)' }
])
const el = ref(null)
const view = shallowRef(null)
let silent = false
const completionsComp = new Compartment()

function sendOnModEnter() {
  return keymap.of([{ key: 'Mod-Enter', run: () => { emit('send'); return true } }])
}
// fill：编辑器撑满容器、滚动发生在 cm-scroller 内部（默认随内容无限长，会撑破外层布局）
const fillTheme = EditorView.theme({ '&': { height: '100%' }, '.cm-scroller': { overflow: 'auto' } })

/** 词级补全源：光标前 [\w."@$-]+ 为词（容忍 JSON 引号），前缀包含匹配 */
function makeSource(items) {
  return (ctx) => {
    const before = ctx.matchBefore(/[\w."@$-]+/)
    if (!before || (before.from === before.to && !ctx.explicit)) return null
    const quoted = before.text.startsWith('"')
    const word = before.text.slice(quoted ? 1 : 0).toLowerCase()
    const options = (items || [])
      .filter((it) => it.label.toLowerCase().includes(word))
      .slice(0, 14)
      .map((it) => ({ label: it.label, detail: it.detail || '', type: it.type || 'property', apply: it.label }))
    if (!options.length) return null
    return { from: before.from + (quoted ? 1 : 0), options, validFor: /^[\w."@$-]*$/ }
  }
}
function completionsExtension() {
  return props.completions && props.completions.length ? autocompletion({ override: [makeSource(props.completions)], activateOnTyping: true }) : []
}

function makeExtensions() {
  return [
    keymap.of([indentWithTab, sendOnModEnter()]),
    json(),
    EditorView.lineWrapping,
    EditorView.updateListener.of((u) => {
      if (u.docChanged && !silent) emit('update:modelValue', u.state.doc.toString())
    }),
    typeof cmPlaceholder === 'function' && props.placeholder ? cmPlaceholder(props.placeholder) : [],
    props.dark ? [oneDark] : [syntaxHighlighting(lightJsonHl)],
    props.lineNumbers ? lineNumbers() : [],
    props.fold ? foldGutter() : [],
    completionsComp.of(completionsExtension()),
    props.fill ? fillTheme : []
  ]
}

onMounted(() => {
  view.value = new EditorView({
    state: EditorState.create({ doc: props.modelValue, extensions: makeExtensions() }),
    parent: el.value
  })
})

onBeforeUnmount(() => view.value && view.value.destroy())

watch(() => props.modelValue, (v) => {
  const cur = view.value
  if (!cur || v === cur.state.doc.toString()) return
  silent = true
  cur.dispatch({ changes: { from: 0, to: cur.state.doc.length, insert: v || '' } })
  silent = false
})
// 主题切换：oneDark 主题集不支持热换，整实例重建（保留光标位置的文档内容）
watch(() => props.dark, () => {
  const cur = view.value
  if (!cur) return
  const doc = cur.state.doc.toString()
  cur.setState(EditorState.create({ doc, extensions: makeExtensions() }))
})
// 补全项热更新（字段缓存异步就绪后进入）：Compartment 重配置，不动文档
watch(() => props.completions, (items) => {
  const cur = view.value
  if (!cur) return
  cur.dispatch({ effects: completionsComp.reconfigure(completionsExtension()) })
})

defineExpose({
  foldAll: () => view.value && foldAll(view.value),
  unfoldAll: () => view.value && unfoldAll(view.value)
})
</script>

<template>
  <div ref="el" class="cm-host" @keydown.stop />
</template>

<style scoped>
.cm-host{border:1px solid var(--border); border-radius:10px; overflow:hidden; text-align:left}
.cm-host :deep(.cm-editor){font-size:12.5px}
.cm-host :deep(.cm-editor.cm-focused){outline:none}
.cm-host :deep(.cm-gutters){border-right:1px solid var(--border)}
</style>
