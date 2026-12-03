import { useState, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

/**
 * easyui FloatingActionDock（easyui.site 移植）：macOS dock 放大曲线的悬浮快捷操作条——
 * 悬停放大 + 微提示，操作全部平铺（宿主不再收进「更多」菜单）。
 * items:[{id,label,icon('#i-*' sprite id),danger,action}]；open 控制出入场；
 * inline=true 时静态嵌入宿主流（批量栏内嵌用），默认 fixed 浮层（行悬停用）。
 * mouseX 仅为放大视觉用，无业务状态。
 */
export function FloatingActionDock({ open = true, items = [], inline = false, style, onMouseEnter, onMouseLeave }) {
  const [mouseX, setMouseX] = useState(null)
  const refs = useRef({})
  return (
    <AnimatePresence>
      {open && (
        <motion.div className={'eu-dock' + (inline ? ' inline' : '')}
          style={style}
          initial={{ opacity: 0, y: 8, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.96 }}
          transition={{ type: 'spring', stiffness: 500, damping: 34 }}
          onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}
          onMouseMove={(e) => setMouseX(e.clientX)}>
          {items.map((it) => {
            const el = refs.current[it.id]
            let scale = 1
            if (el && mouseX != null) {
              const r = el.getBoundingClientRect()
              const d = Math.abs(mouseX - (r.left + r.width / 2)
              )
              scale = 1 + 0.32 * Math.max(0, 1 - d / 110)
            }
            return (
              <button key={it.id} ref={(n) => { refs.current[it.id] = n }} type="button"
                className={'eu-dock-item' + (it.danger ? ' danger' : '')}
                style={{ marginBottom: (scale - 1) * 7 }}
                onClick={it.action}>
                <svg className="eu-dock-ic" style={{ width: 15 * scale, height: 15 * scale }}><use href={it.icon} /></svg>
                <span className="eu-dock-tip">{it.label}</span>
              </button>
            )
          })}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
