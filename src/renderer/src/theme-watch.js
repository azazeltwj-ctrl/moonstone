import { ref } from 'vue'

/**
 * 主题切换响应源：ECharts（canvas）等不参与 CSS 继承的渲染需要实际色值，
 * 而 getComputedStyle 取到的值不随主题自动重算——组件在 computed 中引用
 * themeTick.value 建立依赖，主题切换时所有依赖它的 computed 失效重算。
 */
export const themeTick = ref(0)

let mo = null

export function startThemeWatch() {
  if (mo || typeof document === 'undefined') return
  mo = new MutationObserver(() => { themeTick.value++ })
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
}
