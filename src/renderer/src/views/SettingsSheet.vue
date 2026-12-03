<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { useUiStore } from '../stores/ui.js'

/**
 * 设置面板：应用自身设置，壳顶栏齿轮进入。
 * 分区：通用（主题/已存凭据）/ 外发渠道 / 采集驻留 / 关于与安全。
 * 边界：左导航「配置」页=ES 集群域（摘除等），与本面板分离。
 */
const props = defineProps({ open: Boolean })
const emit = defineEmits(['close'])
const ui = useUiStore()

const SECTIONS = [
  { id: 'gen', label: '通用' },
  { id: 'out', label: '外发渠道' },
  { id: 'srv', label: '采集驻留' },
  { id: 'sec', label: '关于与安全' }
]
const sec = ref('gen')
const settings = ref(null)
const dbSize = ref(null)
const appVer = ref('')
const appElectron = ref('')
const RETENTION_OPTS = [
  { id: 7, label: '7 天' },
  { id: 30, label: '30 天' },
  { id: 90, label: '90 天' }
]

const TYPES = [
  { id: 'dingtalk', label: '钉钉机器人', ic: '钉' },
  { id: 'feishu', label: '飞书群机器人', ic: '飞' },
  { id: 'wecom', label: '企业微信群机器人', ic: '企' },
  { id: 'webhook', label: '自定义 Webhook', ic: '⟨⟩' },
  { id: 'email', label: '邮件（SMTP）', ic: '✉' }
]
const typeOf = (id) => TYPES.find((t) => t.id === id) || { ic: '⟨⟩', label: id }

const channels = ref([])
const logRows = ref([])
const editOpen = ref(false)
const draft = ref(null)
/* 检查更新：checking/latest/available/downloading/ready/err */
const upState = ref('')
const upVer = ref('')
const upErr = ref('')
async function doCheck() {
  upErr.value = ''
  upState.value = 'checking'
  const r = await window.obsidian.appCheckUpdate()
  if (!r.ok) { upState.value = 'err'; upErr.value = r.error || '检查失败'; return }
  if (!r.available) { upState.value = 'latest'; return }
  upVer.value = r.version
  upState.value = 'available'
}
async function doDl() {
  upState.value = 'downloading'
  const r = await window.obsidian.appDownloadUpdate()
  if (!r.ok) { upState.value = 'err'; upErr.value = r.error || '下载失败'; return }
  upState.value = 'ready'
}
function doInstall() { window.obsidian.appInstallUpdate() }
const delArm = ref(null)
const testing = ref(null)

async function save(patch) {
  const r = await window.obsidian.settingsSet(patch)
  if (r.ok) settings.value = r.settings
  else ui.toast(r.error || '保存失败', 'err')
}

async function loadAll() {
  const [s, a] = await Promise.all([window.obsidian.settingsGet(), window.obsidian.appInfo()])
  if (s.ok) { settings.value = s.settings; dbSize.value = s.dbSize }
  if (a.ok) { appVer.value = a.version; appElectron.value = a.electron }
  await Promise.all([loadChannels(), loadLog()])
}

async function loadChannels() {
  const r = await window.obsidian.outboundList()
  if (r.ok) { channels.value = r.channels; delArm.value = null }
}
async function loadLog() {
  const r = await window.obsidian.outboundLog()
  if (r.ok) logRows.value = r.rows
}

