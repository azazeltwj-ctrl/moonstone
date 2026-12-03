import { useEffect, useRef } from 'react'
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion'
import { EASE_OUT } from './chart-primitives.jsx'

/**
 * RingToggle — 环形启停开关（2026-11-18 用户拍板：告警规则启用开关重做，
 * 动效语言=节点页堆内存 DonutChart 的 Arc 弹簧扫弧）。启用：accent 弧线弹簧
 * 扫满一圈（bounce 过冲=live 感）+ 辉光 + 中心 ✓；停用：弧线平滑退回起点、
 * 中心暂停符。role=switch，键盘可达。纯 SVG stroke 动画，无 filter 逐帧重绘。
 * 岛红线：数据 props 进/事件出，无业务状态。
 */

const TAU = Math.PI * 2
const pt = (c, r, a) => ({ x: c + r * Math.sin(a), y: c - r * Math.cos(a) })
function ringPath(c, r, a0, a1) {
  // 满环特例：SVG 单段 A 弧在端点重合（a1≈a0+TAU，toFixed 后两点相同）时被浏览器整段丢弃
  // （getTotalLength=0、弧不可见——启用环只剩浅 track+勾，2026-11-18 实机 CDP 实锤 arcLen 0.0）
  // ——改用两段 180° 半圆拼整圆（端点不重合，SVG 画整圆的标准做法）
  if (a1 - a0 >= TAU * 0.999) {
    return `M${c.toFixed(2)} ${(c - r).toFixed(2)}A${r} ${r} 0 1 1 ${c.toFixed(2)} ${(c + r).toFixed(2)}A${r} ${r} 0 1 1 ${c.toFixed(2)} ${(c - r).toFixed(2)}`
  }
  const p0 = pt(c, r, a0)
  const p1 = pt(c, r, a1)
  return `M${p0.x.toFixed(2)} ${p0.y.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`
}

export function RingToggle({ enabled = false, disabled = false, onChange, size = 28, thickness = 3.6, label = '启停', animateIn = true }) {
  const reduce = useReducedMotion()
  const r = size / 2 - thickness / 2 - 1
  const c = size / 2
  const a = useMotionValue(0.0004)
  const d = useTransform(a, (v) => ringPath(c, r, 0.0004, Math.max(v, 0.0008)))
  const first = useRef(true)

  useEffect(() => {
    const target = enabled ? TAU * 0.9999 : 0.0004
    let ctrl
    if (first.current && animateIn === false) {
      // 入场直落终态：表格行等批量挂载场景不播扫弧（多环同时从 0 扫满=视觉混乱，2026-11-18 实机反馈）
      a.set(target)
    } else if (first.current && !reduce) ctrl = animate(a, target, { duration: 0.85, ease: EASE_OUT, delay: 0.1 })   /* 入场扫弧（堆内存卡同语言） */
    else if (enabled) ctrl = animate(a, target, { type: 'spring', duration: 0.7, bounce: 0.15 })              /* 启用：弹簧过冲 */
    else ctrl = animate(a, target, { type: 'spring', duration: 0.5, bounce: 0 })                              /* 停用：平滑退回 */
    first.current = false
    return () => ctrl && ctrl.stop()
  }, [enabled])

  return (
    <button type="button" role="switch" aria-checked={enabled} aria-label={label}
      className={'eu-rt' + (enabled ? ' on' : '') + (disabled ? ' disabled' : '')}
      style={{ width: size + 'px', height: size + 'px' }}
      disabled={disabled}
      onClick={() => { if (!disabled && onChange) onChange(!enabled) }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={c} cy={c} r={r} fill="none" strokeWidth={thickness} className="eu-rt-track" />
        <motion.path d={d} fill="none" stroke="var(--accent)" strokeWidth={thickness} strokeLinecap="round" />
      </svg>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={enabled ? 'on' : 'off'} className="eu-rt-ic"
          initial={{ opacity: 0, scale: reduce ? 1 : 0.5 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: reduce ? 1 : 0.5 }}
          transition={{ duration: 0.16, ease: EASE_OUT }}>
          {enabled ? (
            <svg width={size * 0.42} height={size * 0.42} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5" /></svg>
          ) : (
            <svg width={size * 0.36} height={size * 0.36} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1.2" /><rect x="14" y="4" width="4" height="16" rx="1.2" /></svg>
          )}
        </motion.span>
      </AnimatePresence>
    </button>
  )
}
