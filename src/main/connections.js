import { app, safeStorage } from 'electron'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 连接管理（PRD F6 + 连接页 v7 定案：最近连接簿 = 集群簿）：
 * - 持久化最近 5 个成功连接（连接页取最近 3 个不同集群展示），端点归一去重、成功即置顶
 * - 端点归一：localhost / 127.0.0.1 / [::1] 视为同一地址，协议+主机+端口一致即同一条目；
 * - 凭据字段用 safeStorage 加密落盘，界面不明文回显；safeStorage 不可用时（如某些 Linux 环境）
 *   降级明文并标记 warnedPlain
 * - legacy 单条 connections.json（v7 之前的平铺结构）自动迁移为 entries[0]
 */
const file = () => join(app.getPath('userData'), 'connections.json')
const MAX_ENTRIES = 5

function encrypt(plain) {
  if (!plain) return undefined
  if (safeStorage.isEncryptionAvailable()) {
    return { enc: true, v: safeStorage.encryptString(plain).toString('base64') }
  }
  return { enc: false, v: plain, warnedPlain: true }
}

function decrypt(field) {
  if (!field) return undefined
  return field.enc ? safeStorage.decryptString(Buffer.from(field.v, 'base64')) : field.v
}

function readStore() {
  const f = file()
  if (!existsSync(f)) return { entries: [] }
  try {
    const raw = JSON.parse(readFileSync(f, 'utf8'))
    if (raw && Array.isArray(raw.entries)) return { entries: dedupeEntries(raw.entries) }
    // legacy：平铺单条结构（有 url 即迁移为唯一条目，保留凭据与 clusterUuid）
    if (raw && raw.url) {
      return { entries: [{ ...raw, id: 1, info: raw.clusterUuid ? { clusterUuid: raw.clusterUuid } : {} }] }
    }
    return { entries: [] }
  } catch {
    return { entries: [] }
  }
}

function writeStore(entries) {
  writeFileSync(file(), JSON.stringify({ entries }, null, 2), 'utf8')
}

/** 端点归一：协议+主机+端口；localhost / 127.0.0.1 / [::1] 归到 127.0.0.1 */
function canonUrl(url) {
  const raw = String(url || '').trim()
  try {
    const u = new URL(raw)
    const host = u.hostname === 'localhost' || u.hostname === '[::1]' ? '127.0.0.1' : u.hostname.toLowerCase()
    const port = u.port || (u.protocol === 'https:' ? '443' : '80')
    return `${u.protocol}//${host}:${port}`
  } catch {
    return raw.toLowerCase().replace(/\/+$/, '')
  }
}

/** 读取时去重：同源端点只留最近一条（entries 顺序即最近度），清掉历史遗留的重复条目 */
function dedupeEntries(entries) {
  const seen = new Set()
  return entries.filter((e) => {
    const k = canonUrl(e.url)
    if (!k || seen.has(k)) return false
    seen.add(k)
    return true
  })
}

const keyOf = (url) => canonUrl(url)

/** authType 归一：历史 'password' → 'basic'（esRequest 与连接页均按 basic 识别，不归一则 Basic 头静默丢失） */
const normAuth = (t) => (t === 'password' ? 'basic' : (t || 'none'))

/** 连接成功后的 upsert（连接与按条目重连共用）：端点归一去重、置顶、
 *  刷新集群信息（clusterName/version/adapter/clusterUuid）与 savedAt；凭据以本次提交为准重新加密 */
export function upsertConnection(cfg, info) {
  const store = readStore()
  const key = keyOf(cfg.url)
  const old = store.entries.find((e) => keyOf(e.url, e.username) === key)
  const entry = {
    id: (old && old.id) || Date.now(),
    name: (old && old.name) || undefined,   // 用户自定义标签（集群簿改名），重连 upsert 时保留
    url: cfg.url,
    authType: normAuth(cfg.authType),
    username: cfg.username,
    tlsMode: cfg.tlsMode,
    passwordEnc: encrypt(cfg.password),
    apiKeyEnc: encrypt(cfg.apiKey),
    caPemEnc: encrypt(cfg.caPem),
    info: {
      clusterName: (info && info.clusterName) || (old && old.info && old.info.clusterName) || undefined,
      version: (info && info.version) || (old && old.info && old.info.version) || undefined,
      adapter: (info && info.adapter) || (old && old.info && old.info.adapter) || undefined,
      clusterUuid: (info && info.clusterUuid) || (old && old.info && old.info.clusterUuid) || undefined
    },
    savedAt: Date.now()
  }
  writeStore([entry, ...store.entries.filter((e) => keyOf(e.url) !== key)].slice(0, MAX_ENTRIES))
  return entry
}

