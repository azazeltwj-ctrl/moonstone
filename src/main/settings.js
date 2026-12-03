import { app } from 'electron'
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 应用自身设置：与 ES 集群域配置（左导航「配置」页）边界分离。
 * - JSON 落盘 userData/settings.json；主进程常驻内存缓存，渲染端经 IPC 读写
 * - 职责：托盘驻留行为 / 开机自启 / 数据保留期 / 告警外发全局开关
 */
const DEFAULTS = {
  closeToTray: true,        // 关闭主窗口 → 最小化到托盘（false = 关窗即退出）
  autoStart: false,         // 开机自动启动（随系统登录，openAsHidden 直接驻留托盘）
  trayClick: 'show',        // 点击托盘图标：show=显示主窗口 | menu=打开菜单
  retentionDays: 30,        // 观测数据保留期（10m 归档层清理阈值）
  notify: { onFiring: true, onResolved: true, dnd: false }  // 外发全局规则：触发/恢复/免打扰 22:00–08:00
}

let cache = null

function file() { return join(app.getPath('userData'), 'settings.json') }

function load() {
  if (cache) return cache
  let saved = {}
  try {
    if (existsSync(file())) saved = JSON.parse(readFileSync(file(), 'utf8')) || {}
  } catch { /* 损坏即回默认 */ }
  cache = { ...DEFAULTS, ...saved, notify: { ...DEFAULTS.notify, ...(saved.notify || {}) } }
  return cache
}

export function getSettings() {
  const c = load()
  return { ...c, notify: { ...c.notify } }
}

/** 观测库体积（设置面板「数据保留」行展示用；主库 + WAL） */
export function dbSizeBytes() {
  let n = 0
  for (const f of ['metrics.db', 'metrics.db-wal']) {
    try { n += statSync(join(app.getPath('userData'), f)).size } catch { /* 不存在计 0 */ }
  }
  return n
}

export function setSettings(patch) {
  const cur = load()
  const p = patch && typeof patch === 'object' ? patch : {}
  const next = { ...cur, ...p, notify: { ...cur.notify, ...(p.notify || {}) } }
  next.retentionDays = [7, 30, 90].includes(Number(next.retentionDays)) ? Number(next.retentionDays) : 30
  next.trayClick = ['show', 'menu'].includes(next.trayClick) ? next.trayClick : 'show'
  next.closeToTray = Boolean(next.closeToTray)
  cache = next
  writeFileSync(file(), JSON.stringify(next, null, 2), 'utf8')
  applyAutoStart(next.autoStart)
  return getSettings()
}

export function applyAutoStart(on) {
  try { app.setLoginItemSettings({ openAtLogin: Boolean(on), openAsHidden: true }) } catch { /* 部分环境不支持，不阻塞 */ }
}
