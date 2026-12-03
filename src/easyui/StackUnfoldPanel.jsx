import { AnimatePresence, motion } from 'framer-motion'
import { RingToggle } from './RingToggle.jsx'
import { Button } from './Button.jsx'

/**
 * StackUnfoldPanel — easyui.site/components/stack-unfold-panel 移植（2026-11-18 告警规则列表）：
 * 垂直卡片堆叠手风琴——收起=序号+名称+启停环，展开=配置键值+编辑/删除操作行，spring 下展开相邻卡片平滑位移。
 * 2026-11-18 用户裁决：启停不进展开体——收起行直接可切，启停环上移到卡头（静态徽标随启停语义退役）。
 * 偏差记录（岛红线：数据进/事件出）：官网 content 为自由 ReactNode 段落，岛桥传不了节点——
 * 改为结构化 meta 键值行 + onCardAction(id, action) 回调；confirmDelete 由数据驱动（删除两步确认按钮文案随 cards 重渲染）。
 * Props:
 *   cards: [{ id, title, enabled?(bool), confirmDelete?(bool), meta?: [[k,v],...] }]
 *   expandedIds: string[]（受控）  onExpandedChange(ids)
 *   onCardAction(id, 'toggle'|'edit'|'delete')   variant: 'default'|'minimal'
 */
export function StackUnfoldPanel({ cards = [], expandedIds = [], onExpandedChange, onCardAction, allowMultiple = false, variant = 'default' }) {
  const toggle = (id) => {
    if (!onExpandedChange) return
    const next = expandedIds.includes(id)
      ? expandedIds.filter((x) => x !== id)
      : (allowMultiple ? [...expandedIds, id] : [id])
    onExpandedChange(next)
  }
  const act = (id, action) => { if (onCardAction) onCardAction(id, action) }
  return (
    <div className={'eu-sup' + (variant === 'minimal' ? ' minimal' : '')}>
      {cards.map((c, i) => {
        const open = expandedIds.includes(c.id)
        return (
          <div key={c.id} className={'eu-sup-card' + (open ? ' open' : '') + (c.enabled === false ? ' off' : '')}>
            {/* 卡头用 div[role=button]（内嵌 RingToggle 是真 <button>，button 不能嵌套 button）；
                Enter/Space 展开收起；焦点落在内嵌启停环上时 keydown 交还原生行为 */}
            <div className="eu-sup-head" role="button" tabIndex={0} aria-expanded={open}
              onClick={() => toggle(c.id)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(c.id) }
              }}>
              <span className="eu-sup-idx">{String(i + 1).padStart(2, '0')}</span>
              <span className="eu-sup-title">{c.title}</span>
              {c.enabled != null ? (
                <span className="eu-sup-tgl" onClick={(e) => e.stopPropagation()}>
                  <RingToggle enabled={!!c.enabled} size={22} thickness={3} animateIn={false}
                    label={c.enabled ? '停用规则' : '启用规则'}
                    onChange={() => act(c.id, 'toggle')} />
                </span>
              ) : null}
              <svg className="eu-sup-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
            </div>
            <AnimatePresence initial={false}>
              {open && (
                <motion.div className="eu-sup-body"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 34 }}>
                  <div className="eu-sup-body-in">
                    {c.meta && c.meta.length ? (
                      <div className="eu-sup-meta">
                        {c.meta.map(([k, v]) => (
                          <div className="eu-sup-kv" key={k}><span className="k">{k}</span><span className="v">{v}</span></div>
                        ))}
                      </div>
                    ) : null}
                    <div className="eu-sup-ops">
                      <span className="grow" />
                      <Button variant="default" size="xs" onClick={() => act(c.id, 'edit')}>编辑</Button>
                      <Button variant="danger" size="xs" onClick={() => act(c.id, 'delete')}>{c.confirmDelete ? '确认删除' : '删除'}</Button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )
      })}
    </div>
  )
}