/** 给渲染端的脱敏视图列表：绝不回传明文凭据 */
export function listConnectionsView() {
  return readStore().entries.map((e) => ({
    id: e.id,
    name: e.name || (e.info && e.info.clusterName) || e.url,
    url: e.url,
    authType: normAuth(e.authType),
    username: e.username,
    tlsMode: e.tlsMode,
    hasCredential: Boolean(e.passwordEnc || e.apiKeyEnc),
    savedAt: e.savedAt,
    clusterName: (e.info && e.info.clusterName) || null,
    version: (e.info && e.info.version) || null,
    adapter: (e.info && e.info.adapter) || null,
    clusterUuid: (e.info && e.info.clusterUuid) || null,
    plainWarning: Boolean(e.passwordEnc && e.passwordEnc.warnedPlain) || Boolean(e.apiKeyEnc && e.apiKeyEnc.warnedPlain)
  }))
}

/** 集群簿管理：patch={name} 改名 / patch={remove:true} 删除；返回刷新后的视图列表 */
export function bookUpdate(id, patch) {
  const store0 = readStore()
  const p = patch && typeof patch === 'object' ? patch : {}
  const idx = store0.entries.findIndex((e) => String(e.id) === String(id))
  if (idx < 0) throw new Error('该连接记录不存在')
  if (p.remove) {
    writeStore(store0.entries.filter((e) => String(e.id) !== String(id)))
  } else if (p.name != null) {
    const name = String(p.name).trim()
    store0.entries[idx] = { ...store0.entries[idx], name: name || undefined }
    writeStore(store0.entries)
  } else {
    throw new Error('缺少变更内容')
  }
  return listConnectionsView()
}

/** 按条目还原完整连接配置（含解密后的凭据，仅主进程内使用）；找不到返回 null */
export function restoreConnectionById(id) {
  const entry = readStore().entries.find((e) => String(e.id) === String(id))
  if (!entry) return null
  return {
    url: entry.url,
    authType: normAuth(entry.authType),
    username: entry.username,
    password: decrypt(entry.passwordEnc),
    apiKey: decrypt(entry.apiKeyEnc),
    tlsMode: entry.tlsMode || 'default',
    caPem: decrypt(entry.caPemEnc)
  }
}

/** 最近一条的脱敏视图（表单预填 / legacy conn:reconnect 语义不变） */
export function lastConnectionView() {
  const entries = readStore().entries
  if (!entries.length) return null
  const e = entries[0]
  return {
    url: e.url,
    authType: normAuth(e.authType),
    username: e.username,
    tlsMode: e.tlsMode,
    hasCredential: Boolean(e.passwordEnc || e.apiKeyEnc),
    savedAt: e.savedAt,
    plainWarning: Boolean(e.passwordEnc && e.passwordEnc.warnedPlain) || Boolean(e.apiKeyEnc && e.apiKeyEnc.warnedPlain)
  }
}

/** 最近连接的集群 uuid（切换集群检测用；跨重启对账的依据） */
export function lastClusterUuid() {
  const entries = readStore().entries
  return (entries[0] && entries[0].info && entries[0].info.clusterUuid) || null
}

/** 还原最近一条完整配置（含解密后的凭据，仅主进程内使用） */
export function restoreFullConnection() {
  const entries = readStore().entries
  if (!entries.length) return null
  const e = entries[0]
  return {
    url: e.url,
    authType: normAuth(e.authType),
    username: e.username,
    password: decrypt(e.passwordEnc),
    apiKey: decrypt(e.apiKeyEnc),
    tlsMode: e.tlsMode || 'default',
    caPem: decrypt(e.caPemEnc)
  }
}

export function clearLastConnection() {
  writeStore([])
}
