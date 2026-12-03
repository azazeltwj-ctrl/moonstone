import { AnimatePresence, motion } from 'framer-motion'

/** easyui Sheet：右侧抽屉，spring 滑入/滑出，遮罩点击关闭 */
export function Sheet({ open = false, title = '', width = 500, onClose, children, footer }) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="eu-sheet-mask"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          onClick={(e) => { if (e.target === e.currentTarget && onClose) onClose() }}
        >
          <motion.div
            className="eu-sheet"
            style={{ width: `min(${width}px, 92vw)` }}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 300, damping: 32 }}
          >
            <div className="eu-sheet-h">
              <span className="eu-sheet-t">{title}</span>
              {onClose && <button type="button" className="eu-sheet-x" onClick={onClose}>✕</button>}
            </div>
            <div className="eu-sheet-b">{children}</div>
            {footer && <div className="eu-sheet-f">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
