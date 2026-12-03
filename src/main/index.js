import { app, BrowserWindow, shell, ipcMain } from 'electron'
import { join } from 'node:path'
import { copyFileSync, existsSync } from 'node:fs'
import { registerIpc } from './ipc.js'
import { openDb, closeDb } from './db.js'
import { startRollup, stopRollup, stopCollector, getLatestSample, getLatestNodes } from './collector.js'
import { seedDefaultRules } from './db.js'
import { setAlertWindow } from './alerts.js'
import { setProbeConn } from './probes.js'
import { createTray } from './tray.js'
import { startMetricsServer, stopMetricsServer } from './metrics-server.js'
import { getSettings } from './settings.js'

// 桌面观测台不依赖 GPU 重渲染；禁用硬件加速规避部分显卡下文字色块/合成 artifact
app.disableHardwareAcceleration()

// userData 固定为 AppData/Roaming/obsidian（electron 未打包时默认是 Electron/，
// 会让 dev 实例、测试实例、打包实例各开各的库/连接文件）
app.setPath('userData', join(app.getPath('appData'), 'obsidian'))
const legacyConn = join(app.getPath('appData'), 'Electron', 'connections.json')
const newConn = join(app.getPath('userData'), 'connections.json')
if (existsSync(legacyConn) && !existsSync(newConn)) {
  try { copyFileSync(legacyConn, newConn) } catch { /* 迁移失败不阻塞启动 */ }
}

function registerWindowIpc() {
  const of = (e) => BrowserWindow.fromWebContents(e.sender)
  ipcMain.handle('obsidian:win:minimize', (e) => { of(e).minimize() })
  ipcMain.handle('obsidian:win:toggleMaximize', (e) => {
    const w = of(e)
    if (w.isMaximized()) w.unmaximize()
    else w.maximize()
  })
  ipcMain.handle('obsidian:win:close', (e) => { of(e).close() })
}

function createWindow() {
  const win = new BrowserWindow({
    icon: join(import.meta.dirname, "../../build/icon-256.png"),
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#0d0b10',
    autoHideMenuBar: true,
    title: 'Moonstone · Elasticsearch 集群观测台',
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.mjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  // 托盘常驻：关闭窗口 = 隐藏（settings.closeToTray=false 时关窗即退出，走系统清理链路）
  let quitting = false
  app.on('before-quit', () => { quitting = true })
  win.on('close', (e) => {
    if (!quitting && getSettings().closeToTray) { e.preventDefault(); win.hide() }
  })

  // 最大化状态推送给自绘窗口控制按钮（切换 □/❐ 图标）
  const notifyMax = () => win.webContents.send('obsidian:win:maximized', win.isMaximized())
  win.on('maximize', notifyMax)
  win.on('unmaximize', notifyMax)

  // 外部链接一律走系统浏览器（渲染层不加载远程内容）
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  }

  // 开发期把渲染端 console 转发到终端，M2+ 调试用
  if (!app.isPackaged) {
    win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 2) console.log(`[renderer:${level}] ${message} (${(sourceId || '').split('/').pop()}:${line})`)
    })
    // 黑屏排查：未捕获异常/拒绝在进入 console 前就拦下转发，进程死亡/挂起显式记录
    win.webContents.executeJavaScript(`(
      window.addEventListener('error', (e) => console.error('[fatal]', e.message, e.filename + ':' + e.lineno)),
      window.addEventListener('unhandledrejection', (e) => console.error('[fatal-promise]', String(e.reason)))
    )`, true).catch(() => {})
    win.webContents.on('render-process-gone', (_e, details) => {
      console.log(`[renderer-gone] ${details.reason} exitCode=${details.exitCode}`)
    })
    win.webContents.on('unresponsive', () => console.log('[renderer-unresponsive] 主线程挂起（疑似死循环）'))
  }
  return win
}

/* dev 期远程调试口（CDP 诊断实机渲染器；打包版无此开关） */
if (!app.isPackaged) app.commandLine.appendSwitch('remote-debugging-port', '9222')

app.whenReady().then(() => {
  openDb(app.getPath('userData'))
  seedDefaultRules(1)
  startRollup()          // M3：归档滚动（启动即跑一次 + 每小时）
  registerIpc()
  registerWindowIpc()
  const win = createWindow()
  setAlertWindow(win)
  createTray(() => BrowserWindow.getAllWindows()[0] || null)
  startMetricsServer(9320, getMetricsSnapshot)
  app.on('activate', () => {
    const w = BrowserWindow.getAllWindows()[0]
    if (w) { w.show(); w.focus() }
  })
})

function getMetricsSnapshot() {
  const sample = getLatestSample()
  if (!sample) return null
  return {
    healthNum: sample.health ? ({ green: 0, yellow: 1, red: 2 }[sample.health.status] ?? null) : null,
    unassignedPrimary: sample.unassignedPrimary,
    nodes: getLatestNodes().nodes,
    rates: sample.rates
  }
}

// 探针连接由 ipc.js 在 establish 时注入（见 establish 内 setProbeConn）

// 单机工具：关窗隐藏到托盘，退出走托盘菜单（资源清理挂在 before-quit）
app.on('before-quit', () => {
  stopRollup()
  stopCollector()
  stopMetricsServer()
  closeDb()
})
