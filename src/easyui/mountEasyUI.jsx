import { createRoot } from 'react-dom/client'
import { Component } from 'react'
import { ThemeProvider } from './theme.jsx'

/** 岛级错误边界：单岛崩溃不拖垮整树，componentStack 打到 console 便于 diag 定位 */
class IslandBoundary extends Component {
  componentDidCatch(err, info) {
    window.__euErr = (window.__euErr || []).concat(String(err && err.message).slice(0, 200))
    console.error('[eu-island] ' + (err && err.message) + '\n  stack:' + String(err && err.stack).slice(0, 700) + '\n  at:' + String(info.componentStack).slice(0, 300))
  }
  render() { return this.props.children }
}

/**
 * mountEasyUI：React 岛唯一入口——
 * 挂载 easyui 组件到 Vue 提供的 DOM 容器，数据 props 进、事件回调出。
 * 禁止在业务代码中散装 createRoot。
 *
 * 用法：
 *   const unmount = mountEasyUI(Button, el, {
 *     props: { variant: 'primary', children: '保存' },
 *     on: { click: () => {} }
 *   })
 *
 * 返回 unmount 函数（Vue onBeforeUnmount 调用清理）。
 */
const roots = new Map()

export function mountEasyUI(Component, targetEl, { props = {}, on = {} } = {}) {
  // 同容器重复调用 = 复用 root 重 render（props 更新触达岛内组件，NumberMorph 等
  // 内部 useEffect 依赖 props 变化触发动画）；跨卸载仍走 unmount。
  let root = roots.get(targetEl)
  if (!root) {
    root = createRoot(targetEl)
    roots.set(targetEl, root)
  }

  const reactProps = { ...props }
  for (const [event, callback] of Object.entries(on)) {
    reactProps[`on${event[0].toUpperCase()}${event.slice(1)}`] = callback
  }

  root.render(
    <IslandBoundary>
      <ThemeProvider>
        <Component {...reactProps} />
      </ThemeProvider>
    </IslandBoundary>
  )

  return function unmount() {
    try { root.unmount() } catch { /* 双卸载容错 */ }
    roots.delete(targetEl)
  }
}
