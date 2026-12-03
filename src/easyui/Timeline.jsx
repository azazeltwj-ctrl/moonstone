import { motion } from 'framer-motion'

/**
 * easyui Interactive Timeline：告警历史 RESOLVED 归档时间线。
 * 左列节点圆点+连线，右列内容；点击行 → onPick(id) 回抛 Vue 展开 AlertDetail。
 * 岛红线：数据 props 进 / 事件出，岛无状态（展开详情由 Vue 侧渲染）。
 *
 * 用法：<Timeline items={[{ id, ts, tone, title, meta, chips }]} on={{ pick: fn }} />
 */
export function Timeline({ items = [], activeId = null, onPick }) {
  return (
    <div className="eu-tl">
      {items.map((it, i) => (
        <motion.div
          key={it.id}
          className={'eu-tl-row' + (activeId === it.id ? ' on' : '')}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: Math.min(i * 0.04, 0.3), duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          onClick={() => onPick && onPick(it.id)}
          role="button"
          aria-expanded={activeId === it.id}
        >
          <div className="eu-tl-rail">
            <span className={'eu-tl-dot ' + (it.tone || 'ok')} />
            {i < items.length - 1 && <span className="eu-tl-line" />}
          </div>
          <div className="eu-tl-main">
            <div className="eu-tl-top">
              <span className="eu-tl-title">{it.title}</span>
              <span className="eu-tl-ts tnum mono">{it.ts}</span>
            </div>
            <div className="eu-tl-meta">{it.meta}</div>
            {it.chips && it.chips.length > 0 && (
              <div className="eu-tl-chips">
                {it.chips.slice(0, 3).map((c, j) => <span key={j} className="chip">{c}</span>)}
              </div>
            )}
          </div>
          <motion.svg className="eu-tl-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
            animate={{ rotate: activeId === it.id ? 180 : 0 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}>
            <path d="M6 9l6 6 6-6" />
          </motion.svg>
        </motion.div>
      ))}
      {!items.length && <div className="eu-tl-empty">暂无归档事件</div>}
    </div>
  )
}
