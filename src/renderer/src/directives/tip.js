import { ref } from 'vue'

/**
 * v-tip：截断文本的自绘悬浮提示（替代原生 title——原生样式不可控且延迟长）。
 * 用法：v-tip="'完整文本'"；元素实际溢出（scrollWidth > clientWidth）时才显示。
 * 单例浮层，跟随目标元素顶部居中，深色玻璃风格。
 */
const tipEl = ref(null)
let tipText = ''
let hideTimer = null

function ensureEl() {
  if (tipEl.value) return tipEl.value
  const el = document.createElement('div')
  el.className = 'v-tip'
  el.setAttribute('role', 'tooltip')
  document.body.appendChild(el)
  tipEl.value = el
  return el
}

function show(target, text) {
  const el = ensureEl()
  clearTimeout(hideTimer)
  tipText = text
  el.textContent = text
  el.style.opacity = '0'
  el.style.display = 'block'
  const r = target.getBoundingClientRect()
  // 先放置再测量
  const tw = el.offsetWidth
  let left = r.left + r.width / 2 - tw / 2
  left = Math.max(8, Math.min(left, window.innerWidth - tw - 8))
  const top = r.top - el.offsetHeight - 8
  el.style.left = left + 'px'
  el.style.top = Math.max(6, top) + 'px'
  el.style.opacity = '1'
}

function hide() {
  const el = tipEl.value
  if (!el) return
  hideTimer = setTimeout(() => { el.style.display = 'none' }, 80)
}

export const vTip = {
  mounted(el, binding) {
    const enter = () => {
      const text = binding.value
      if (!text) return
      // 仅在文本确实被截断时显示（单行/多行均可）
      const truncated = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
      if (truncated) show(el, text)
    }
    el.__tipEnter = enter
    el.__tipLeave = hide
    el.addEventListener('mouseenter', enter)
    el.addEventListener('mouseleave', hide)
  },
  updated(el, binding) {
    el.__tipText = binding.value
  },
  unmounted(el) {
    el.removeEventListener('mouseenter', el.__tipEnter)
    el.removeEventListener('mouseleave', el.__tipLeave)
    hide()
  }
}
