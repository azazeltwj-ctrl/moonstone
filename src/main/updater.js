import { app } from 'electron'
import pkg from 'electron-updater'
const { autoUpdater } = pkg

/**
 * GitHub Releases 自动更新通道（electron-updater github provider，
 * feed 自动取 package.json repository → moonstone-ops/moonstone）。
 * S3：Release 资产（exe/zip/latest.yml/SHA256SUMS）经 gh release upload 后，
 * 将 AUTO_UPDATE_ENABLED 置 true 即开启检查更新；alpha 期保持关闭。
 */
const AUTO_UPDATE_ENABLED = false
const CHANNEL_DISABLED_MESSAGE = 'alpha 版本暂未启用自动更新，请从正式 Release 页面下载安装包'

let eventsBound = false

function bindEvents() {
  if (eventsBound) return
  eventsBound = true
  const log = (...a) => console.log('[updater]', ...a)
  autoUpdater.logger = null
  autoUpdater.on('checking-for-update', () => log('checking'))
  autoUpdater.on('update-available', (i) => log('available', i && i.version))
  autoUpdater.on('update-not-available', () => log('not-available'))
  autoUpdater.on('error', (e) => log('error', (e && e.message) || e))
  autoUpdater.on('download-progress', (p) => log('download ' + Math.round(p.percent) + '%'))
  autoUpdater.on('update-downloaded', (i) => log('downloaded', i && i.version))
}

export async function checkUpdate() {
  if (!AUTO_UPDATE_ENABLED) {
    return { ok: false, channelDisabled: true, error: CHANNEL_DISABLED_MESSAGE }
  }
  if (!app.isPackaged) {
    return { ok: false, dev: true, error: 'dev mode: no update channel (packaged build checks GitHub Releases)' }
  }
  bindEvents()
  try {
    autoUpdater.autoDownload = false
    const r = await autoUpdater.checkForUpdates()
    const info = r && r.updateInfo
    const cur = app.getVersion()
    const avail = !!info && info.version !== cur
    const notes = typeof (info && info.releaseNotes) === 'string' ? info.releaseNotes : ''
    return { ok: true, current: cur, available: avail, version: (info && info.version) || null, notes }
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) }
  }
}

export async function downloadUpdate() {
  if (!AUTO_UPDATE_ENABLED) {
    return { ok: false, channelDisabled: true, error: CHANNEL_DISABLED_MESSAGE }
  }
  if (!app.isPackaged) {
    return { ok: false, dev: true, error: 'dev mode: no update channel' }
  }
  bindEvents()
  try {
    await autoUpdater.downloadUpdate()
    return { ok: true }
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) }
  }
}

export function installUpdate() {
  if (!AUTO_UPDATE_ENABLED) return
  try {
    autoUpdater.quitAndInstall(false, true)
  } catch (err) {
    console.log('[updater] install failed', (err && err.message) || err)
  }
}

export function openReleases() {
  return Promise.resolve(false)
}
