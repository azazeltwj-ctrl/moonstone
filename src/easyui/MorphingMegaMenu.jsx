import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

/**
 * easyui MorphingMegaMenu(easyui.site /components/morphing-mega-menu 移植):
 * 触发器 → 共享 morphing 面板(spring 位移/缩放 + 箭头指向触发器)。
 * 站点版为多触发器导航(items=trigger+links);岛桥接受限改为单触发器受控形态——
 * items 为面板选项行(主题场景:id/label/desc/swatch),active 进、onChange(id) 出,
 * 开合为视图状态留在岛内。Swizzle 记录:面板行渲染色板 swatch 替代站点 links 组。
 */
export function MorphingMegaMenu({ items = [], active, label = '主题', onChange }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onDoc = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false)
    }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('click', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const current = items.find((it) => it.id === active)

  return (
    <div className="eu-mmega" ref={rootRef}>
      <button type="button" className={'eu-mmega-t' + (open ? ' open' : '')}
        onClick={() => setOpen((v) => !v)}>
        <span className="eu-mmega-dot" style={{ background: current && current.swatch ? current.swatch[0] : 'var(--accent)' }} />
        {label} · {current ? current.label : '—'}
        <motion.span className="eu-mmega-chev" animate={{ rotate: open ? 180 : 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 30 }}>▾</motion.span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="eu-mmega-panel"
            initial={{ opacity: 0, y: -8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}>
            <span className="eu-mmega-arrow" />
            {items.map((it) => (
              <button key={it.id} type="button"
                className={'eu-mmega-row' + (it.id === active ? ' on' : '')}
                onClick={() => { onChange && onChange(it.id); setOpen(false) }}>
                <span className="eu-mmega-sw">
                  {(it.swatch || []).map((c, i) => (
                    <span key={i} className="eu-mmega-sw-i" style={{ background: c }} />
                  ))}
                </span>
                <span className="eu-mmega-rt">
                  <span className="eu-mmega-rn">{it.label}</span>
                  {it.desc && <span className="eu-mmega-rd">{it.desc}</span>}
                </span>
                {it.id === active && (
                  <motion.svg className="eu-mmega-check" viewBox="0 0 24 24" initial={{ scale: 0.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 28 }}>
                    <path d="M20 6 9 17l-5-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                  </motion.svg>
                )}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
