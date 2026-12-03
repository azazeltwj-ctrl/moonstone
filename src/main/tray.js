import { app, Tray, Menu, nativeImage } from 'electron'
import { getSettings } from './settings.js'

/**
 * 托盘常驻（PRD F5）：气泡通知（告警触发/恢复）、退出。
 * 关闭主窗口行为由 settings.closeToTray 决定（main/index.js 处理）；
 * 左键点击行为由 settings.trayClick 决定：show=显示主窗口（右键弹菜单）| menu=左键直接开菜单。
 */
let tray = null
let getWin = null
let menu = null

function buildMenu() {
  return Menu.buildFromTemplate([
    { label: '显示主窗口', click: () => { const w = getWin(); if (w) { w.show(); w.focus() } } },
    { type: 'separator' },
    { label: '退出 Moonstone', click: () => app.quit() }
  ])
}

/** 应用托盘点击行为（设置变更与创建时调用） */
export function applyTrayBehavior() {
  if (!tray) return
  const mode = (getSettings() || {}).trayClick === 'menu' ? 'menu' : 'show'
  if (mode === 'show') {
    tray.setContextMenu(null)
    tray.removeAllListeners('click')
    tray.on('click', () => { const w = getWin(); if (w) { w.show(); w.focus() } })
    tray.on('right-click', () => { try { tray.popUpContextMenu(menu) } catch { /* 菜单未就绪忽略 */ } })
  } else {
    tray.removeAllListeners('click')
    tray.setContextMenu(menu)
  }
}

export async function createTray(winGetter) {
  getWin = winGetter
  // 图标：dev 期取 electron.exe 图标，打包后自动变为 Moonstone 图标
  let icon
  try { icon = await app.getFileIcon(process.execPath, { size: 'small' }) } catch { icon = nativeImage.createEmpty() }
  tray = new Tray(icon)
  tray.setToolTip('Moonstone · Elasticsearch 集群观测台')
  menu = buildMenu()
  applyTrayBehavior()
  return tray
}

export function trayNotify(title, content, kind = 'info') {
  if (!tray || !tray.displayBalloon) return
  try {
    tray.displayBalloon({ title, content, iconType: kind === 'warning' ? 'warning' : 'info' })
  } catch { /* 气泡失败不阻塞告警链路 */ }
}
