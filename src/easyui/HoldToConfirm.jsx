import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from 'framer-motion'

/**
 * HoldToConfirm — 按住蓄能确认条（连接按钮交互原型 v1 方案 A 实机拍板落地，2026-11-18）。
 * 交互：按住 holdMs 自动发射（零位移）；中途松手 / 指针取消即回弹；键盘按住
 * Space/Enter 同效（keydown 自动重复守卫）。蓄能期：进度填充 + 星尘向中心汇聚
 * （transform 合成器动画）+ 辉光随进度增强。RM：保留进度填充（功能性反馈），
 * 跳过粒子与辉光装饰。确认后宿主未离场（如 URL 校验失败留在表单）由
 * autoResetDelay 自动回弹。非 easyui.site 组件——本仓自研（原型→实机拍板）。
 */

const N_DOTS = 14

export function HoldToConfirm({ label = '按住连接', holdMs = 650, disabled = false, onConfirm, autoResetDelay = 800 }) {
  const trackRef = useRef(null)
  const fillRef = useRef(null)
  const lblRef = useRef(null)
  const dotsRef = useRef(null)
  const dots = useRef([])
  const charging = useRef(false)
  const prog = useRef(0)
  const lastT = useRef(0)
  const rafId = useRef(0)
  const alive = useRef(true)
  const [state, setState] = useState('idle')   /* idle | firing | done */
  const stateRef = useRef('idle')             /* 定时器/守卫读 ref——闭包 state 是陈旧值 */
  const go = (s) => { stateRef.current = s; setState(s) }
  const RM = useReducedMotion()

  useEffect(() => () => { alive.current = false; cancelAnimationFrame(rafId.current) }, [])

  const clearGlow = () => { if (trackRef.current) trackRef.current.style.boxShadow = '' }

  const setProgress = (p) => {
    prog.current = p
    if (fillRef.current) fillRef.current.style.transform = 'scaleX(' + p + ')'
    if (lblRef.current) lblRef.current.style.opacity = String(Math.max(0, 1 - p / .55))
    if (!RM) {
      if (trackRef.current) trackRef.current.style.boxShadow = '0 0 ' + Math.round(p * 26) + 'px var(--accent-soft)'
      const e = p * p
      for (const d of dots.current) {
        d.el.style.transform = 'translate(' + (d.dx0 * (1 - e)) + 'px,' + (d.dy0 * (1 - e)) + 'px)'
        d.el.style.opacity = String(.15 + .8 * p)
      }
    }
  }

  const buildDots = () => {
    if (RM || !dotsRef.current || !trackRef.current) return
    const w = trackRef.current.clientWidth, h = trackRef.current.clientHeight
    for (let i = 0; i < N_DOTS; i++) {
      const el = document.createElement('i')
      const a = (i / N_DOTS) * 6.2832 + Math.random() * .5
      const k = .82 + Math.random() * .18
      const dx0 = Math.cos(a) * (w / 2 - 8) * k
      const dy0 = Math.sin(a) * (h / 2 - 8) * k
      el.style.transform = 'translate(' + dx0 + 'px,' + dy0 + 'px)'
      dotsRef.current.appendChild(el)
      dots.current.push({ el, dx0, dy0 })
    }
  }
  const clearDots = () => {
    dots.current.forEach((d) => d.el.remove())
    dots.current = []
  }

  const tick = (t) => {
    if (!charging.current) return
    const dt = lastT.current ? Math.min(50, t - lastT.current) : 16
    lastT.current = t
    const p = Math.min(1, prog.current + dt / holdMs)
    setProgress(p)
    if (p >= 1) { endCharge(true); fire(); return }
    rafId.current = requestAnimationFrame(tick)
  }

  const endCharge = (fired) => {
    charging.current = false
    lastT.current = 0
    cancelAnimationFrame(rafId.current)
    clearDots()
    trackRef.current && trackRef.current.classList.remove('charging')
    if (!fired) {
      if (fillRef.current) {
        fillRef.current.style.transition = 'transform 320ms cubic-bezier(.3,1,.4,1)'
        fillRef.current.style.transform = 'scaleX(0)'
        setTimeout(() => { if (alive.current && fillRef.current) fillRef.current.style.transition = '' }, 340)
      }
      clearGlow()
      if (lblRef.current) lblRef.current.style.opacity = ''
    }
  }

  const fire = () => {
    if (disabled || stateRef.current !== 'idle') return
    go('firing')
    if (autoResetDelay > 0) {
      setTimeout(() => {
        /* 宿主未离场（如 URL 校验失败留在表单）则自动回弹；期间重新蓄能视为新周期 */
        if (!alive.current || stateRef.current !== 'firing' || charging.current) return
        go('idle')
        setProgress(0)
        if (lblRef.current) lblRef.current.style.opacity = ''
        clearGlow()
      }, autoResetDelay)
    }
    if (onConfirm) onConfirm()
  }

  const startCharge = (e) => {
    if (disabled || charging.current || stateRef.current !== 'idle') return
    charging.current = true
    prog.current = 0
    if (e && e.pointerId !== undefined) { try { trackRef.current.setPointerCapture(e.pointerId) } catch (_) {} }
    trackRef.current && trackRef.current.classList.add('charging')
    buildDots()
    lastT.current = 0
    rafId.current = requestAnimationFrame(tick)
  }
  const cancelCharge = () => { if (charging.current) endCharge(false) }

  return (
    <div ref={trackRef}
      className={'eu-htc' + (state !== 'idle' ? ' ' + state : '') + (charging.current ? ' charging' : '') + (disabled ? ' disabled' : '')}
      role="button" tabIndex={disabled ? -1 : 0} aria-label={label}
      onPointerDown={startCharge}
      onPointerUp={cancelCharge}
      onPointerCancel={cancelCharge}
      onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !charging.current) { e.preventDefault(); startCharge() } }}
      onKeyUp={(e) => { if (e.key === 'Enter' || e.key === ' ') cancelCharge() }}>
      <div className="eu-htc-fill" ref={fillRef} aria-hidden="true" />
      <span className={'eu-htc-lbl' + (state !== 'idle' ? ' bare' : '')} ref={lblRef}>
        {state === 'firing'
          ? <span className="eu-htc-orb" aria-hidden="true"><i></i><i></i><i></i></span>
          : state === 'done'
            ? <><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5" /></svg><span>已连接</span></>
            : label}
      </span>
      <div className="eu-htc-dots" ref={dotsRef} aria-hidden="true"></div>
      <div className="eu-htc-sheen" aria-hidden="true"></div>
    </div>
  )
}