/* ── 外发渠道 ── */
function addChannel() {
  draft.value = { name: '', type: 'dingtalk', url: '', secret: '', atMobiles: '', keyword: '', enabled: true, keepUrl: false, smtpHost: '', smtpPort: 465, smtpSecure: true, username: '', from: '', to: '' }
  editOpen.value = true
}
function editChannel(c) {
  const base = { id: c.id, name: c.name, type: c.type, url: '', secret: '', atMobiles: c.atMobiles || '', keyword: c.keyword || '', enabled: c.enabled, keepUrl: true }
  if (c.type === 'email') Object.assign(base, { smtpHost: c.smtpHost || '', smtpPort: c.smtpPort || 465, smtpSecure: c.smtpSecure !== false, username: c.username || '', from: c.from || '', to: c.to || '' })
  draft.value = base
  editOpen.value = true
}
async function saveDraft() {
  const d = draft.value
  if (!d.name.trim()) { ui.toast('渠道名称不能为空', 'err'); return }
  if (d.type === 'email') {
    const r = await window.obsidian.outboundSave({
      id: d.id, name: d.name.trim(), type: d.type, enabled: d.enabled,
      smtpHost: d.smtpHost.trim(), smtpPort: Number(d.smtpPort) || 465, smtpSecure: d.smtpSecure,
      username: d.username.trim(), secret: d.secret || undefined,
      from: d.from.trim(), to: d.to.trim(), keyword: d.keyword
    })
    if (r.ok) { editOpen.value = false; channels.value = r.channels; ui.toast('渠道配置已保存（密码加密存储）', 'ok') }
    else ui.toast(r.error || '保存失败', 'err')
    return
  }
  if (!d.keepUrl && !/^https?:\/\/.+/i.test(d.url.trim())) { ui.toast('Webhook 地址需要以 http(s):// 开头', 'err'); return }
  const r = await window.obsidian.outboundSave({
    id: d.id, name: d.name.trim(), type: d.type,
    url: d.keepUrl ? undefined : d.url.trim(),
    secret: d.secret || undefined,
    atMobiles: d.atMobiles, keyword: d.keyword, enabled: d.enabled
  })
  if (r.ok) {
    editOpen.value = false
    channels.value = r.channels
    ui.toast('渠道配置已保存（凭据加密存储）', 'ok')
  } else ui.toast(r.error || '保存失败', 'err')
}
async function toggleCh(c) {
  const r = await window.obsidian.outboundSave({ id: c.id, enabled: !c.enabled })
  if (r.ok) channels.value = r.channels
  else ui.toast(r.error || '保存失败', 'err')
}
async function testCh(c) {
  testing.value = c.id
  const r = await window.obsidian.outboundTest({ id: c.id })
  testing.value = null
  r.ok ? ui.toast(`测试消息已送达 · ${c.name}`, 'ok') : ui.toast(`测试失败：${r.error || ''}`, 'err')
  loadChannels(); loadLog()
}
async function delCh(c) {
  if (delArm.value !== c.id) { delArm.value = c.id; return }
  const r = await window.obsidian.outboundDelete(c.id)
  if (r.ok) { channels.value = r.channels; delArm.value = null; ui.toast('渠道已删除', 'ok') }
  else ui.toast(r.error || '删除失败', 'err')
}

/* ── 通用：清除已存凭据 ── */
async function clearSaved() {
  await window.obsidian.connClearSaved()
  ui.toast('已清除保存的连接凭据', 'ok')
}

