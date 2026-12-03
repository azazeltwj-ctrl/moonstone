import { createRoot } from 'react-dom/client'

let toastSeq = 0
let toastHost = null

function getHost() {
  if (!toastHost || !toastHost.isConnected) {
    toastHost = document.createElement('div')
    toastHost.id = 'eu-toast-host'
    toastHost.style.cssText = 'position:fixed; bottom:44px; right:18px; display:flex; flex-direction:column; gap:9px; z-index:200'
    document.body.appendChild(toastHost)
  }
  return toastHost
}

/**
 * easyui Toast：命令式调用——可从 Vue 直接调用
 * toast('保存成功') / toast('已删除', { undo: () => restore() })
 * 动效用 CSS（framer-motion 保留给 Sheet/Tabs/NumberMorph 等组件级场景）
 */
export function toast(message, { undo, duration = 3200 } = {}) {
  const host = getHost()
  const wrap = document.createElement('div')
  wrap.className = 'eu-toast-wrap'
  const id = 'eu-toast-' + (++toastSeq)
  wrap.innerHTML =
    '<div class="eu-toast" id="' + id + '">' +
    '<span>' + message + '</span>' +
    (undo ? '<button type="button" class="eu-toast-undo">撤销</button>' : '') +
    '</div>'
  host.appendChild(wrap)
  // spring 入场：rAF 后加类触发 transition
  requestAnimationFrame(() => requestAnimationFrame(() => {
    wrap.querySelector('.eu-toast').classList.add('eu-toast-in')
  }))

  function kill() {
    var t = wrap.querySelector('.eu-toast')
    if (t) { t.classList.add('eu-toast-out') }
    setTimeout(function(){ wrap.remove() }, 280)
  }
  if (undo) {
    wrap.querySelector('.eu-toast-undo').addEventListener('click', function(){
      undo(); kill()
    })
  }
  setTimeout(kill, duration)
  return kill
}
