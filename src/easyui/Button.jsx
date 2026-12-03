import { motion } from 'framer-motion'

/** easyui Button：8 变体 + spring tap + loading */
export function Button({
  variant = 'default',   // default | primary | ghost | danger
  size = 'md',           // xs | sm | md | lg
  loading = false,
  disabled = false,
  children,
  ...rest
}) {
  const base = 'eb-btn'
  const cls = [base, `eb-${variant}`, `eb-${size}`, loading ? 'eb-loading' : ''].filter(Boolean).join(' ')
  return (
    <motion.button
      className={cls}
      disabled={disabled || loading}
      whileTap={disabled || loading ? undefined : { scale: 0.955 }}
      transition={{ type: 'spring', stiffness: 500, damping: 28 }}
      {...rest}
    >
      {loading && <SpinIcon />}
      {children}
    </motion.button>
  )
}

function SpinIcon() {
  return (
    <svg className="eb-spin" width="12" height="12" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  )
}
