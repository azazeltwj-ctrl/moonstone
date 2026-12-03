import { AnimatePresence, motion } from 'framer-motion'

/** easyui Smooth Accordion：grid-rows 0fr→1fr 弹簧高度动画（可单开/多开） */
export function Accordion({ items = [], openSet, onToggle }) {
  const open = openSet || new Set()
  return (
    <div className="eu-acc">
      {items.map((item, i) => {
        const isOpen = open.has(i)
        return (
          <div key={i} className={'eu-acc-item' + (isOpen ? ' open' : '')}>
            <button type="button" className="eu-acc-h" onClick={() => onToggle && onToggle(i)}>
              <span className="eu-acc-t">{item.title}</span>
              {item.summary && <span className="eu-acc-sum">{item.summary}</span>}
              <svg className="eu-acc-cv" width="14" height="14" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 300, damping: 32 }}
                  style={{ overflow: 'hidden' }}
                >
                  <div className="eu-acc-body">{item.content}</div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )
      })}
    </div>
  )
}
