import { useEffect, useRef, useState } from 'react'

/**
 * easyui Earnings：总览资源卡形态。
 * 大数 count-up（rAF 插值可打断）+ 多行来源拆分条（段 hover 高亮 + 占比）。
 * 岛红线：数据 props 进 / 事件出，无业务状态。
 *
 * 用法：
 *   <Earnings big={docsTotal} bigLabel="集群文档总数" rows={[
 *     { id: 'cpu', label: 'CPU', value: 45, unit: '%', segs: [{ id, label, value, color }] }, ...
 *   ]} />
 */
export function Earnings({ big = 0, bigLabel = '', bigFmt, rows = [] }) {
  const fmtBig = bigFmt || ((v) => Number(v).toLocaleString('en-US'))

  /* 大数 count-up：从当前显示值向目标值插值（数据刷新可打断重定向） */
  const [shown, setShown] = useState(big)
  const shownRef = useRef(big)
  const rafRef = useRef(0)
  useEffect(() => {
    const from = shownRef.current
    if (from === big) return
    const t0 = performance.now()
    const DUR = 480
    cancelAnimationFrame(rafRef.current)
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / DUR)
      // out-cubic 轻弹性（与 --spring-std 同族；大数不做过冲避免回滚观感）
      const e = p >= 1 ? 1 : 1 - Math.pow(1 - p, 3)
      const v = from + (big - from) * e
      setShown(v)
      shownRef.current = v
      if (p < 1) rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [big])

  /* hover 段：该行高亮 + 段放大提示（title 语义由 legend 数字承担） */
  const [hover, setHover] = useState(null)   // { row, seg }

  return (
    <div className="eu-earn">
      <div className="eu-earn-head">
        <span className="eu-earn-label">{bigLabel}</span>
        <span className="eu-earn-big tnum">{fmtBig(Math.round(shown))}</span>
      </div>
      {rows.map((row) => {
        const sum = row.segs.reduce((a, s) => a + (s.value || 0), 0)
        return (
          <div key={row.id} className="eu-earn-row">
            <div className="eu-earn-rowhead">
              <span className="eu-earn-rl">{row.label}</span>
              <span className="eu-earn-rv tnum">{row.fmt ? row.fmt(row.value) : row.value}{row.unit || ''}</span>
            </div>
            <div className="eu-earn-bar" role="img" aria-label={row.label + ' 按节点拆分'}>
              {sum > 0 && row.segs.map((s) => (
                <div
                  key={s.id}
                  className={'eu-earn-seg' + (hover && (hover.row !== row.id || hover.seg !== s.id) ? ' dim' : '')}
                  style={{ width: Math.max(1.5, ((s.value || 0) / sum) * 100) + '%', background: s.color || 'var(--accent)' }}
                  title={`${s.label} · ${row.fmt ? row.fmt(s.value) : s.value}${row.unit || ''}`}
                  onMouseEnter={() => setHover({ row: row.id, seg: s.id })}
                  onMouseLeave={() => setHover(null)}
                />
              ))}
              {sum <= 0 && <div className="eu-earn-empty" style={{ width: '100%' }} />}
            </div>
          </div>
        )
      })}
    </div>
  )
}
