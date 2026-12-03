import { useEffect, useRef, useState } from 'react'
import { spring } from 'framer-motion'

/**
 * easyui Animated Number Morph：
 * 每位数字独立弹簧滚列，支持逗号分隔 + 单位后缀。
 * 用法：<NumberMorph value={3241} unit=" ops/s" />
 */
export function NumberMorph({ value = 0, unit = '', fontSize = 26, height = 34 }) {
  const prevRef = useRef(value)
  const [, force] = useState(0)

  useEffect(() => {
    if (prevRef.current !== value) {
      prevRef.current = value
      force(function(n){ return n + 1 })
    }
  }, [value])

  var formatted = Number(value).toLocaleString('en-US')
  var chars = formatted.split('')
  var H = height

  return (
    <span className="eu-numroll" style={{ height: H + 'px', fontSize: fontSize + 'px', lineHeight: H + 'px' }}>
      {chars.map(function(ch, i){
        if (ch < '0' || ch > '9') {
          return <span key={i} className="eu-num-dot" style={{ height: H + 'px', lineHeight: H + 'px' }}>{ch}</span>
        }
        var digit = +ch
        return (
          <span key={i} className="eu-num-col" style={{ width: '1ch' }}>
            <span className="eu-num-strip" style={{
              transform: 'translateY(' + (-H * digit) + 'px)',
              transition: 'transform 620ms cubic-bezier(0.22,1,0.36,1)'
            }}>
              {[0,1,2,3,4,5,6,7,8,9].map(function(n){
                return <span key={n} style={{ display: 'block', height: H + 'px', lineHeight: H + 'px' }}>{n}</span>
              })}
            </span>
          </span>
        )
      })}
      {unit && <span className="eu-num-dot" style={{ height: 'auto', lineHeight: 'auto', alignSelf: 'flex-end', paddingBottom: Math.round(H*0.12) + 'px', fontSize: Math.round(fontSize*0.55) + 'px' }}>{unit}</span>}
    </span>
  )
}
