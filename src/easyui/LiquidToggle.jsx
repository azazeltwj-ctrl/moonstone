import React, { useId, useCallback, useEffect } from 'react'
import {
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  useReducedMotion,
} from 'framer-motion'

/**
 * LiquidToggle — 液态 blob 滑动开关（easyui.site/components/liquid-toggle 官方移植，
 * 2026-11-18 索引页「系统索引」开关采用）。blob 以 12 点二次贝塞尔平滑轮廓在
 * off/on 间行进，速度驱动 stretch 沿行进轴拉伸（垂直微压缩），停下后弹簧回圆——
 * 有机形变而非平移。键盘可达（Space/Enter 切换，方向键置位），role=switch。
 * 岛红线：数据 props 进/事件出，无业务状态；blob 颜色走 CSS 变量（--fg）随三主题自适应。
 */

// blob 轮廓控制点数，越高越平滑
const BLOB_POINTS = 12

// 生成闭合 blob 路径。t∈0..1：0=驻左侧(off)，1=驻右侧(on)；stretch=行进中的
// 拉伸量（速度驱动，停后回 0）。X 轴拉伸 0.35、垂直压缩 0.12，静止时为正圆。
// 全程二次贝塞尔（中点平滑法），任何 t/stretch 下轮廓 C1 连续无折角。
function buildBlobPath(width, height, t, stretch) {
  const padding = 4
  const leftX = padding + (height - padding * 2) / 2
  const rightX = width - padding - (height - padding * 2) / 2
  const cy = height / 2
  const baseRadius = (height - padding * 2) / 2

  const stretchX = 1 + stretch * 0.35
  const stretchY = 1 - stretch * 0.12
  const radiusX = baseRadius * stretchX
  const radiusY = baseRadius * stretchY

  const cx = leftX + (rightX - leftX) * t

  // N 个椭圆周长锚点 + 仅运动时激活的微颤（stretch>0 才有，静止=纯正圆）
  const points = []
  for (let i = 0; i < BLOB_POINTS; i++) {
    const angle = (Math.PI * 2 * i) / BLOB_POINTS - Math.PI / 2
    const wobble = 1 + stretch * 0.18 * Math.sin(angle * 3 + t * Math.PI * 2)
    const x = cx + Math.cos(angle) * radiusX * wobble
    const y = cy + Math.sin(angle) * radiusY * wobble
    points.push([x, y])
  }

  // 中点平滑：每段终点=相邻锚点中点，控制点=锚点本身（标准 C1 连续技巧）
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const start = mid(points[points.length - 1], points[0])
  let d = `M ${start[0].toFixed(2)} ${start[1].toFixed(2)}`
  for (let i = 0; i < BLOB_POINTS; i++) {
    const ctrl = points[i]
    const next = points[(i + 1) % BLOB_POINTS]
    const end = mid(ctrl, next)
    d += ` Q ${ctrl[0].toFixed(2)} ${ctrl[1].toFixed(2)} ${end[0].toFixed(2)} ${end[1].toFixed(2)}`
  }
  d += ' Z'
  return d
}

