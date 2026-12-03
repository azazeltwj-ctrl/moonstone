import { useEffect, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

/**
 * easyui SettleModal（easyui.site 移植）：0.94 → 1.02 → 1.0 的 settle 落位（带轻微上浮），非普通 fade。
 * 站点版为 children/footer 槽；岛桥接序列化受限，扩展为声明式确认字段（targets/api/warn/requirePhrase），
 * 短语输入受控（phrase 进 / onPhraseChange 出），footer 用 easyui Button 语言。岛无业务状态。
 */
export function SettleModal({
  open = false, onClose, title = '', icon = '#i-alert', description = '', warn = '',
  api = '', targets = [], danger = false, size = 'sm',
  confirmText = '确认', cancelText = '取消', busy = false, confirmDisabled = false,
  requirePhrase = false, phrase = '', phrasePlaceholder = '', onPhraseChange, onConfirm
}) {
  const inputRef = useRef(null)
  useEffect(() => {
    if (open && requirePhrase && inputRef.current) inputRef.current.focus()
  }, [open, requirePhrase])
  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape' && onClose) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="eu-settle-mask" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onClick={(e) => { if (e.target === e.currentTarget && onClose) onClose() }}>
          <motion.div className={'eu-settle sz-' + size}
            initial={{ opacity: 0, y: 16, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: [1.02, 1] }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}>
            <div className={'eu-settle-t' + (danger ? ' danger' : '')}>
              <svg className="ic" style={{ width: 15, height: 15 }}><use href={icon} /></svg>{title}
            </div>
            {description && <div className="eu-settle-d">{description}</div>}
            {targets && targets.length > 0 && <div className="eu-settle-targets mono">{targets.join('、')}</div>}
            {api && <div className="eu-settle-api mono">{api}</div>}
            {warn && <div className="warn-line" style={{ marginTop: 9 }}>{warn}</div>}
            {requirePhrase && (
              <div className="eu-settle-phrase">
                <input ref={inputRef} type="text" value={phrase} placeholder={phrasePlaceholder} spellCheck="false"
                  onChange={(e) => onPhraseChange && onPhraseChange(e.target.value)} />
              </div>
            )}
            <div className="eu-settle-f">
              <button type="button" className="eb-btn eb-xs" disabled={busy} onClick={onClose}>{cancelText}</button>
              <button type="button" className={'eb-btn eb-xs ' + (danger ? 'eb-danger' : 'eb-primary')}
                disabled={busy || confirmDisabled} onClick={onConfirm}>
                {busy ? '执行中…' : confirmText}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
