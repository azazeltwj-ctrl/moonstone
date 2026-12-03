import { useEffect, useRef, useState } from 'react'

/**
 * easyui Interactive Area Chart：仪表盘图表卡岛。
 * 手写无依赖 SVG area：Catmull-Rom 样条 + 可打断数据集 morph（重采样 64 点 rAF 插值）
 * + scrub tooltip（hover 冻结读值）+ 右上角浮动周期切换器（每卡独立 1h/6h/24h/7d）
 * + 阈值红线（markline 语义保留）。岛红线：数据 props 进 / onSpan 事件出。
 *
 * 用法：
 *   <AreaChartCard series={[{ label, ts, values, color, cmp }]} threshold={85} yMax={100}
 *     unit="%" span="1h" spans={[{id,label}]} onSpan={fn} height={200} />
 */
const N = 64           // morph 重采样点数
const MORPH_MS = 420   // 与 --spring-std 同档

export function AreaChartCard({ series = [], threshold = null, thresholdLabel = '', yMax = null, unit = '', span = '1h', spans = [], onSpan, height = 200, fmt }) {
  const fmtV = fmt || ((v) => (Math.round(v * 100) / 100).toLocaleString('en-US'))

  /* ── 数据准备：重采样到 N 点均匀网格（null 前值填充），目标矩阵驱动 morph ── */
  const targetRef = useRef(null)     // { ys: [seq][N], colors, cmps, labels, ts, yMax, empty }
  const dispRef = useRef(null)       // 当前显示矩阵（morph 起点，可打断）
  const rafRef = useRef(0)
  const [, force] = useState(0)

  function resample(ts, values) {
    if (!ts || !ts.length || !values || !values.length) return new Array(N).fill(null)
    const t0 = ts[0], t1 = ts[ts.length - 1]
    if (t1 <= t0) { const last = values[values.length - 1]; return new Array(N).fill(Number.isFinite(last) ? last : null) }
    let carry = null
    // 找首个有效值做种子（NaN 与 null 同视——上游序列可能混入 NaN，手写 SVG path 不容忍）
    for (let i = 0; i < values.length; i++) { if (Number.isFinite(values[i])) { carry = values[i]; break } }
    const out = new Array(N)
    let j = 0
    for (let k = 0; k < N; k++) {
      const t = t0 + ((t1 - t0) * k) / (N - 1)
      while (j < ts.length - 1 && ts[j + 1] <= t) { j++; if (Number.isFinite(values[j])) carry = values[j] }
      // 线性插值相邻非空样本（简化：前值 carry，采样密时视觉等价）
      out[k] = carry
    }
    return out
  }

  function buildTarget(s) {
    const live = (s || []).filter((x) => x.ts && x.ts.length && x.values && x.values.some((v) => Number.isFinite(v)))
    const main = live.filter((x) => !x.cmp)
    const ys = live.map((x) => resample(x.ts, x.values))
    let max = 0
    for (const x of main) for (const v of x.values) if (Number.isFinite(v) && v > max) max = v
    for (const sdef of s || []) { if (!sdef.cmp && sdef.values) for (const v of sdef.values) if (Number.isFinite(v) && v > max) max = v }
    const yTop = yMax != null ? yMax : (max <= 0 ? 1 : max * 1.15)
    return {
      ys,
      colors: live.map((x) => x.color || 'var(--accent)'),
      cmps: live.map((x) => !!x.cmp),
      labels: live.map((x) => x.label),
      ts: live.length && live[0].ts ? live[0].ts : [],
      tsLast: live.length && live[0].ts ? live[0].ts[live[0].ts.length - 1] : 0,
      yTop,
      empty: !live.length
    }
  }

  useEffect(() => {
    const target = buildTarget(series)
    targetRef.current = target
    if (!dispRef.current) {
      dispRef.current = target   // 首帧直接落位
      force((n) => n + 1)
      return
    }
    // morph：从当前显示矩阵插值到目标（可打断——dispRef 即上一帧结果）
    const from = dispRef.current
    const flat = (m) => m.ys.flat()
    if (!from || from.ys.length !== target.ys.length || flat(from).length !== flat(target).length) {
      dispRef.current = target
      force((n) => n + 1)
      return
    }
    const start = performance.now()
    const fromYs = from.ys.map((r) => r.slice())
    cancelAnimationFrame(rafRef.current)
    const tick = (now) => {
      const p = Math.min(1, (now - start) / MORPH_MS)
      const e = p >= 1 ? 1 : 1 - Math.pow(1 - p, 3)
      dispRef.current = {
        ...target,
        ys: fromYs.map((row, i) => row.map((v, j) => {
          const tv = target.ys[i][j]
          if (v == null && tv == null) return null
          return (v == null ? 0 : v) + ((tv == null ? 0 : tv) - (v == null ? 0 : v)) * e
        }))
      }
      force((n) => n + 1)
      if (p < 1) rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [series])

  const m = dispRef.current
  const W = 600, H = height
  const PADL = 44, PADR = 12, PADT = 10, PADB = 22
  const iw = W - PADL - PADR, ih = H - PADT - PADB
  const yTop = m ? m.yTop : 1

  /* y→px 与 Catmull-Rom 路径 */
  const yPix = (v) => (v == null ? null : PADT + ih - (v / yTop) * ih)
  function smoothPath(pts) {
    if (!pts.length) return ''
    if (pts.length < 3) return 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L')
    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)]
      const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6
      const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6
      d += `C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`
    }
    return d
  }
  function seqPts(row) {
    const pts = []
    for (let k = 0; k < N; k++) {
      const y = yPix(row[k])
      if (y != null && Number.isFinite(y)) pts.push([PADL + (iw * k) / (N - 1), y])
    }
    return pts
  }

  /* ── scrub：hover 冻结读值 ── */
  const svgRef = useRef(null)
  const [scrub, setScrub] = useState(null)   // { k, x, y, vals: [{label,color,value,cmp}] }
  function onMove(e) {
    if (!m || m.empty) return
    const rect = svgRef.current.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * W
    const k = Math.max(0, Math.min(N - 1, Math.round(((px - PADL) / iw) * (N - 1))))
    const vals = m.ys.map((row, i) => ({ label: m.labels[i], color: m.colors[i], value: row[k], cmp: m.cmps[i] }))
    setScrub({ k, x: PADL + (iw * k) / (N - 1), vals, t: m.ts.length ? m.ts[Math.min(k * Math.max(1, Math.floor(m.ts.length / N)), m.ts.length - 1)] : 0 })
  }

  const mainCount = m ? m.cmps.filter((c) => !c).length : 0

  /* 时间轴刻度：起点/中点/终点 */
  const ticks = m && m.ts.length ? [m.ts[0], m.ts[Math.floor(m.ts.length / 2)], m.ts[m.ts.length - 1]] : []
  const fmtT = (t) => {
    if (!t) return ''
    const d = new Date(t)
    const hm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    const spanMs = spans.find((s) => s.id === span)
    return spanMs && spanMs.ms >= 24 * 3600e3 ? `${d.getMonth() + 1}-${d.getDate()} ${hm}` : hm
  }

  return (
    <div className="eu-acc">
      {spans.length > 0 && (
        <div className="eu-acc-spans" role="tablist" aria-label="图表周期">
          {spans.map((s) => (
            <button key={s.id} type="button"
              className={'eu-acc-span' + (s.id === span ? ' on' : '')}
              onClick={() => onSpan && onSpan(s.id)}>{s.label}</button>
          ))}
        </div>
      )}
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H + 'px', display: 'block' }}
        onMouseMove={onMove} onMouseLeave={() => setScrub(null)} role="img" aria-label="趋势图">
        {/* y 网格 3 线 */}
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={PADL} x2={W - PADR} y1={PADT + ih * (1 - f)} y2={PADT + ih * (1 - f)}
              stroke="var(--border)" strokeWidth="1" opacity={f === 0 ? 0.9 : 0.45} />
            <text x={PADL - 6} y={PADT + ih * (1 - f) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--fg3)">
              {fmtV(yTop * f)}</text>
          </g>
        ))}
        {/* 阈值红线 */}
        {threshold != null && threshold < yTop && (
          <g>
            <line x1={PADL} x2={W - PADR} y1={yPix(threshold)} y2={yPix(threshold)}
              stroke="var(--red)" strokeWidth="1.2" strokeDasharray="5 4" opacity="0.6" />
            <text x={W - PADR - 2} y={yPix(threshold) - 4} textAnchor="end" fontSize="9.5" fill="var(--red)" opacity="0.85">
              {thresholdLabel || ('阈值 ' + fmtV(threshold))}</text>
          </g>
        )}
        {/* 序列 */}
        {m && !m.empty && m.ys.map((row, i) => {
          const pts = seqPts(row)
          if (pts.length < 2) return null
          const d = smoothPath(pts)
          const color = m.colors[i]
          const isCmp = m.cmps[i]
          return (
            <g key={i}>
              {!isCmp && mainCount === 1 && (
                <path d={`${d} L${pts[pts.length - 1][0].toFixed(1)} ${PADT + ih} L${pts[0][0].toFixed(1)} ${PADT + ih} Z`}
                  fill={color} opacity="0.09" />
              )}
              <path d={d} fill="none" stroke={color} strokeWidth={isCmp ? 1.3 : 1.9}
                strokeDasharray={isCmp ? '4 4' : undefined} strokeLinecap="round" opacity={isCmp ? 0.7 : 1} />
            </g>
          )
        })}
        {/* scrub 竖线 + 点 */}
        {scrub && (
          <g>
            <line x1={scrub.x} x2={scrub.x} y1={PADT} y2={PADT + ih} stroke="var(--fg3)" strokeWidth="1" opacity="0.5" />
            {scrub.vals.map((v, i) => {
              const y = yPix(v.value)
              return v.value != null && y != null && Number.isFinite(y) ? (
                <circle key={i} cx={scrub.x} cy={y} r="3.2" fill={v.color} stroke="var(--bg)" strokeWidth="1.4" />
              ) : null
            })}
          </g>
        )}
        {/* 时间轴 */}
        {ticks.map((t, i) => (
          <text key={i} x={PADL + (iw * i) / (ticks.length - 1)} y={H - 6}
            textAnchor={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'} fontSize="9.5" fill="var(--fg3)">
            {fmtT(t)}</text>
        ))}
        {/* 空态 */}
        {m && m.empty && (
          <text x={W / 2} y={H / 2} textAnchor="middle" fontSize="12" fill="var(--fg3)">暂无数据（集群空闲或样本积累中）</text>
        )}
      </svg>
      {/* scrub 浮层 */}
      {scrub && (
        <div className="eu-acc-tip" style={{ left: `calc(${(scrub.x / W) * 100}% )` }}>
          <div className="eu-acc-tip-t mono">{fmtT(scrub.t)}</div>
          {scrub.vals.map((v, i) => (
            <div key={i} className="eu-acc-tip-r">
              <span className="sw" style={{ background: v.color }}></span>
              <span className="lb">{v.label}</span>
              <span className="vv tnum">{v.value == null || !Number.isFinite(v.value) ? '—' : fmtV(v.value) + (unit || '')}</span>
            </div>
          ))}
        </div>
      )}
      {/* 图例 */}
      {m && !m.empty && m.labels.length > 1 && (
        <div className="eu-acc-legend">
          {m.labels.map((lb, i) => (
            <span key={i} className={'eu-acc-li' + (m.cmps[i] ? ' cmp' : '')}>
              <span className="sw" style={{ background: m.colors[i] }}></span>{lb}</span>
          ))}
        </div>
      )}
    </div>
  )
}
