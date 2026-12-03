import { defineStore } from 'pinia'

const THEME_KEY = 'ob-theme'
const THEMES = ['glacial', 'obsidian']

function applyTheme(t) {
  // 变量同时挂 <html>：body 背景与滚动条等根层 UI 才能取到 tokens
  document.documentElement.dataset.theme = t
}

/** 主题直切:切换瞬间全局禁 transition(逐元素 130ms 渐变会造成缓白缓黑观感),下一帧恢复 */
function applyThemeInstant(t) {
  const kill = document.createElement('style')
  kill.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}'
  document.head.appendChild(kill)
  document.documentElement.dataset.theme = t
  requestAnimationFrame(() => requestAnimationFrame(() => kill.remove()))
}

export const useUiStore = defineStore('ui', {
  state: () => {
    const theme = THEMES.includes(localStorage.getItem(THEME_KEY)) ? localStorage.getItem(THEME_KEY) : 'glacial'
    applyTheme(theme)
    return { theme, connected: false, conn: null, activeView: 'overview', toasts: [], _toastSeq: 0, dataPreset: null }
  },
  actions: {
    toast(message, kind = 'info', ttl = 4200) {
      const id = ++this._toastSeq
      this.toasts.push({ id, message, kind })
      setTimeout(() => {
        this.toasts = this.toasts.filter((t) => t.id !== id)
      }, ttl)
    },
    dismissToast(id) {
      this.toasts = this.toasts.filter((t) => t.id !== id)
    },
    setTheme(t) {
      if (!THEMES.includes(t)) t = 'glacial'
      this.theme = t
      localStorage.setItem(THEME_KEY, t)
      applyThemeInstant(t)
    },
    setConnected(info) {
      this.connected = true
      this.conn = info
    },
    async disconnect() {
      await window.obsidian.connDisconnect()
      this.connected = false
      this.conn = null
    }
  }
})
