import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { useUiStore } from './stores/ui.js'
import { startThemeWatch } from './theme-watch.js'
import { vTip } from './directives/tip.js'
import { mountEasyUI, Button, Sheet, Tabs, Accordion, toast, Skeleton, NumberMorph, Earnings, Timeline, NotificationStack, AreaChartCard } from '../../easyui/index.js'
import './theme/base.css'
import './theme/tokens-obsidian.css'
import './theme/tokens-glacial.css'

startThemeWatch()

const app = createApp(App)
app.directive('tip', vTip)
// 渲染错误带组件名上报——否则只有裸 TypeError 无从定位
app.config.errorHandler = (err, instance, info) => {
  const comp = instance && (instance.$options && (instance.$options.__name || instance.$options.name)) || '?'
  console.error(`[vue:${comp}] ${info}:`, err && err.stack ? err.stack.split('\n').slice(0, 4).join(' | ') : err)
}
const pinia = createPinia()
app.use(pinia)
app.mount('#app')

// 调试/冒烟通道：响应式驱动 UI（免 reload）；store 不含凭据，单机工具可接受
window.__ui = useUiStore()
//  D0：React 岛组件暴露到调试通道（岛红线 ③：业务代码一律走 mountEasyUI，不散装 createRoot）
window.__eu = { mountEasyUI, Button, Sheet, Tabs, Accordion, toast, Skeleton, NumberMorph, Earnings, Timeline, NotificationStack, AreaChartCard }
