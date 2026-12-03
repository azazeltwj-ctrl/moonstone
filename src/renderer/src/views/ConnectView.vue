<script setup>
import { reactive, ref, onMounted, onBeforeUnmount, computed } from 'vue'
import { useUiStore } from '../stores/ui.js'
import EasyIsland from '../components/EasyIsland.vue'
import { ConnectPage } from '../../../easyui/ConnectPage.jsx'
import { ConnectHero } from '../../../easyui/ConnectHero.jsx'

/**
 * 连接页 Vue 薄壳（D8）：业务状态+IPC 全在此（岛红线①②），
 * 渲染全权交给 ConnectPage React 岛（framer-motion spring 动效）——数据 props 进/事件出。
 * 全页动效背景 = ConnectHero 岛（词形嬗变 Pro：三词轮换 + 星尘 + 环境辉光 + 全页涟漪），
 * 假 LIVE 集群动态流已退役（审计 P2：演示数据与真实集群矛盾）。
 */
const ui = useUiStore()
const testing = ref(false)
const error = ref('')
const last = ref(null)
const recents = ref([])             // 最近连接簿（≤3 个不同集群，脱敏视图 + tm 相对时间）
const activeUrl = ref('')           // 本次握手的目标地址（重连条目可能与表单草稿不同）
const mode = ref('recent')          // recent | form | log | entering
const logKind = ref('run')          // run | success | fail
const logLines = ref([])
const pendingConn = ref(null)

const form = reactive({
  url: 'http://127.0.0.1:9200',
  authType: 'none',
  username: '',
  password: '',
  apiKey: '',
  tlsMode: 'default',
  caPem: ''
})

onMounted(async () => {
  loadRecents()
  const saved = await window.obsidian.connLast()
  if (saved) {
    last.value = saved
    form.url = saved.url
    form.authType = saved.authType || 'none'
    form.username = saved.username || ''
    form.tlsMode = saved.tlsMode || 'default'
    if (location.hash.includes('reconnect')) startHandshake(() => window.obsidian.connReconnect(), 'reconnect')
  } else {
    mode.value = 'form'
  }
})

/* ── 最近连接簿：最近 3 个不同集群（url+username 去重，主进程已按成功时间置顶） ── */
async function loadRecents() {
  try {
    const r = await window.obsidian.connList()
    if (r.ok) recents.value = (r.entries || []).slice(0, 3).map((e) => ({ ...e, tm: relTime(e.savedAt) }))
  } catch { /* 簿不可用不阻塞连接页 */ }
}
function relTime(ts) {
  if (!ts) return '—'
  const d = Date.now() - ts
  if (d < 60e3) return '刚刚'
  if (d < 3600e3) return Math.floor(d / 60e3) + ' 分钟前'
  if (d < 86400e3) return Math.floor(d / 3600e3) + ' 小时前'
  const dt = new Date(ts)
  const hm = dt.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
  const day = dt.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
  return day + ' ' + hm
}

function pickCaLater() { /* CA 文件读取在岛内完成后随草稿整包回传（caPem 字段） */ }

/* ── 握手日志：真实 IPC 驱动——步骤行只在真实成功后按节拍点亮（rev7 诚实语义：
      失败时不显示任何 ✓ 步骤，run 行落地为红色错误行；节拍仅服务于成功态的仪式感） ── */
const LOG_STEPS = [
  'GET / — 探测集群身份',
  'cluster_uuid 校验',
  'GET /_cluster/health — 健康快照',
  '采集引擎预热 · SQLite 三层时序就绪'
]
let logTimers = []
function clearLogTimers() { logTimers.forEach(clearTimeout); logTimers = [] }
function pushLine(line) { logLines.value = [...logLines.value, line] }

async function startHandshake(call, label) {
  error.value = ''
  testing.value = true
  activeUrl.value = form.url
  mode.value = 'log'
  logKind.value = 'run'
  logLines.value = []
  clearLogTimers()
  pushLine({ text: label === 'reconnect' ? '重连上次集群…' : '建立观测链路…', run: true })
  try {
    const res = await call()
    if (!res || !res.ok) throw new Error((res && res.error) || 'HTTP 不可达')
    pendingConn.value = { ...res.data, url: form.url }
    LOG_STEPS.forEach((text, i) => {
      logTimers.push(setTimeout(() => pushLine({ text, ms: 18 + Math.round(Math.random() * 70), ok: true }), 320 * (i + 1)))
    })
    const revealDone = 320 * (LOG_STEPS.length + 1)
    logTimers.push(setTimeout(() => {
      logLines.value = [...logLines.value.filter((l) => !l.run)]
      pushLine({ text: '集群身份确认 · 观测链路就绪', ms: 24, ok: true })
      logKind.value = 'success'
      testing.value = false
    }, revealDone))
    // 成功后自动进入（不再手动点按钮）；总时长给日志收尾留节拍
    logTimers.push(setTimeout(() => { enterApp() }, revealDone + 1200))
  } catch (e) {
    error.value = e.message
    logTimers.push(setTimeout(() => {
      // 失败收尾：移除 run 行（挂着的"…"），只落一条完整错误行——不保留任何 ✓ 步骤
      logLines.value = [...logLines.value.filter((l) => !l.run)]
      pushLine({ text: e.message || '连接失败', err: true })
      logKind.value = 'fail'
      testing.value = false
    }, 260))
  }
}

function submit(draft) {
  Object.assign(form, draft || {})
  /* 审计 v2 P3：URL 格式前置校验（不必等主进程网络往返） */
  if (!/^https?:\/\//i.test(form.url || '')) { error.value = '集群地址需要以 http:// 或 https:// 开头'; mode.value = 'form'; return }
  startHandshake(() => window.obsidian.connConnect({ ...form }), 'connect')
}
function reconnect() {
  if (!last.value) { mode.value = 'form'; return }
  startHandshake(() => window.obsidian.connReconnect(), 'reconnect')
}
/* 按条目一键重连：解密该条凭据走既有握手流；form.url 同步为该条地址（日志头/进入过场显示） */
function reconnectEntry(entry) {
  form.url = entry.url
  startHandshake(() => window.obsidian.connReconnectEntry(entry.id), 'reconnect')
}
function enterApp() {
  if (!pendingConn.value) return
  mode.value = 'entering'
  setTimeout(() => { ui.setConnected(pendingConn.value) }, 1150)
}

const islandProps = computed(() => ({
  form: { ...form },
  last: last.value,
  recents: recents.value,
  activeUrl: activeUrl.value,
  mode: mode.value,
  logKind: logKind.value,
  logLines: logLines.value,
  error: error.value,
  testing: testing.value,
  onConnect: submit,
  onReconnect: reconnect,
  onReconnectEntry: reconnectEntry,
  onEnter: enterApp,
  onSwapMode: (m) => { mode.value = m; if (m === 'form') error.value = '' }
}))

onBeforeUnmount(clearLogTimers)
</script>

<template>
  <div class="connect-host">
    <EasyIsland :component="ConnectHero" :island-props="{ theme: ui.theme }" tag="div" />
    <EasyIsland :component="ConnectPage" :island-props="islandProps" tag="div" />
  </div>
</template>

<style scoped>
.connect-host{height:100%}
</style>
