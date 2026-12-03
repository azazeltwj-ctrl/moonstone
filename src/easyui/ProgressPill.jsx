import { AnimatePresence, motion } from 'framer-motion'

/**
 * easyui ProgressPill：进行时浮标。
 * 长任务执行中的全局反馈：不定态微光条 → 随 done/total 变确定态进度。
 * 岛无状态：open/label/done/total 全由 Vue 侧 props 驱动，主题走 CSS 变量。
 */
export function ProgressPill({ open = false, label = '', done = 0, total = 0 }) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="eu-ppill"
          initial={{ opacity: 0, y: -16, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -12, scale: 0.94 }}
          transition={{ type: 'spring', stiffness: 420, damping: 30 }}
        >
          <span className="eu-ppill-spin" aria-hidden="true" />
          <div className="eu-ppill-main">
            <div className="eu-ppill-label">{label}</div>
            <div className="eu-ppill-bar">
              <div className={'eu-ppill-fill' + (pct == null ? ' indet' : '')} style={pct != null ? { width: pct + '%' } : undefined} />
            </div>
          </div>
          {total > 0 && <span className="eu-ppill-count tnum">{done}/{total}</span>}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
