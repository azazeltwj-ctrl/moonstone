import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

/**
 * easyui.site Form 移植（registry: form · Input + FormMessage 两个子件）：
 * 形态与动效参数照源码移植，Tailwind 类改写为 base.css 的 eu-tb* 主题 token 类，lucide 图标换内联 SVG。
 * - TextBox：**非受控 + 外部值同步**（岛红线：业务值仍以 onChange 单向出，Vue 侧回传的 value
 *   只在与最近上报值不一致时才写 DOM）。受控写法在 Vue→React 异步桥上会触发 React 的
 *   controlled-value restore（旧值回写+光标跳末尾），故用 lastEmitted 标记位跳过打字路径的回写。
 *   type=password 内置显隐切换（视觉态）；error 传串触发 danger 描边；mono 走等宽。
 * - FormMessage：错误文案 springSnappy 弹入弹出（源码 motionTransitions.springSnappy 参数），
 *   单行省略 + title 悬浮看全文。
 */
export function TextBox({
  value, type = 'text', placeholder, disabled, error, autoFocus,
  mono = false, onChange, onKeyDown
}) {
  const [showPassword, setShowPassword] = useState(false)   // 视觉态（岛红线允许）
  const ref = useRef(null)
  const lastEmitted = useRef(value ?? '')
  const isPassword = type === 'password'
  const inputType = isPassword && showPassword ? 'text' : type

  /* 仅外部赋值路径写 DOM（openAdd 重置/改名预填）；打字路径 DOM 已是新值，跳过 → 光标不跳 */
  useEffect(() => {
    const incoming = value ?? ''
    if (ref.current && incoming !== lastEmitted.current) {
      ref.current.value = incoming
      lastEmitted.current = incoming
    }
  }, [value])

  return (
    <div className={'eu-tb' + (error ? ' bad' : '') + (isPassword ? ' pwd' : '')}>
      <input
        ref={ref}
        className={'eu-tb-in' + (mono ? ' mono' : '')}
        type={inputType}
        defaultValue={value ?? ''}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        spellCheck={false}
        onChange={(e) => { lastEmitted.current = e.target.value; onChange && onChange(e.target.value) }}
        onKeyDown={onKeyDown}
      />
      {isPassword && (
        <button
          type="button" tabIndex={-1} className="eu-tb-eye"
          aria-label={showPassword ? '隐藏密码' : '显示密码'}
          onClick={() => setShowPassword(!showPassword)}
        >
          {showPassword ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      )}
    </div>
  )
}

export function FormMessage({ error }) {
  return (
    <AnimatePresence>
      {error ? (
        <motion.div
          className="eu-tbmsg-wrap"
          initial={{ opacity: 0, y: -4, height: 0 }}
          animate={{ opacity: 1, y: 0, height: 'auto' }}
          exit={{ opacity: 0, y: -4, height: 0 }}
          transition={{ type: 'spring', stiffness: 380, damping: 30, mass: 0.5 }}
        >
          <p role="alert" className="eu-tbmsg" title={error || undefined}><AlertIcon /><span>{error}</span></p>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.062 12.348a1 1 0 0 1 0-.699 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .699 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

function EyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
      <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
      <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.15 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
      <path d="m2 2 20 20" />
    </svg>
  )
}

function AlertIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v4" />
      <path d="M12 16h.01" />
    </svg>
  )
}
