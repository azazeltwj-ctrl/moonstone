import { useState, useRef, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

/**
 * easyui Combobox（easyui.site 移植）：可搜索下拉——触发器 + 内嵌搜索 + 高亮滑动（layoutId）+ 选中 ✓ 弹入。
 * options:[{value,label,keywords?,disabled?}]，value 受控进、onValueChange 出；
 * open/q/highlight 为视觉态（岛红线：无业务状态）。gid 保证多实例 layoutId 隔离。
 */
export function Combobox({
  options = [], value, gid = 'cmb', width, searchable = true,
  placeholder = '请选择', searchPlaceholder = '搜索…', emptyText = '无匹配项',
  align = 'start', disabled = false, maxRows = 200,
  switcher = null,   // 可选头部开关行：{ label, on, onChange(v) }
  onValueChange
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(0)
  const [drop, setDrop] = useState('down')   // 空间不足时自动上开（贴底工具条场景）
  const ref = useRef(null)
  const listRef = useRef(null)
  const hiFromKey = useRef(true)   /* 高亮变化是否来自键盘/打开定位——鼠标 hover 不滚动列表（否则滚动让光标下换行→连锁 mouseenter→列表飞滚） */
  const sel = options.find((o) => o.value === value)

  const filtered = (searchable && q)
    ? options.filter((o) => (o.label + ' ' + (o.keywords || []).join(' ')).toLowerCase().includes(q.toLowerCase()))
    : options
  /* 大清单渲染上限（千级 options 一次性出 DOM 会卡）：只渲染前 maxRows，键盘导航对齐可视子集 */
  const shown = filtered.slice(0, maxRows)

  useEffect(() => { if (open) { hiFromKey.current = true; setQ(''); setHi(Math.max(0, shown.findIndex((o) => o.value === value))) } }, [open])

  /* 打开时测空间：下方不足 250px 且上方够就上开，避免贴底工具条的下拉开出屏幕 */
  useEffect(() => {
    if (!open || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    setDrop(window.innerHeight - r.bottom < 250 && r.top > 250 ? 'up' : 'down')
  }, [open])

  /* 高亮项滚入视野：只滚列表容器自身（scrollIntoView 会连带滚动页面祖先，把列表顶上去）。
     仅键盘导航/打开定位时滚动；鼠标 hover 只改高亮不滚动（滚动让光标下的行变化→连锁 mouseenter） */
  useEffect(() => {
    if (!open || !listRef.current || !hiFromKey.current) return
    const el = listRef.current.children[hi]
    if (el) listRef.current.scrollTop = Math.max(0, el.offsetTop - listRef.current.offsetTop - 6)
  }, [hi, open])

  useEffect(() => {
    if (!open) return
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    const onKey = (e) => {
      if (e.key === 'Escape') { setOpen(false); return }
      if (e.key === 'ArrowDown') { e.preventDefault(); hiFromKey.current = true; setHi((h) => Math.min(shown.length - 1, h + 1)) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); hiFromKey.current = true; setHi((h) => Math.max(0, h - 1)) }
      else if (e.key === 'Enter' && shown[hi]) {
        e.preventDefault()
        setOpen(false)
        onValueChange && onValueChange(shown[hi].value)
      }
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey) }
  }, [open, shown, hi])

  return (
    <div ref={ref} className={'eu-cmb' + (open ? ' open' : '')} style={width ? { width } : undefined}>
      <button type="button" className="eu-cmb-tri" disabled={disabled} aria-label={placeholder}
        onClick={() => setOpen(!open)}>
        <span className="eu-cmb-l">{sel ? (sel.selLabel || sel.label) : placeholder}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className={'eu-cmb-pop' + (drop === 'up' ? ' up' : '')}
            style={align === 'end' ? { left: 'auto', right: 0 } : undefined}
            initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 500, damping: 32 }}>
            {searchable && (
              <div className="eu-cmb-search">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" /></svg>
                <input autoFocus value={q} placeholder={searchPlaceholder} spellCheck="false" onChange={(e) => { setQ(e.target.value); setHi(0) }} />
              </div>
            )}
            <div className="eu-cmb-list" ref={listRef}>
              {switcher && (
                <button type="button" className={'eu-cmb-sw' + (switcher.on ? ' on' : '')}
                  onClick={(e) => { e.stopPropagation(); switcher.onChange && switcher.onChange(!switcher.on) }}>
                  <span className={'eu-cmb-sw-dot' + (switcher.on ? ' on' : '')}></span>{switcher.label}
                </button>
              )}
              {shown.map((o, idx) => (
                <button key={o.value} type="button"
                  className={'eu-cmb-opt' + (o.value === value ? ' on' : '') + (idx === hi ? ' hi' : '')}
                  onMouseEnter={() => { hiFromKey.current = false; setHi(idx) }}
                  onClick={() => { setOpen(false); onValueChange && onValueChange(o.value) }}>
                  {idx === hi && (
                    <motion.span layoutId={'eu-cmb-hl-' + gid} className="eu-cmb-hl"
                      transition={{ type: 'spring', stiffness: 500, damping: 34 }} />
                  )}
                  <span className="eu-cmb-lbl">
                    {o.label}
                    {o.desc && <span className="eu-cmb-desc">{o.desc}</span>}
                  </span>
                  {o.badge && <span className="eu-cmb-badge">{o.badge}</span>}
                  {o.value === value && (
                    <motion.span className="eu-cmb-ck" initial={{ scale: 0 }} animate={{ scale: 1 }}>✓</motion.span>
                  )}
                </button>
              ))}
              {!shown.length && <div className="eu-cmb-empty">{emptyText}</div>}
              {shown.length < filtered.length && <div className="eu-cmb-empty">共 {filtered.length} 项 · 输入关键字筛选</div>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
