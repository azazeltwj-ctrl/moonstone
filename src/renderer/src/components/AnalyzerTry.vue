<script setup>
import { ref } from 'vue'

/* 在线试分词（可复用）：POST /_analyze，analyzer 失败自动降级 tokenizer（icu 等只注册 tokenizer） */
const props = defineProps({ analyzers: { type: Array, default: () => [] } })

const analyzer = ref(props.analyzers[0] || 'standard')
const text = ref('中文分词测试：月光石观测台')
const busy = ref(false)
const tokens = ref(null)
const error = ref('')

async function run() {
  if (!analyzer.value.trim()) return
  busy.value = true
  error.value = ''
  tokens.value = null
  try {
    const name = analyzer.value.trim()
    const call = (kind) => window.obsidian.esRequest({ method: 'POST', path: '/_analyze', body: JSON.stringify({ [kind]: name, text: text.value }) })
    let r = await call('analyzer')
    // 插件可能只注册 tokenizer 而无全局 analyzer（如 icu → icu_tokenizer）——失败自动降级
    if (!r.ok && /failed to find global analyzer/i.test(r.data && r.data.error && r.data.error.reason || '')) {
      r = await call('tokenizer')
    }
    if (r.ok && r.data && r.data.tokens) tokens.value = r.data.tokens
    else error.value = (r.data && r.data.error && (r.data.error.reason || r.data.error.type)) || ('HTTP ' + (r.status || ''))
  } finally { busy.value = false }
}
</script>

<template>
  <div class="try-panel">
    <div v-if="analyzers.length" class="try-chips">
      <button v-for="a in analyzers" :key="a" type="button" class="try-chip mono" :class="{ on: analyzer === a }" @click="analyzer = a">{{ a }}</button>
    </div>
    <div class="try-line">
      <span class="try-lbl">analyzer</span>
      <input v-model="analyzer" class="mono" spellcheck="false" @keydown.enter="run">
      <button type="button" class="btn xs primary" :disabled="busy" @click="run">{{ busy ? '分析中…' : '分析' }}</button>
    </div>
    <div class="try-line">
      <span class="try-lbl">text</span>
      <input v-model="text" spellcheck="false" @keydown.enter="run">
    </div>
    <div v-if="error" class="tls-warn" style="margin:2px 0 0">{{ error }}</div>
    <div v-if="tokens" class="try-tokens">
      <span v-for="(tk, i) in tokens" :key="i" class="try-tok" :title="tk.type">{{ tk.token }}</span>
      <span v-if="!tokens.length" style="color:var(--fg3); font-size:12px">无 token 输出</span>
    </div>
  </div>
</template>

<style scoped>
.try-panel{background:var(--chrome); border:1px solid var(--border); border-radius:8px; padding:9px 11px; display:flex; flex-direction:column; gap:7px}
.try-chips{display:flex; gap:6px; flex-wrap:wrap}
.try-chip{font-size:11.5px; color:var(--fg2); background:var(--panel); border:1px solid var(--border); border-radius:5px; padding:3px 9px; cursor:pointer; transition:color .15s, border-color .15s}
.try-chip:hover{color:var(--accent); border-color:var(--accent)}
.try-chip.on{color:var(--accent); border-color:var(--accent); background:var(--accent-soft)}
.try-line{display:flex; align-items:center; gap:8px}
.try-lbl{flex:none; width:58px; font-size:11.5px; color:var(--fg3)}
.try-line input{flex:1; background:var(--panel); border:1px solid var(--border); border-radius:7px; padding:6px 10px; font-size:12px; color:var(--fg)}
.try-line input:focus{outline:none; border-color:var(--accent)}
.try-tokens{display:flex; gap:6px; flex-wrap:wrap; padding-top:2px}
.try-tok{font-size:12px; color:var(--fg); background:var(--accent-soft); border-radius:5px; padding:3px 9px; font-family:ui-monospace,'Cascadia Mono',Consolas,monospace}
</style>
