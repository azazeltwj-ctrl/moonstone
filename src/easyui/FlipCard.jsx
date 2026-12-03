import { useState } from 'react'

/**
 * easyui FlipCard：翻面卡。
 * 正面大数计数，点击整卡翻面展示 items 明细；键盘 Enter/Space 可翻，reduced-motion 退化为无动画。
 * 岛红线：数据 props 进，无业务状态（flipped 为组件内呈现态，同 Earnings hover）。
 *
 * 用法：<FlipCard title="集群插件" count={6} unit=" 个插件" items={[{ name, desc }]} />
 */
export function FlipCard({ title = '', count = 0, unit = '', hint = '点击翻面 · 查看全部', items = [] }) {
  const [flipped, setFlipped] = useState(false)
  const toggle = () => setFlipped((v) => !v)
  return (
    <div
      className={'eu-flip' + (flipped ? ' flipped' : '')}
      role="button" tabIndex={0} aria-pressed={flipped}
      aria-label={title + '，共 ' + count + ' 项，点击翻面查看全部'}
      onClick={toggle}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() } }}
    >
      <div className="eu-flip-inner">
        <div className="eu-flip-face front">
          <div className="eu-flip-k">{title}</div>
          <div className="eu-flip-mid">
            <span className="eu-flip-num tnum">{count}<small>{unit}</small></span>
          </div>
          <div className="eu-flip-hint"><i />{hint}</div>
        </div>
        <div className="eu-flip-face back">
          <div className="eu-flip-k">{title} · 全部 {count} 个</div>
          <div className="eu-flip-list">
            {items.map((it, i) => (
              <div className="eu-flip-li" key={it.name || i}>
                <span className="eu-flip-gem" />
                <span className="eu-flip-nm">{it.name}</span>
                {it.desc ? <span className="eu-flip-desc">{it.desc}</span> : null}
              </div>
            ))}
            {!items.length && <div className="eu-flip-li"><span className="eu-flip-nm">—</span></div>}
          </div>
          <div className="eu-flip-backhint">再点一次翻回</div>
        </div>
      </div>
    </div>
  )
}
