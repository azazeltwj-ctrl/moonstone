import { app, safeStorage } from 'electron'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createHmac } from 'node:crypto'
import { insertOutboundLog } from './db.js'
import { getSettings } from './settings.js'
import { sendMail } from './mailer.js'

/**
 * 告警外发：渠道适配器 dingtalk / feishu / wecom / webhook / email。
 * - 触发点：alerts.js FIRING / RESOLVED 两个出口 → dispatchAlert
 * - 可靠性：同一事件（渠道|状态|规则）30min 去重、失败 3 次指数退避重试（1s/2s/4s）、
 *   免打扰 22:00–08:00 跳过、每次最终结果落 outbound_log（7 天保留，db.rollupArchives 清理）
 * - 凭据（加签 secret / SMTP 密码）safeStorage 加密落盘（仿 connections.js），列表只回脱敏视图
 */
const TYPES = new Set(['dingtalk', 'feishu', 'wecom', 'webhook', 'email'])
const DEDUP_MS = 30 * 60e3
const RETRIES = 3
const TIMEOUT_MS = 8000

const file = () => join(app.getPath('userData'), 'channels.json')
let store = null            // { entries: [...] } 内存缓存
const dedup = new Map()     // key -> 上次投递时刻

function encrypt(plain) {
  if (!plain) return undefined
  if (safeStorage.isEncryptionAvailable()) return { enc: true, v: safeStorage.encryptString(plain).toString('base64') }
  return { enc: false, v: plain, warnedPlain: true }
}
function decrypt(field) {
  if (!field) return undefined
  return field.enc ? safeStorage.decryptString(Buffer.from(field.v, 'base64')) : field.v
}

function readStore() {
  if (store) return store
  try {
    if (existsSync(file())) {
      const raw = JSON.parse(readFileSync(file(), 'utf8'))
      store = raw && Array.isArray(raw.entries) ? raw : { entries: [] }
    } else store = { entries: [] }
  } catch { store = { entries: [] } }
  return store
}
function writeStore(entries) {
  store = { entries }
  writeFileSync(file(), JSON.stringify({ entries }, null, 2), 'utf8')
}

function maskUrl(url) {
  try {
    const u = new URL(url)
    const rest = (u.pathname + (u.search || '')).replace(/^\/+/, '')
    return u.origin + '/' + (rest.length > 14 ? rest.slice(0, 10) + '…' : rest)
  } catch { return '…' }
}

function entryView(e) {
  return {
    id: e.id,
    name: e.name,
    type: e.type,
    enabled: Boolean(e.enabled),
    urlMasked: e.type === 'email' ? `${e.smtpHost || ''}:${e.smtpPort || 465}` : maskUrl(e.url),
    hasSecret: Boolean(e.secretEnc),
    atMobiles: e.atMobiles || '',
    keyword: e.keyword || '',
    // email 渠道扩展字段（脱敏视图不含密码）
    smtpHost: e.smtpHost || null,
    smtpPort: e.smtpPort || null,
    smtpSecure: e.smtpSecure == null ? true : Boolean(e.smtpSecure),
    username: e.username || '',
    from: e.from || '',
    to: e.to || '',
    lastOk: e.lastOk == null ? null : Boolean(e.lastOk),
    lastError: e.lastError || null,
    lastAt: e.lastAt || null,
    savedAt: e.savedAt
  }
}

export function listChannelsView() { return readStore().entries.map(entryView) }

