import { useLayoutEffect, useRef, useState } from 'react'

/**
 * easyui Tabs：底部滑条指示器在页签间弹簧滑动
 * （easyui Animated Tabs 的 Vue3 岛移植——layoutId 模式）
 */
export function Tabs({ items = [], active = 0, onChange }) {
  const refs = useRef({})
  const [ind, setInd] = useState({ left: 0, width: 0 })

  useLayoutEffect(() => {
    const el = refs.current[active]
    if (el) setInd({ left: el.offsetLeft, width: el.offsetWidth })
  }, [active, items.length])

  return (
    <div className="eu-tabs">
      <span className="eu-tabs-ind" style={{ left: ind.left + 'px', width: ind.width + 'px' }} />
      {items.map((item, i) => (
        <button
          key={i}
          ref={(el) => { refs.current[i] = el }}
          type="button"
          className={'eu-tab' + (i === active ? ' on' : '')}
          onClick={() => onChange && onChange(i, item)}
        >
          {item.label ?? item}
        </button>
      ))}
    </div>
  )
}
