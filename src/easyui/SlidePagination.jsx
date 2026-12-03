import { motion } from 'framer-motion'

/**
 * easyui SlidePagination（easyui.site 移植）：活动页 pill 以 layoutId 弹簧滑到新页（非瞬切）。
 * pageCount/page 受控进，onChange(page) 出；siblingCount 控制当前页两侧可见页数，超出以 … 折叠。
 * 岛无业务状态。
 */
export function SlidePagination({ pageCount = 1, page, defaultPage = 1, siblingCount = 1, showControls = true, onChange , pillId = '' }) {
  const cur = page ?? defaultPage ?? 1
  const range = (s, e) => Array.from({ length: Math.max(0, e - s + 1) }, (_, i) => s + i)
  const totalSlots = siblingCount * 2 + 5
  let items
  if (pageCount <= totalSlots) {
    items = range(1, pageCount)
  } else {
    const l = Math.max(cur - siblingCount, 1)
    const r = Math.min(cur + siblingCount, pageCount)
    const leftEll = l > 2
    const rightEll = r < pageCount - 1
    if (!leftEll && rightEll) items = [...range(1, 3 + siblingCount * 2), '…', pageCount]
    else if (leftEll && !rightEll) items = [1, '…', ...range(pageCount - (2 + siblingCount * 2), pageCount)]
    else items = [1, '…', ...range(l, r), '…', pageCount]
  }
  const go = (p) => { if (p >= 1 && p <= pageCount && p !== cur && onChange) onChange(p) }
  return (
    <div className="eu-slidepag">
      {showControls && (
        <button type="button" className="eu-slidepag-btn" disabled={cur <= 1} aria-label="上一页"
          onClick={() => go(cur - 1)}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
            strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>
        </button>
      )}
      {items.map((it, i) => it === '…' ? (
        <span key={'e' + i} className="eu-slidepag-ellipsis">…</span>
      ) : (
        <button key={it} type="button" className={'eu-slidepag-btn' + (it === cur ? ' on' : '')} onClick={() => go(it)}>
          {it === cur && (
            <motion.span layoutId={'eu-slidepag-pill-' + pillId} className="eu-slidepag-pill"
              transition={{ type: 'spring', stiffness: 480, damping: 36 }} />
          )}
          <span className="eu-slidepag-num">{it}</span>
        </button>
      ))}
      {showControls && (
        <button type="button" className="eu-slidepag-btn" disabled={cur >= pageCount} aria-label="下一页"
          onClick={() => go(cur + 1)}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
            strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>
        </button>
      )}
    </div>
  )
}