/** 新建（id 空）或按 id 合并更新：url/secret 不传保持原值（列表只回脱敏 URL，不回明文） */
export function saveChannel(ch) {
  const c = ch && typeof ch === 'object' ? ch : {}
  const type = String(c.type || '')
  if (!TYPES.has(type)) throw new Error('渠道类型不合法')
  const name = String(c.name || '').trim()
  if (!name) throw new Error('渠道名称不能为空')
  const store0 = readStore()
  const old = c.id ? store0.entries.find((e) => String(e.id) === String(c.id)) : null
  if (c.id && !old) throw new Error('渠道不存在')

  // email 渠道：SMTP 连接字段替代 webhook url；密码走 secretEnc
  if (type === 'email') {
    const smtpHost = String(c.smtpHost || (old && old.smtpHost) || '').trim()
    if (!/^[a-zA-Z0-9._-]+(\.[a-zA-Z0-9._-]+)+$/.test(smtpHost)) throw new Error('SMTP 服务器地址不合法（如 smtp.exmail.qq.com）')
    const smtpPort = Math.round(Number(c.smtpPort || (old && old.smtpPort) || 465)) || 465
    const from = String(c.from || (old && old.from) || '').trim()
    const to = String(c.to || (old && old.to) || '').trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from)) throw new Error('发件人地址不合法')
    if (!to.split(/[,;，；]+/).filter(Boolean).every((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim()))) throw new Error('收件人地址不合法（多个用逗号分隔）')
    const entry = {
      id: old ? old.id : Date.now(),
      type,
      name,
      url: `smtp://${smtpHost}:${smtpPort}`,
      smtpHost,
      smtpPort,
      smtpSecure: c.smtpSecure == null ? (old ? Boolean(old.smtpSecure) : true) : Boolean(c.smtpSecure),
      username: String(c.username || (old && old.username) || '').trim(),
      secretEnc: c.secret ? encrypt(String(c.secret)) : (old ? old.secretEnc : undefined),
      from,
      to,
      keyword: c.keyword != null ? String(c.keyword) : (old ? old.keyword : ''),
      enabled: c.enabled == null ? (old ? Boolean(old.enabled) : true) : Boolean(c.enabled),
      lastOk: old ? old.lastOk : null,
      lastError: old ? old.lastError : null,
      lastAt: old ? old.lastAt : null,
      savedAt: Date.now()
    }
    writeStore([entry, ...store0.entries.filter((e) => String(e.id) !== String(entry.id))].slice(0, 20))
    return entry.id
  }

  let url = String(c.url || '').trim()
  if (old && !url) url = old.url
  if (!/^https?:\/\/.+/i.test(url)) throw new Error('Webhook 地址需要以 http(s):// 开头')
  const entry = {
    id: old ? old.id : Date.now(),
    type,
    name,
    url,
    secretEnc: c.secret ? encrypt(String(c.secret)) : (old ? old.secretEnc : undefined),
    atMobiles: c.atMobiles != null ? String(c.atMobiles) : (old ? old.atMobiles : ''),
    keyword: c.keyword != null ? String(c.keyword) : (old ? old.keyword : ''),
    enabled: c.enabled == null ? (old ? Boolean(old.enabled) : true) : Boolean(c.enabled),
    lastOk: old ? old.lastOk : null,
    lastError: old ? old.lastError : null,
    lastAt: old ? old.lastAt : null,
    savedAt: Date.now()
  }
  writeStore([entry, ...store0.entries.filter((e) => String(e.id) !== String(entry.id))].slice(0, 20))
  return entry.id
}

export function deleteChannel(id) {
  const s = readStore()
  writeStore(s.entries.filter((e) => String(e.id) !== String(id)))
}

function restoreEntry(id) {
  return readStore().entries.find((e) => String(e.id) === String(id)) || null
}

/** 测试消息：真实发一条（用已存渠道，凭据不出主进程） */
export async function testChannel({ id }) {
  const entry = restoreEntry(id)
  if (!entry) throw new Error('渠道不存在')
  const text = `【Moonstone 测试】渠道链路正常 · ${new Date().toLocaleString('zh-CN', { hour12: false })}`
  const r = await sendToChannel(entry, text)
  if (r.ok) return { ok: true }
  return { ok: false, error: r.error }
}

/* ── 渠道报文适配器 ── */

function dingtalkSign(secret) {
  const ts = Date.now()
  const sign = encodeURIComponent(createHmac('sha256', secret).update(`${ts}\n${secret}`).digest('base64'))
  return `&timestamp=${ts}&sign=${sign}`
}

function feishuSign(secret) {
  const ts = Math.floor(Date.now() / 1000)
  const sign = createHmac('sha256', `${ts}\n${secret}`).update('').digest('base64')
  return { ts, sign }
}

async function postJson(url, body) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const resp = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal })
    let data = null
    try { data = await resp.json() } catch { /* 非 JSON 响应按状态码判断 */ }
    return { status: resp.status, data }
  } finally { clearTimeout(timer) }
}

/** 业务层成功判定：HTTP 2xx 且机器人应答 errcode/code 为 0（webhook 只看状态码） */
function checkOk(type, r) {
  if (r.status < 200 || r.status >= 300) return { ok: false, error: `HTTP ${r.status}` }
  const d = r.data || {}
  if ((type === 'dingtalk' || type === 'wecom') && typeof d.errcode === 'number' && d.errcode !== 0) {
    return { ok: false, error: d.errmsg || `errcode ${d.errcode}` }
  }
  if (type === 'feishu' && typeof d.code === 'number' && d.code !== 0) {
    return { ok: false, error: d.msg || `code ${d.code}` }
  }
  return { ok: true }
}

