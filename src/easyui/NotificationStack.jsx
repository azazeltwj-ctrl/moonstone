import { motion, AnimatePresence } from 'framer-motion'

/**
 * easyui Notification Stack：右上角堆叠通知。
 * items 顺序渲染为堆栈（新项在上），出入场弹簧；dismiss 回抛 Vue。
 * 岛红线：数据 props 进 / 事件出。
 *
 * 用法：<NotificationStack items={[{ id, tone, title, meta }]} on={{ dismiss: fn }} />
 */
export function NotificationStack({ items = [], onDismiss }) {
  return (
    <div className="eu-nstack" aria-live="polite">
      <AnimatePresence initial={false}>
        {items.map((n) => (
          <motion.div
            key={n.id}
            className={'eu-nstack-item ' + (n.tone || 'info')}
            layout
            initial={{ opacity: 0, x: 48, scale: 0.94 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 48, scale: 0.94 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
          >
            <span className="eu-nstack-bar" />
            <div className="eu-nstack-main">
              <div className="eu-nstack-title">{n.title}</div>
              {n.meta && <div className="eu-nstack-meta">{n.meta}</div>}
            </div>
            {onDismiss && (
              <button type="button" className="eu-nstack-x" aria-label="关闭通知"
                onClick={() => onDismiss(n.id)}>✕</button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
