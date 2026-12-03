import { motion, AnimatePresence } from 'framer-motion'

/**
 * easyui AnimatedTabs（easyui.site 移植）：物理 pill 滑块在页签间连续滑动（layoutId 弹簧）。
 * 站点版为非受控（defaultTab + 内嵌 content 切换）；岛桥接序列化受限，改为受控开关器——
 * tabs/active 进、onChange(id) 出，内容切换由宿主侧处理。岛仍无业务状态。
 */
export function AnimatedTabs({ tabs = [], active, onChange, pillId = '' }) {
  return (
    <div className="eu-atabs">
      {tabs.map((t) => (
        <button key={t.id} type="button"
          className={'eu-atab' + (t.id === active ? ' on' : '')}
          onClick={() => onChange && onChange(t.id)}>
          {t.id === active && (
            <motion.span layoutId={'eu-atabs-pill-' + pillId} className="eu-atab-pill"
              transition={{ type: 'spring', stiffness: 420, damping: 34 }} />
          )}
          <span className="eu-atab-l">{t.label}</span>
        </button>
      ))}
    </div>
  )
}