const pad = (n) => String(n).padStart(2, '0')
function fmtTs(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
function fmtSize(b) {
  if (!b) return '—'
  return b > 1024 * 1024 * 1024 ? (b / 1024 / 1024 / 1024).toFixed(1) + ' GB' : (b / 1024 / 1024).toFixed(1) + ' MB'
}
const stateLabel = (s) => (s === 'firing' ? '触发' : s === 'test' ? '测试' : '恢复')

function onKey(e) { if (e.key === 'Escape' && props.open) { if (editOpen.value) editOpen.value = false; else emit('close') } }
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

watch(() => props.open, (v) => { if (v) { sec.value = 'gen'; loadAll() } }, { immediate: true })
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="ss-mask" @click.self="emit('close')">
      <div class="ss-card">
        <aside class="st-side">
          <div class="st-title">设置</div>
          <div
            v-for="s in SECTIONS" :key="s.id"
            class="si" :class="{ on: sec === s.id }"
            @click="sec = s.id"
          >{{ s.label }}</div>
        </aside>
        <div class="st-body" v-if="settings">
          <!-- 通用 -->
          <div v-if="sec === 'gen'">
            <div class="card">
              <div class="c-head">外观</div>
              <div class="row"><span class="k">主题</span>
                <span class="opt" :class="{ on: ui.theme === 'glacial' }" @click="ui.setTheme('glacial')">冰川</span>
                <span class="opt" :class="{ on: ui.theme === 'obsidian' }" @click="ui.setTheme('obsidian')">曜石</span>
              </div>
            </div>
            <div class="card">
              <div class="c-head">连接</div>
              <div class="row"><span class="k">已保存的连接凭据</span>
                <button type="button" class="btn danger" @click="clearSaved">清除</button>
              </div>
            </div>
          </div>

          <!-- 外发渠道 -->
          <div v-if="sec === 'out'">
            <div class="card">
              <div class="c-head">外发渠道
                <span class="hint">FIRING / 恢复时推送到 IM 与 Webhook</span>
                <span style="flex:1"></span>
                <button type="button" class="btn primary" @click="addChannel">＋ 添加渠道</button>
              </div>
              <div v-for="c in channels" :key="c.id" class="ch">
                <div class="ch-ic" :class="c.type">{{ typeOf(c.type).ic }}</div>
                <div class="ch-main">
                  <div class="t">{{ c.name }}
                    <span class="pill" :class="c.enabled ? 'ok' : 'off'">{{ c.enabled ? '已启用' : '未启用' }}</span>
                    <span v-if="c.lastOk === true" class="pill ok">✓ {{ fmtTs(c.lastAt) }}</span>
                    <span v-else-if="c.lastOk === false" class="pill err" :title="c.lastError || ''">✕ {{ fmtTs(c.lastAt) }}</span>
                  </div>
                  <div class="d">{{ c.urlMasked }}<template v-if="c.hasSecret"> · 加签</template><template v-if="c.atMobiles"> · @{{ c.atMobiles }}</template></div>
                </div>
                <div class="ch-acts">
                  <button type="button" class="btn xs" @click="toggleCh(c)">{{ c.enabled ? '停用' : '启用' }}</button>
                  <button type="button" class="btn xs" :disabled="testing === c.id" @click="testCh(c)">{{ testing === c.id ? '发送中…' : '测试' }}</button>
                  <button type="button" class="btn xs" @click="editChannel(c)">编辑</button>
                  <button type="button" class="btn xs" :class="{ danger: delArm === c.id }" @click="delCh(c)">{{ delArm === c.id ? '再点确认删除' : '删除' }}</button>
                </div>
              </div>
              <div v-if="!channels.length" class="empty">尚未配置外发渠道</div>
              <div class="rules-line">
                <label class="sw" :class="{ on: settings.notify.onFiring }" @click="save({ notify: { ...settings.notify, onFiring: !settings.notify.onFiring } })"><span class="tr"></span>FIRING 通知</label>
                <label class="sw" :class="{ on: settings.notify.onResolved }" @click="save({ notify: { ...settings.notify, onResolved: !settings.notify.onResolved } })"><span class="tr"></span>恢复通知</label>
                <label class="sw" :class="{ on: settings.notify.dnd }" @click="save({ notify: { ...settings.notify, dnd: !settings.notify.dnd } })"><span class="tr"></span>免打扰 22:00–08:00</label>
                <span style="flex:1"></span>
                <span class="kv">同一事件 30 分钟内不重复推送</span>
              </div>
            </div>
            <div class="card">
              <div class="c-head">发送记录 <span class="hint">最近 5 条</span></div>
              <table class="log">
                <thead><tr><th>时间</th><th>渠道</th><th>事件</th><th>结果</th></tr></thead>
                <tbody>
                  <tr v-for="(r, i) in logRows" :key="i">
                    <td class="mono">{{ fmtTs(r.ts) }}</td>
                    <td>{{ r.channel_name }}</td>
                    <td>{{ stateLabel(r.state) }} · {{ r.rule }}</td>
                    <td><span v-if="r.ok" class="pill ok">✓ 已送达</span><span v-else class="pill err" :title="r.error || ''">✕ 失败</span></td>
                  </tr>
                  <tr v-if="!logRows.length"><td colspan="4" class="empty">暂无发送记录</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <!-- 采集驻留 -->
          <div v-if="sec === 'srv'">
            <div class="card">
              <div class="c-head">采集驻留 <span class="hint">主窗口关闭后采集引擎的运行方式</span><span style="flex:1"></span>
                <span class="pill ok">采集中 · 样本每 15s 入库</span>
              </div>
              <div class="row"><span class="k">关闭主窗口后</span>
                <label class="sw" :class="{ on: settings.closeToTray }" @click="save({ closeToTray: !settings.closeToTray })"><span class="tr"></span>最小化到托盘继续采集</label>
                <span class="kv">关闭后告警照常弹托盘通知</span>
              </div>
              <div class="row"><span class="k">开机自动启动</span>
                <label class="sw" :class="{ on: settings.autoStart }" @click="save({ autoStart: !settings.autoStart })"><span class="tr"></span>随系统登录启动并驻留托盘</label>
              </div>
              <div class="row"><span class="k">点击托盘图标</span>
                <span class="opt" :class="{ on: settings.trayClick === 'show' }" @click="save({ trayClick: 'show' })">显示主窗口</span>
                <span class="opt" :class="{ on: settings.trayClick === 'menu' }" @click="save({ trayClick: 'menu' })">打开菜单</span>
              </div>
              <div class="row"><span class="k">数据保留</span>
                <span v-for="o in RETENTION_OPTS" :key="o.id" class="opt" :class="{ on: Number(settings.retentionDays) === o.id }" @click="save({ retentionDays: o.id })">{{ o.label }}</span>
                <span class="kv">过期自动清理 · 库文件 {{ fmtSize(dbSize) }}</span>
              </div>
            </div>
          </div>

          <!-- 关于与安全 -->
          <div v-if="sec === 'sec'">
            <div class="card">
              <div class="hero">
                <svg viewBox="89 89 334 334" aria-hidden="true"><g fill="var(--accent)"><path d="M380 210.9 A132 132 0 1 1 301.1 131.9 L279.9 190.2 A70 70 0 1 0 321.8 232.1 Z"/><path d="M301.1 131.9 A132 132 0 0 1 380 210.9 L321.8 232.1 A70 70 0 0 0 279.9 190.2 Z" transform="translate(17 -17)"/></g></svg>
                <div><div class="nm">Moonstone</div><div class="v">v{{ appVer || '?' }} · Electron {{ appElectron || '?' }} · SQLite 本地时序</div></div>
              </div>
              <div class="up-row">
                <span v-if="upState === 'checking'" class="up-st">检查中…</span>
                <span v-else-if="upState === 'latest'" class="up-st">已是最新版本</span>
                <span v-else-if="upState === 'available'" class="up-st">新版本 v{{ upVer }} 可用</span>
                <span v-else-if="upState === 'downloading'" class="up-st">正在下载…</span>
                <span v-else-if="upState === 'ready'" class="up-st">已就绪，重启后安装</span>
                <span v-else-if="upState === 'err'" class="up-st err">{{ upErr }}</span>
                <span style="flex:1"></span>
                <button v-if="!upState || upState === 'latest' || upState === 'err'" type="button" class="btn" @click="doCheck">检查更新</button>
                <button v-else-if="upState === 'available'" type="button" class="btn primary" @click="doDl">下载 v{{ upVer }}</button>
                <button v-else-if="upState === 'ready'" type="button" class="btn primary" @click="doInstall">重启并安装</button>
              </div>
              <div class="sec-li"><b>凭据加密存储</b><span>—— 连接凭据与外发渠道密钥经系统级 safeStorage 加密后落盘，界面不明文回显</span></div>
              <div class="sec-li"><b>零遥测 · 零外联</b><span>—— 除你主动配置的告警外发渠道外，不建立任何对外连接</span></div>
              <div class="sec-li"><b>采集数据仅存本机</b><span>—— 指标/事件/任务账本全部写入本机 SQLite，可整目录删除</span></div>
              <div class="sec-li"><b>无对外监听端口</b><span>—— 纯桌面应用，渲染进程不直连 ES，全部请求经主进程代理</span></div>
              <div class="sec-li"><b>离线可用</b><span>—— 无网络环境全部功能可用（外发渠道按需生效）</span></div>
            </div>
          </div>
        </div>
      </div>

      <!-- 渠道编辑弹层（内嵌 sheet stacking context，天然压过内容层） -->
      <div v-if="editOpen" class="ss-modal-mask" @click.self="editOpen = false">
        <div class="ss-modal" v-if="draft">
          <h3><span class="ch-ic">{{ typeOf(draft.type).ic }}</span>{{ draft.id ? '编辑渠道' : '添加渠道' }}</h3>
          <div class="f-lbl">渠道类型
            <div class="type-pick">
              <span v-for="t in TYPES" :key="t.id" class="opt" :class="{ on: draft.type === t.id }" @click="draft.type = t.id">{{ t.ic }} {{ t.label }}</span>
            </div>
          </div>
          <div class="f-lbl">渠道名称<input v-model="draft.name" :placeholder="typeOf(draft.type).label"></div>
          <div v-if="draft.type !== 'email'" class="f-lbl">Webhook 地址<input class="mono" v-model="draft.url" :placeholder="draft.keepUrl ? '留空保持原地址' : 'https://…'" spellcheck="false"></div>
          <template v-if="draft.type === 'email'">
            <div class="em-row">
              <div class="f-lbl" style="flex:2">SMTP 服务器<input class="mono" v-model="draft.smtpHost" placeholder="smtp.exmail.qq.com" spellcheck="false"></div>
              <div class="f-lbl" style="width:90px">端口<input class="mono" type="number" v-model.number="draft.smtpPort" placeholder="465"></div>
            </div>
            <div class="f-lbl">加密方式
              <div class="type-pick">
                <span class="opt" :class="{ on: draft.smtpSecure }" @click="draft.smtpSecure = true">SSL/TLS（465）</span>
                <span class="opt" :class="{ on: !draft.smtpSecure }" @click="draft.smtpSecure = false">STARTTLS（587）</span>
              </div>
            </div>
            <div class="em-row">
              <div class="f-lbl" style="flex:1">账号<input class="mono" v-model="draft.username" placeholder="发件邮箱地址" spellcheck="false"></div>
              <div class="f-lbl" style="flex:1">密码/授权码<input class="mono" type="password" v-model="draft.secret" :placeholder="draft.id ? '留空保持原密码' : 'SMTP 密码或授权码'"></div>
            </div>
            <div class="f-lbl">发件人<input class="mono" v-model="draft.from" placeholder="alert@example.com" spellcheck="false"></div>
            <div class="f-lbl">收件人<input class="mono" v-model="draft.to" placeholder="ops@example.com, boss@example.com（多个逗号分隔）" spellcheck="false"></div>
          </template>
          <div v-if="draft.type === 'dingtalk' || draft.type === 'feishu'" class="f-lbl">加签密钥（可选）<input class="mono" v-model="draft.secret" placeholder="SEC…" spellcheck="false"></div>
          <div v-if="draft.type === 'dingtalk'" class="f-lbl">@ 手机号（可选）<input class="mono" v-model="draft.atMobiles" placeholder="13800000000，多个逗号分隔"></div>
          <div v-if="draft.type === 'dingtalk' || draft.type === 'wecom'" class="f-lbl">关键词过滤（可选）<input v-model="draft.keyword" placeholder="ES 告警"></div>
          <div class="m-acts">
            <button type="button" class="btn" @click="editOpen = false">取消</button>
            <button type="button" class="btn primary" @click="saveDraft">保存</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ss-mask{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:90;display:flex;align-items:center;justify-content:center}
.ss-card{width:880px;max-width:94vw;height:min(660px,86vh);background:var(--panel);border:1px solid var(--border);border-radius:14px;box-shadow:var(--shadow-pop);display:flex;min-height:0;overflow:hidden}
.st-side{width:150px;flex:none;border-right:1px solid var(--border);background:var(--panel);padding:16px 8px;display:flex;flex-direction:column;gap:2px}
.st-title{font-weight:800;font-size:14px;padding:2px 10px 14px;color:var(--fg)}
.si{padding:8px 12px;border-radius:8px;font-size:12.5px;color:var(--fg2);cursor:pointer}
.si:hover{background:var(--hoverbg);color:var(--fg)}
.si.on{color:var(--accent);background:var(--accent-soft);font-weight:700}
.st-body{flex:1;min-width:0;overflow:auto;padding:14px;scrollbar-width:none}
.st-body::-webkit-scrollbar{display:none}
.card{background:var(--panel);border:1px solid var(--border);border-radius:12px;margin-bottom:14px;overflow:hidden}
.c-head{display:flex;align-items:center;gap:9px;padding:12px 16px;border-bottom:1px solid var(--border);font-weight:650;font-size:13.5px;color:var(--fg)}
.hint{font-weight:400;font-size:11.5px;color:var(--fg3)}
.row{display:flex;align-items:center;gap:12px;padding:13px 16px;border-bottom:1px solid var(--border);font-size:13px;flex-wrap:wrap}
.row:last-child{border-bottom:none}
.row .k{width:150px;color:var(--fg2);flex:none}
.opt{display:inline-block;border:1px solid var(--border);border-radius:8px;padding:4px 13px;font-size:12px;color:var(--fg2);cursor:pointer;transition:all .15s}
.opt:hover{color:var(--fg);border-color:var(--fg3)}
.opt.on{background:var(--accent);border-color:var(--accent);color:var(--accent-ink);font-weight:700}
.sw{display:inline-flex;align-items:center;gap:7px;cursor:pointer;font-size:12.5px;color:var(--fg2);user-select:none}
.sw .tr{width:30px;height:16px;border-radius:999px;background:var(--border);position:relative;transition:background .15s;flex:none}
.sw .tr::after{content:'';position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:var(--panel);box-shadow:0 1px 3px rgba(0,0,0,.3);transition:left .15s}
.sw.on .tr{background:var(--accent)}
.sw.on .tr::after{left:16px}
.ch{display:flex;align-items:center;gap:12px;padding:13px 16px;border-bottom:1px solid var(--border)}
.ch-ic{width:34px;height:34px;border-radius:9px;background:var(--accent-soft);color:var(--accent);display:flex;align-items:center;justify-content:center;flex:none;font-weight:800;font-size:12px}
.ch-main{flex:1;min-width:0}
.ch-main .t{font-weight:650;font-size:13.5px;color:var(--fg);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ch-main .d{font-size:11.5px;color:var(--fg3);margin-top:3px;font-family:var(--mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ch-acts{display:flex;gap:6px;flex:none}
.rules-line{display:flex;align-items:center;gap:20px;padding:12px 16px;flex-wrap:wrap}
.pill{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:700;border-radius:999px;padding:2px 10px}
.pill.ok{color:var(--ok);border:1px solid rgba(13,158,110,.35)}
.pill.off{color:var(--fg3);border:1px solid var(--border)}
.pill.err{color:var(--red);border:1px solid rgba(214,69,69,.35)}
.empty{text-align:center;color:var(--fg3);font-size:12.5px;padding:26px 0}
.log{width:100%;border-collapse:collapse;font-size:12px}
.log th{background:var(--raised);text-align:left;padding:7px 16px;border-bottom:1px solid var(--border);color:var(--fg3);font-weight:600}
.log td{padding:8px 16px;border-bottom:1px solid var(--border);color:var(--fg2)}
.mono{font-family:var(--mono)}
.kv{font-size:11.5px;color:var(--fg3)}
.hero{display:flex;align-items:center;gap:16px;padding:20px 18px;border-bottom:1px solid var(--border)}
.hero svg{width:44px;height:44px}
.hero .nm{font-size:19px;font-weight:800;color:var(--fg)}
.hero .v{font-size:12px;color:var(--fg3);font-family:var(--mono)}
.sec-li{display:flex;align-items:flex-start;gap:6px;padding:11px 18px;border-bottom:1px solid var(--border);font-size:13px}
.sec-li:last-child{border-bottom:none}
.sec-li b{font-weight:650;color:var(--fg);flex:none}
.up-row{display:flex;align-items:center;gap:12px;padding:12px 18px;border-bottom:1px solid var(--border)}
.up-row .up-st{font-size:12.5px;color:var(--fg2)}
.up-row .up-st.err{color:var(--warn, #e0b34c)}
.sec-li span{color:var(--fg2)}
.btn{border:1px solid var(--border);background:var(--panel);color:var(--fg2);border-radius:8px;padding:6px 14px;font-size:12.5px;cursor:pointer;font-family:inherit;transition:all .15s}
.btn:hover{color:var(--fg);border-color:var(--fg3)}
.btn.primary{background:linear-gradient(135deg,color-mix(in srgb,var(--accent) 82%,var(--accent-ink)),var(--accent));color:var(--accent-ink);border:none;font-weight:650}
.btn.primary:hover{color:var(--accent-ink)}
.btn.danger{color:var(--red)}
.btn.xs{padding:3px 10px;font-size:11.5px}
.btn[disabled]{opacity:.45;cursor:not-allowed}
/* 编辑弹层 */
.ss-modal-mask{position:absolute;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;z-index:10}
.ss-modal{width:min(470px,92%);background:var(--panel);border:1px solid var(--border);border-radius:14px;padding:20px 22px;box-shadow:var(--shadow-pop);max-height:88%;overflow:auto}
.ss-modal h3{font-size:15px;margin:0 0 16px;display:flex;align-items:center;gap:9px;color:var(--fg)}
.ss-modal h3 .ch-ic{width:30px;height:30px;font-size:12px}
.f-lbl{display:flex;flex-direction:column;gap:5px;font-size:12.5px;color:var(--fg2);margin-bottom:12px}
.em-row{display:flex;gap:10px}
.em-row .f-lbl{margin-bottom:12px}
.em-row input[type=number]{height:31px;padding:0 11px;font-size:12.5px}
.f-lbl input{background:var(--raised);border:1px solid var(--border);border-radius:8px;padding:8px 12px;font-size:12.5px;color:var(--fg);font-family:inherit;outline:none}
.f-lbl input:focus{border-color:var(--accent)}
.type-pick{display:flex;gap:6px;flex-wrap:wrap}
.type-pick .opt{padding:5px 11px;font-size:11.5px}
.m-acts{display:flex;gap:9px;justify-content:flex-end;margin-top:6px}
</style>
