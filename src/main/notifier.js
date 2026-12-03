import { BrowserWindow } from 'electron'
import { trayNotify } from './tray.js'

/** 通知聚合：托盘气泡 + 渲染端事件推送（角标/列表实时刷新） */
let winRef = null

export function setAlertWindow(win) { winRef = win }

export function pushAlertChanged() {
  const w = winRef && !winRef.isDestroyed() ? winRef : BrowserWindow.getAllWindows()[0]
  if (w && !w.isDestroyed()) w.webContents.send('obsidian:alert:changed')
}

export { trayNotify }
