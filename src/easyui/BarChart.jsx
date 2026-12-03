import { useId, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { useElementWidth } from './chart-primitives.jsx'

/**
 * easyui BarChart（easyui.site bar-chart 移植，照源码改写）：
 * 手写零依赖 SVG 柱状图（grouped 布局）——Y 轴紧凑刻度 + 类目 hover 十字读值浮层 +
 * framer-motion 柱形 morph（数据刷新可打断，reduced-motion 直落）+ 多系列图例。
 * 剥 TS 与 Tailwind → eu- 样式类 + 主题 CSS 变量。
 * 岛红线：数据 props 进，无业务状态。
 *
 * 用法：
 *   <BarChart data={[{ label: 'logs-app', rate: 1200 }]}
 *     series={[{ key: 'rate', label: 'index rate', color: 'var(--accent)' }]}
 *     height={220} unit=" /s" formatValue={(v) => v + ' /s'} />
 */
const W = 600
const PADL = 46, PADR = 12, PADT = 12, PADB = 26

const defFmt = (n) => Number(n).toLocaleString('en-US')
const defTick = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M'
  : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : String(Math.round(n * 10) / 10))

const clipLbl = (s) => (s && s.length > 14 ? s.slice(0, 13) + '…' : s)

export function BarChart({ data = [], series = [], height = 260, formatValue = defFmt, formatTick = defTick, showLegend = true, ariaLabel, className = '' }) {
  const reduce = useReducedMotion()
  const uid = useId().replace(/:/g, '')
  const [rootRef] = useElementWidth(640)
  const svgRef = useRef(null)
  const [scrub, setScrub] = useState(null)   // { i, x, vals: [{label,color,value}] }

  const iw = W - PADL - PADR
  const ih = height - PADT - PADB
  let max = 0
  for (const d of data) for (const s of series) { const v = d[s.key]; if (Number.isFinite(v) && v > max) max = v }
  const yTop = max > 0 ? max * 1.15 : 1
  const yPix = (v) => PADT + ih - (v / yTop) * ih

  const n = data.length
  const slot = n ? iw / n : iw
  const groupW = slot * 0.62
  const barW = series.length ? Math.min(38, groupW / series.length) : 0

  const enter = (el) => (reduce ? {} : { initial: { y: PADT + ih, height: 0 }, animate: { y: el.y, height: el.h }, transition: { type: 'spring', duration: 0.5, bounce: 0 } })

  function onMove(e) {
    if (!n) return
    const rect = svgRef.current.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * W
    const i = Math.max(0, Math.min(n - 1, Math.floor((px - PADL) / slot)))
    const cx = PADL + slot * (i + 0.5)
    setScrub({
      i, x: cx,
      vals: series.map((s) => ({ label: s.label, color: s.color, value: data[i][s.key] }))
    })
  }

  const legend = series.length > 1 && showLegend

  return (
    <div ref={rootRef} className={'eu-bc ' + className}>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${height}`} style={{ width: '100%', height: height + 'px', display: 'block' }}
        onMouseMove={onMove} onMouseLeave={() => setScrub(null)}
        role="img" aria-label={ariaLabel || (series.map((s) => s.label).join('/') + ' 柱状图')}>
        {/* y 网格 3 线 */}
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={PADL} x2={W - PADR} y1={PADT + ih * (1 - f)} y2={PADT + ih * (1 - f)}
              stroke="var(--border)" strokeWidth="1" opacity={f === 0 ? 0.9 : 0.45} />
            <text x={PADL - 6} y={PADT + ih * (1 - f) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--fg3)">
              {formatTick(yTop * f)}</text>
          </g>
        ))}
        {/* 类目热区 + 柱形 */}
        {data.map((d, i) => {
          const x0 = PADL + slot * i
          const bw = barW
          const total = series.length * bw
          return (
            <g key={i}>
              {scrub && scrub.i === i && (
                <rect x={x0} y={PADT} width={slot} height={ih} fill="var(--hoverbg)" opacity="0.5" rx="6" />
              )}
              {series.map((s, si) => {
                const v = Number.isFinite(d[s.key]) ? d[s.key] : 0
                const h = Math.max(0, ih * (v / yTop))
                const el = { y: yPix(v), h }
                return (
                  <motion.rect key={s.key}
                    x={x0 + (groupW - total) / 2 + si * bw + 1}
                    width={Math.max(1, bw - 2)}
                    rx="3"
                    fill={s.color}
                    {...enter(el)} />
                )
              })}
              <text x={x0 + slot / 2} y={height - 7} textAnchor="middle" fontSize="9.5" fill={scrub && scrub.i === i ? 'var(--fg)' : 'var(--fg3)'}>
                {clipLbl(d.label)}
                <title>{d.label}</title>
              </text>
            </g>
          )
        })}
        {/* 空态 */}
        {!n && (
          <text x={W / 2} y={height / 2} textAnchor="middle" fontSize="12" fill="var(--fg3)">暂无数据</text>
        )}
      </svg>
      {/* hover 读值浮层 */}
      {scrub && (
        <div className="eu-acc-tip" style={{ left: `calc(${(scrub.x / W) * 100}% )` }}>
          <div className="eu-acc-tip-t mono">{clipLbl(data[scrub.i]?.label)}</div>
          {scrub.vals.map((v, i) => (
            <div key={i} className="eu-acc-tip-r">
              <span className="sw" style={{ background: v.color }}></span>
              <span className="lb">{v.label}</span>
              <span className="vv tnum">{Number.isFinite(v.value) ? formatValue(v.value) : '—'}</span>
            </div>
          ))}
        </div>
      )}
      {/* 图例（多系列） */}
      {legend && (
        <div className="eu-acc-legend">
          {series.map((s) => (
            <span key={s.key} className="eu-acc-li">
              <span className="sw" style={{ background: s.color }}></span>{s.label}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
