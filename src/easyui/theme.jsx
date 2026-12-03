import { createContext, useContext } from 'react'

/**
 * 主题上下文：React 岛通过 CSS 变量继承三主题，
 * 不持有主题状态——framer-motion animate 值通过 useThemeVar() 实时读取。
 */
const ThemeCtx = createContext(() => '')

export function ThemeProvider({ children }) {
  const css = (name) => {
    if (typeof document === 'undefined') return ''
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  }
  return <ThemeCtx.Provider value={css}>{children}</ThemeCtx.Provider>
}

/** 实时读取 CSS 变量（主题切换后下次渲染自动生效） */
export function useThemeVar() {
  return useContext(ThemeCtx)
}