export const LiquidToggle = ({
  value: controlledValue,
  defaultValue = false,
  onChange,
  disabled = false,
  offLabel = 'Off',
  onLabel = 'On',
  accentColor,
  className,
  showLabels = true,
  width = 56,
  height = 32,
}) => {
  const reducedMotion = useReducedMotion()
  const uniqueId = useId()
  const labelId = `liquid-toggle-label-${uniqueId}`

  // blob 颜色：默认 --fg（亮主题近黑/暗主题近白，天然压住轨道面），accentColor 显式覆盖
  const blobColor = accentColor ?? 'var(--fg)'

  const [internalValue, setInternalValue] = React.useState(defaultValue)
  const isControlled = controlledValue !== undefined
  const isOn = isControlled ? Boolean(controlledValue) : internalValue

  const setValue = useCallback(
    (next) => {
      if (!isControlled) setInternalValue(next)
      if (onChange) onChange(next)
    },
    [isControlled, onChange]
  )

  // MotionValue 驱动 blob 位置：每帧采样重建 SVG path，不经 React 重渲染
  const progress = useMotionValue(isOn ? 1 : 0)
  // Apple 式手感：~350ms 行程 + 轻微过冲（液感）
  const progressSpring = useSpring(progress, {
    stiffness: 280,
    damping: 24,
    mass: 0.55,
  })

  // stretch：值变化瞬间的瞬态量，随速度尖峰、停止后衰减归零（软弹性落位）
  const stretch = useMotionValue(0)
  const stretchSpring = useSpring(stretch, {
    stiffness: 240,
    damping: 18,
    mass: 0.4,
  })

  // 状态同步进 progress
  useEffect(() => {
    progress.set(isOn ? 1 : 0)
  }, [isOn, progress])

  // 速度 → stretch：观察 progress 弹簧速度，Δ 越大拉伸越强
  useEffect(() => {
    if (reducedMotion) return
    let prev = progressSpring.get()
    const unsubscribe = progressSpring.on('change', (latest) => {
      const velocity = Math.abs(latest - prev)
      const desired = Math.min(1, velocity * 6)
      stretch.set(desired)
      prev = latest
    })
    return () => unsubscribe()
  }, [progressSpring, stretch, reducedMotion])

  // 停止后 stretch 指数衰减归零
  useEffect(() => {
    if (reducedMotion) return
    const timer = window.setInterval(() => {
      const current = stretch.get()
      if (current > 0.01) {
        stretch.set(current * 0.85)
      } else {
        stretch.set(0)
      }
    }, 32)
    return () => window.clearInterval(timer)
  }, [stretch, reducedMotion])

  // progress + stretch → 单一 path MotionValue，交 framer-motion 直接驱动 SVG d
  const path = useTransform(
    [progressSpring, stretchSpring],
    ([t, s]) => buildBlobPath(width, height, t, s)
  )

  const handleClick = useCallback(() => {
    if (disabled) return
    setValue(!isOn)
  }, [disabled, isOn, setValue])

  const handleKeyDown = useCallback(
    (e) => {
      if (disabled) return
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        setValue(!isOn)
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault()
        if (!isOn) setValue(true)
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (isOn) setValue(false)
      }
    },
    [disabled, isOn, setValue]
  )

  const stateLabel = isOn ? onLabel : offLabel

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isOn}
      aria-labelledby={labelId}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      className={'eu-lt' + (disabled ? ' disabled' : '') + (className ? ' ' + className : '')}
      style={{ width, height }}
    >
      <span id={labelId} className="sr-only">{stateLabel}</span>

      {/* 轨内 OFF/ON 文字：淡入淡出与 blob 位置相反 */}
      {showLabels && (
        <div className="eu-lt-labels">
          <motion.span
            animate={{ opacity: isOn ? 0 : 0.6 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="eu-lt-lab-off"
          >
            OFF
          </motion.span>
          <motion.span
            animate={{ opacity: isOn ? 0.7 : 0 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="eu-lt-lab-on"
          >
            ON
          </motion.span>
        </div>
      )}

      {/* blob：单一形变 path（径向渐变提体积感） */}
      <svg
        className="eu-lt-svg"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
      >
        <defs>
          <radialGradient id={`liquid-blob-grad-${uniqueId}`} cx="0.35" cy="0.35" r="0.85">
            <stop offset="0%" className="eu-lt-stop" style={accentColor ? { stopColor: accentColor } : undefined} stopOpacity="1" />
            <stop offset="100%" className="eu-lt-stop" style={accentColor ? { stopColor: accentColor } : undefined} stopOpacity="0.75" />
          </radialGradient>
        </defs>
        <motion.path d={path} fill={`url(#liquid-blob-grad-${uniqueId})`} />
      </svg>
    </button>
  )
}

export default LiquidToggle