async function sendToChannel(entry, text) {
  try {
    const secret = decrypt(entry.secretEnc)
    if (entry.type === 'email') {
      const subjectLine = String(text || '').split('\n')[0].slice(0, 80) || 'Moonstone 通知'
      const r = await sendMail({
        host: entry.smtpHost,
        port: entry.smtpPort || 465,
        secure: entry.smtpSecure == null ? true : Boolean(entry.smtpSecure),
        username: entry.username || '',
        password: secret || '',
        from: entry.from,
        to: entry.to,
        subject: subjectLine,
        text
      })
      return r
    }
    if (entry.type === 'dingtalk') {
      let url = entry.url
      const body = { msgtype: 'markdown', markdown: { title: 'Moonstone 告警', text }, at: { atMobiles: (entry.atMobiles || '').split(/[,\s;，]+/).filter(Boolean) } }
      if (secret) url += dingtalkSign(secret)
      return checkOk('dingtalk', await postJson(url, body))
    }
    if (entry.type === 'feishu') {
      const body = { msg_type: 'text', content: { text } }
      if (secret) { const s = feishuSign(secret); body.timestamp = s.ts; body.sign = s.sign }
      return checkOk('feishu', await postJson(entry.url, body))
    }
    if (entry.type === 'wecom') {
      return checkOk('wecom', await postJson(entry.url, { msgtype: 'markdown', markdown: { content: text } }))
    }
    return checkOk('webhook', await postJson(entry.url, { app: 'Moonstone', text }))
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? '请求超时' : e.message }
  }
}

function compose(entry, ev) {
  let text = ev.state === 'firing'
    ? `【Moonstone 告警】${ev.ruleName} 触发\n${ev.summary || ''}\n${ev.at}`
    : `【Moonstone 恢复】${ev.ruleName} 已恢复\n${ev.at}`
  const kw = (entry.keyword || '').trim()
  if (kw && !text.includes(kw)) text = `${kw}\n${text}`   // 钉钉/企微关键词过滤：正文不含关键词会被拒收
  return text
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function touchChannel(id, ok, error) {
  const s = readStore()
  const e = s.entries.find((x) => String(x.id) === String(id))
  if (!e) return
  e.lastOk = ok; e.lastError = ok ? null : (error || null); e.lastAt = Date.now()
  writeStore(s.entries)
}

function logResult(entry, ev, ok, error) {
  try { insertOutboundLog({ ts: Date.now(), channel_id: String(entry.id), channel_name: entry.name, state: ev.state, rule: ev.ruleName || '', ok, error }) } catch { /* 日志失败不阻塞 */ }
}

async function deliver(entry, ev) {
  const text = compose(entry, ev)
  let lastErr = null
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    if (attempt > 0) await sleep(1000 * Math.pow(2, attempt - 1))
    const r = await sendToChannel(entry, text)
    if (r.ok) { touchChannel(entry.id, true); logResult(entry, ev, true, null); return }
    lastErr = r.error
  }
  touchChannel(entry.id, false, lastErr)
  logResult(entry, ev, false, lastErr)
}

/** 告警出口（alerts.js FIRING/RESOLVED 调用）：遍历启用渠道，去重 + 免打扰后异步投递 */
export function dispatchAlert(ev) {
  try {
    const st = getSettings().notify
    if (ev.state === 'firing' && !st.onFiring) return
    if (ev.state !== 'firing' && !st.onResolved) return
    if (st.dnd) { const h = new Date().getHours(); if (h >= 22 || h < 8) return }
    const now = Date.now()
    for (const [k, t] of dedup) { if (now - t >= DEDUP_MS) dedup.delete(k) }
    for (const entry of readStore().entries.filter((e) => e.enabled)) {
      const key = `${entry.id}|${ev.state}|${ev.ruleName}`
      const last = dedup.get(key)
      if (last && now - last < DEDUP_MS) continue
      dedup.set(key, now)
      deliver(entry, ev).catch(() => {})   // 异步投递，不阻塞采集周期
    }
  } catch { /* 外发失败不影响告警主链路 */ }
}
