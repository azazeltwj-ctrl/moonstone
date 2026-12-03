import { useState, useRef, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

/**
 * easyui SplitButton（easyui.site 移植）：主操作 + chevron 下拉共享单胶囊轮廓，spring 菜单。
 * options:[{id,label}]，activeId 高亮当前项（✓）；onMainClick / onOptionSelect(id) 出岛。
 */
export function SplitButton({ label = '', icon = '', options = [], activeId = '', variant = 'secondary', size = 'sm', disabled = false, onMainClick, onOptionSelect }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])
  return (
    <div ref={ref} className={'eu-splitbtn' + (disabled ? ' disabled' : '')}>
      <button type="button" className={'eu-splitbtn-main' + (variant === 'primary' ? ' primary' : '')}
        disabled={disabled} onClick={onMainClick}>
        {icon && <svg className="ic" style={{ width: 12, height: 12 }}><use href={icon} /></svg>}
        {label}
      </button>
      <button type="button" className="eu-splitbtn-tri" disabled={disabled} aria-label="更多选项"
        onClick={() => setOpen(!open)}>
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
          strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="eu-splitbtn-menu"
            initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 500, damping: 32 }}>
            {options.map((o) => (
              <button key={o.id} type="button" className={o.id === activeId ? 'on' : ''}
                onClick={() => { setOpen(false); onOptionSelect && onOptionSelect(o.id) }}>
                <span className="eu-splitbtn-ck">{o.id === activeId ? '✓' : ''}</span>{o.label}
                {o.hint && <span className="eu-splitbtn-hint">{o.hint}</span>}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
