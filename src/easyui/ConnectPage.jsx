import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { HoldToConfirm } from './HoldToConfirm.jsx'
import { Combobox } from './Combobox.jsx'
import './connect.css'

/**
 * 连接页 React 岛（D8 ·  + unslop 定稿 + rev7）：
 * 左=品牌锁定（宝石动效+Obsidian）；右=最近连接卡 ⇄ 表单 ⇄ 终端握手日志；成功绿进入转场，失败红行回弹。
 * 全页背景动效=ConnectHero 岛（词形嬗变/星尘/环境辉光/涟漪，本文件外）；
 * 本文件的 Starfield 只保留连接状态反馈（pulling 螺旋/settled 脉冲环；idle 不画连线降噪）。
 * 表单主按钮=HoldToConfirm 按住蓄能（连接按钮交互原型 v1 方案 A 实机拍板 2026-11-18；
 * 滑动连接 DragToConfirm 被否——滑动距离太长，已删除）。键盘 Space/Enter 按住同效。
 * 进入过场 v2：点阵行进环+彗星弧+品牌 O——纯 transform/opacity 合成器动画（旧版 CP gem
 * 方块+双环布局损坏被否，见 connect.css 过场段）；星尘背景继续活着（页面风格延续）。
 * 假 LIVE 集群动态流已退役（审计 P2：演示数据与真实集群矛盾）。
 * 动效全部 framer-motion spring（easyui 弹簧物理：tap 0.97/standard 340ms/heavy 520ms）。
 * 岛红线：数据 props 进/事件出，岛内只持表单草稿（UI 态），业务 IPC 全在 Vue 壳。
 */

/* ── 弹簧参数（easyui 三档） ── */
const SPRING_STD = { type: 'spring', stiffness: 300, damping: 30 }
const SPRING_TAP = { type: 'spring', stiffness: 500, damping: 28 }

/* ── 星图背景（canvas：idle 漂移互连 / pulling 螺旋吸入 / settled 点亮回位） ── */
function Starfield({ mode, anchorRef }) {
  const cv = useRef(null)
  const modeRef = useRef(mode)
  modeRef.current = mode
  const RM = useReducedMotion()
  useEffect(() => {
    const c = cv.current
    if (!c) return
    const ctx = c.getContext('2d')
    let stars = [], raf = 0, alive = true, boost = 1
    const resize = () => {
      c.width = innerWidth; c.height = innerHeight
      if (!stars.length) {
        const N = Math.min(64, Math.round(innerWidth * innerHeight / 26000))
        stars = Array.from({ length: N }, () => ({
          bx: Math.random() * innerWidth, by: Math.random() * innerHeight,
          x: 0, y: 0, amp: 6 + Math.random() * 16, ph: Math.random() * Math.PI * 2,
          tw: Math.random() * Math.PI * 2, sz: 0.7 + Math.random() * 1.4, orb: Math.random() * Math.PI * 2
        }))
        stars.forEach((s) => { s.x = s.bx; s.y = s.by })
      }
    }
    const cssRGB = (h) => { const m = /^#(..)(..)(..)/.exec(h); return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [240, 166, 72] }
    const accentRGB = () => cssRGB(getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#f0a648')
    const center = () => {
      const el = anchorRef && anchorRef.current
      if (!el) return { cx: innerWidth * 0.16, cy: innerHeight * 0.26 }
      const g = el.getBoundingClientRect()
      return { cx: g.left + g.width / 2, cy: g.top + g.height / 2 }
    }
    const frame = (now) => {
      if (!alive) return
      ctx.clearRect(0, 0, c.width, c.height)
      const st = modeRef.current
      const { cx, cy } = center()
      const pulling = st === 'pulling'
      if (st === 'settled') boost = Math.min(1.9, boost + 0.05); else boost += (1 - boost) * 0.04
      for (const s of stars) {
        if (pulling) {
          const dx = cx - s.x, dy = cy - s.y, d = Math.hypot(dx, dy) || 1
          s.orb += 0.02
          s.x += (dx / d) * 2.4 + (-dy / d) * 1.5
          s.y += (dy / d) * 2.4 + (dx / d) * 1.5
          if (d < 46) { s.x = cx + Math.cos(s.orb) * 40; s.y = cy + Math.sin(s.orb) * 40 }
        } else if (st === 'settled') {
          s.x += (s.bx - s.x) * 0.035; s.y += (s.by - s.y) * 0.035
        } else {
          s.x = s.bx + Math.sin(now * 0.0006 + s.ph) * s.amp
          s.y = s.by + Math.cos(now * 0.0005 + s.ph) * s.amp * 0.7
        }
      }
      for (let i = 0; i < stars.length; i++) for (let j = i + 1; j < stars.length; j++) {
        const a = stars[i], b = stars[j], d = Math.hypot(a.x - b.x, a.y - b.y)
        if (d < 120 && st !== 'idle') {   /* idle 不画连线：全页已有 ConnectHero 星尘层，避免双层噪点 */
          ctx.strokeStyle = `rgba(140,150,175,${(1 - d / 120) * 0.16 * boost})`
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
        }
      }
      const [r, g, b] = accentRGB()
      for (const s of stars) {
        const twk = 0.5 + Math.sin(now * 0.002 + s.tw) * 0.3
        ctx.fillStyle = `rgba(${r},${g},${b},${(pulling ? .85 : .5) * twk * boost})`
        ctx.beginPath(); ctx.arc(s.x, s.y, s.sz, 0, Math.PI * 2); ctx.fill()
      }
      if (st === 'settled') {
        const p = (now % 2200) / 2200
        ctx.strokeStyle = `rgba(${r},${g},${b},${(1 - p) * 0.35})`
        ctx.lineWidth = 1.5
        ctx.beginPath(); ctx.arc(cx, cy, 30 + p * 340, 0, Math.PI * 2); ctx.stroke()
        ctx.lineWidth = 1
      }
      if (!RM) raf = requestAnimationFrame(frame)
    }
    resize()
    addEventListener('resize', resize)
    if (RM) frame(0); else raf = requestAnimationFrame(frame)
    return () => { alive = false; cancelAnimationFrame(raf); removeEventListener('resize', resize) }
  }, [RM])
  return <canvas ref={cv} className="cp-starfield" aria-hidden="true" />
}

/* ── 自绘窗口控制钮（最小化/最大化还原/关闭——与 Vue 版 WinControls 同 IPC） ── */
function WinControls() {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    window.obsidian && window.obsidian.onWinMaximize && window.obsidian.onWinMaximize((v) => setMaximized(!!v))
  }, [])
  return (
    <div className="win-controls">
      <button type="button" aria-label="最小化" onClick={() => window.obsidian && window.obsidian.winMinimize()}>
        <svg viewBox="0 0 12 12"><path d="M1 6h10" stroke="currentColor" strokeWidth="1.2" fill="none" /></svg>
      </button>
      <button type="button" aria-label={maximized ? '还原' : '最大化'} onClick={() => window.obsidian && window.obsidian.winToggleMaximize()}>
        {!maximized
          ? <svg viewBox="0 0 12 12"><rect x="1.5" y="1.5" width="9" height="9" rx="1" stroke="currentColor" strokeWidth="1.2" fill="none" /></svg>
          : <svg viewBox="0 0 12 12"><rect x="1.5" y="3.5" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.2" fill="none" /><path d="M3.5 3.5v-1a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1" stroke="currentColor" strokeWidth="1.2" fill="none" /></svg>}
      </button>
      <button type="button" className="close" aria-label="关闭" onClick={() => window.obsidian && window.obsidian.winClose()}>
        <svg viewBox="0 0 12 12"><path d="M1.5 1.5l9 9m0-9-9 9" stroke="currentColor" strokeWidth="1.2" fill="none" /></svg>
      </button>
    </div>
  )
}

/* ── 品牌图形（石中月 H2 主标 · 主题自适应：颜色走 --ms-* 变量，明暗主题自动切换） ── */
function BrandStone({ size = 54 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 96 96" aria-hidden="true">
      <defs>
        <radialGradient id="cp-stone" cx="36%" cy="28%" r="92%">
          <stop offset="0" style={{ stopColor: 'var(--ms-disc-a)' }} />
          <stop offset="0.48" style={{ stopColor: 'var(--ms-disc-b)' }} />
          <stop offset="1" style={{ stopColor: 'var(--ms-disc-c)' }} />
        </radialGradient>
      </defs>
      <circle cx="48" cy="48" r="34" fill="url(#cp-stone)" />
      <circle cx="48" cy="48" r="33.5" fill="none" stroke="var(--ms-edge)" strokeWidth="0.9" />
      <path d="M81.9 50.6 A34 34 0 1 0 50.6 81.9 A29 29 0 1 1 81.9 50.6 Z" fill="var(--ms-moon)" />
    </svg>
  )
}

/* ── 品牌宝石（保留点击反馈；视觉换 BrandStone） ── */
function Gem() {
  const [tap, setTap] = useState(false)
  const ref = useRef(null)
  const onTap = () => {
    if (tap) return
    setTap(true)
    const hero = ref.current
    if (hero) {
      for (let i = 0; i < 8; i++) {
        const s = document.createElement('span')
        s.className = 'cp-tapspark'
        const ang = (i / 8) * Math.PI * 2, d = 44
        s.style.setProperty('--dx', Math.cos(ang) * d + 'px')
        s.style.setProperty('--dy', Math.sin(ang) * d + 'px')
        s.style.animationDelay = Math.random() * 60 + 'ms'
        hero.appendChild(s)
      }
    }
    setTimeout(() => {
      setTap(false)
      if (hero) hero.querySelectorAll('.cp-tapspark').forEach((x) => x.remove())
    }, 700)
  }
  return (
    <div ref={ref} className={'cp-gem-hero' + (tap ? ' tap' : '')} onClick={onTap} role="button" aria-label="Moonstone">
      <span className="cp-glowring"></span>
      <BrandStone size={54} />
      <span className="cp-tapring"></span>
      <i className="cp-spark sp1">✦</i><i className="cp-spark sp2">✦</i>
    </div>
  )
}

/* ── Alert 提示条 ── */
function Alert({ tone, title, msg }) {
  const paths = {
    ok: 'M20 6L9 17l-5-5',
    err: 'M12 8v4M12 16h.01M12 2a10 10 0 100 20 10 10 0 000-20z',
    warn: 'M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0zM12 9v4M12 17h.01'
  }
  return (
    <div className={'cp-alert ' + tone}>
      <svg className="cp-aic" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={paths[tone]} /></svg>
      <span>{title && <span className="cp-at">{title}</span>}<span className="cp-am">{msg}</span></span>
    </div>
  )
}

/* ── 全页点击星尘 ── */
function useDust() {
  const RM = useReducedMotion()
  useEffect(() => {
    if (RM) return
    const fn = (e) => {
      if (e.target.closest && e.target.closest('button, input, select, a, details, .cp-review')) return
      for (let i = 0; i < 7; i++) {
        const d = document.createElement('span')
        d.className = 'cp-dust'
        const ang = Math.random() * Math.PI * 2, r = 14 + Math.random() * 30
        d.style.left = e.clientX + 'px'; d.style.top = e.clientY + 'px'
        d.style.setProperty('--dx', Math.cos(ang) * r + 'px')
        d.style.setProperty('--dy', Math.sin(ang) * r + 'px')
        document.body.appendChild(d)
        setTimeout(() => d.remove(), 700)
      }
    }
    addEventListener('click', fn, true)
    return () => removeEventListener('click', fn, true)
  }, [RM])
}

/* ── 进入过场 v2（2026-11-18 重构）：点阵行进环 + 彗星弧 + 品牌 O。
      旧版（旋转方块 gem + 双 ring）布局损坏：veil 被写成 flex-start+非法 padding，
      环无锚点全部堆到页面顶端切半，且 framer scale/rotate 逐帧重绘发卡顿。
      v2 全部 transform/opacity 合成器动画：环=stroke-dasharray 点阵行进（CSS spin），
      彗星=短弧长 dasharray 快速自旋，中心品牌 O 呼吸（framer scale keyframes）。 ── */
function EnterVeil({ url, RM }) {
  return (
    <motion.div className="cp-veil" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.38 }}>
      <motion.div className="cp-enter" initial={{ scale: 0.94, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}>
        <div className="cp-eringwrap">
          <svg className="cp-ering-dots" viewBox="0 0 120 120" aria-hidden="true">
            <circle cx="60" cy="60" r="52" fill="none" stroke="var(--accent)" strokeOpacity=".38" strokeWidth="3"
              strokeLinecap="round" strokeDasharray="0.1 10.79" />
          </svg>
          <svg className="cp-ering-comet" viewBox="0 0 120 120" aria-hidden="true">
            <circle cx="60" cy="60" r="52" fill="none" stroke="var(--accent)" strokeWidth="3"
              strokeLinecap="round" strokeDasharray="46 280.73" />
          </svg>
          <motion.div className="cp-egem" animate={RM ? {} : { scale: [1, 1.08, 1] }}
            transition={{ repeat: Infinity, duration: 2.2, ease: 'easeInOut' }}>
            <BrandStone size={40} />
          </motion.div>
        </div>
        <div className="cp-et">正在进入 <b>Moonstone</b> · <span className="mono">{url}</span></div>
      </motion.div>
    </motion.div>
  )
}

/* ── 主组件 ── */
export function ConnectPage({ form, last, recents, activeUrl, mode, logKind, logLines, error, testing, onConnect, onReconnect, onReconnectEntry, onEnter, onSwapMode }) {
  const [draft, setDraft] = useState(form)
  const dirty = useRef(false)
  useEffect(() => { if (!dirty.current && form) setDraft(form) }, [form])
  const patch = (k) => (e) => { dirty.current = true; setDraft((d) => ({ ...d, [k]: e.target.value })) }
  const gemRef = useRef(null)
  useDust()
  const RM = useReducedMotion()

  const pulling = mode === 'log' && logKind === 'run'
  const settled = mode === 'log' && logKind === 'success'
  const starMode = pulling ? 'pulling' : (settled || mode === 'entering' ? 'settled' : 'idle')
  const short = (u) => (u || '').replace(/^https?:\/\//, '')

  const item = {
    hidden: { opacity: 0, y: 14 },
    show: (i) => ({ opacity: 1, y: 0, transition: { delay: 0.08 * i, duration: 0.62, ease: [0.22, 1, 0.36, 1] } })
  }

  return (
    <div className="cp-root" data-mode={mode}>
      <Starfield mode={starMode} anchorRef={gemRef} />
      <div className="cp-drag"></div>
      <div className="cp-floatctl"><WinControls /></div>

      {/* 进入过场 v2 */}
      <AnimatePresence>
        {mode === 'entering' && <EnterVeil url={short(activeUrl || draft.url)} RM={RM} />}
      </AnimatePresence>

      <div className="cp-split">
        {/* 左栏 · 品牌锁定（全页背景动效=ConnectHero 岛；假 LIVE 流已退役） */}
        <div className="cp-hero">
          <motion.div className="cp-brandrow" variants={item} custom={0} initial="hidden" animate="show">
            <div ref={gemRef}><Gem /></div>
            <div className="cp-brandname">Moonstone</div>
          </motion.div>
        </div>

        {/* 右栏 · 连接面板（mode 切换 spring morph） */}
        <div className="cp-pane">
          <motion.div className="cp-panel" initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: mode === 'entering' ? 0 : 1, scale: mode === 'entering' ? 0.96 : 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}>
            <AnimatePresence mode="wait" initial={false}>
              {/* 最近连接（v7：最近 3 个不同集群 · 上次连接时间 · 一键重连） */}
              {mode === 'recent' && (
                <motion.div key="recent" className="cp-view" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }} transition={SPRING_STD}>
                  <div className="cp-ph">最近连接</div>
                  {(recents && recents.length) ? (
                    <div className="cp-rlist">
                      {recents.map((r) => (
                        <div className="cp-rrow" key={r.id}>
                          <div className="cp-rmain">
                            <div className="cp-r1"><span className="cp-rname">{r.clusterName || short(r.url)}</span>
                              {r.version && <span className="cp-chip">{r.version}</span>}
                              {r.adapter && <span className="cp-chip">{r.adapter}</span>}</div>
                            <div className="cp-r2 mono">{short(r.url)} · {r.authType === 'none' ? '无认证' : r.authType === 'basic' ? '用户名密码' : 'API Key'}</div>
                            <div className="cp-r3">
                              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="8" cy="8" r="6.2" /><path d="M8 4.6V8l2.4 1.6" strokeLinecap="round" /></svg>
                              上次连接 · {r.tm}
                            </div>
                          </div>
                          <motion.button type="button" className="cp-btn primary sm" disabled={testing}
                            whileTap={testing ? undefined : { scale: 0.97 }} transition={SPRING_TAP}
                            onClick={() => onReconnectEntry(r)}>一键重连</motion.button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="cp-rempty">暂无最近连接</div>
                  )}
                  {last && last.plainWarning && <Alert tone="warn" msg="本机不支持凭据加密，已降级明文存储。" />}
                  <div className="cp-swaprow"><button type="button" className="cp-linkbtn" onClick={() => onSwapMode('form')}>换个集群 →</button></div>
                </motion.div>
              )}

              {/* 表单（主按钮=按住蓄能 HoldToConfirm；地址栏 Enter 同效） */}
              {mode === 'form' && (
                <motion.div key="form" className="cp-view" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }} transition={SPRING_STD}>
                  <div className="cp-ph">新连接</div>
                  {error && <Alert tone="err" msg={error} />}
                  <div className="cp-field">
                    <label htmlFor="c-url">集群地址</label>
                    {/* 协议下拉 + 主机输入：scheme 归 draft.url 前缀，draft.url 始终为完整地址 */}
                    {(() => {
                      const full = draft.url || ''
                      const m = /^(https?:\/\/)/.exec(full)
                      const scheme = m ? m[1] : 'http://'
                      const hostPart = full.slice(scheme.length)
                      return (
                        <div className="cp-url-row">
                          <Combobox gid="cp-scheme" value={scheme} searchable={false} width={110}
                            options={[{ value: 'http://', label: 'http://' }, { value: 'https://', label: 'https://' }]}
                            onValueChange={(v) => { dirty.current = true; setDraft((d) => {
                              const cur = d.url || ''
                              const mm = /^(https?:\/\/)/.exec(cur)
                              return { ...d, url: v + (mm ? cur.slice(mm[1].length) : cur) }
                            }) }} />
                          <input id="c-url" className="cp-url-host mono" type="text" value={hostPart} placeholder="127.0.0.1:9200"
                            spellCheck="false"
                            onChange={(e) => { dirty.current = true; setDraft((d) => ({ ...d, url: scheme + e.target.value })) }}
                            onKeyDown={(e) => { if (e.key === 'Enter' && !testing) onConnect(draft) }} />
                        </div>
                      )
                    })()}
                  </div>
                  <div className="cp-field">
                    <label>认证方式</label>
                    <div className="cp-seg" role="group" aria-label="认证方式">
                      {['none', 'basic', 'apiKey'].map((k, i) => (
                        <button key={k} type="button" className={draft.authType === k ? 'on' : ''}
                          onClick={() => { dirty.current = true; setDraft((d) => ({ ...d, authType: k })) }}>
                          {['无', '用户名密码', 'API Key'][i]}
                        </button>
                      ))}
                    </div>
                  </div>
                  {draft.authType === 'basic' && (
                    <div className="cp-field"><label htmlFor="c-user">用户名</label>
                      <input id="c-user" type="text" autoComplete="off" value={draft.username || ''} onChange={patch('username')} /></div>
                  )}
                  {draft.authType === 'basic' && (
                    <div className="cp-field"><label htmlFor="c-pass">密码</label>
                      <input id="c-pass" type="password" autoComplete="new-password" value={draft.password || ''} onChange={patch('password')} /></div>
                  )}
                  {draft.authType === 'apiKey' && (
                    <div className="cp-field"><label htmlFor="c-key">API Key（base64 凭据）</label>
                      <input id="c-key" type="password" autoComplete="new-password" value={draft.apiKey || ''} onChange={patch('apiKey')} /></div>
                  )}
                  <details className="cp-adv">
                    <summary>高级 · TLS 与认证</summary>
                    <div className="cp-advin">
                      <div className="cp-tlsopts">
                        {[['default', '默认校验（公网/受信 CA）'], ['ignoreUnauthorized', '忽略证书校验'], ['ca', '上传自签 CA 证书（.pem）']].map(([v, label]) => (
                          <label key={v} className="cp-chk"><input type="radio" name="cp-tls" checked={draft.tlsMode === v}
                            onChange={() => { dirty.current = true; setDraft((d) => ({ ...d, tlsMode: v })) }} /> {label}</label>
                        ))}
                      </div>
                      {draft.tlsMode === 'ignoreUnauthorized' && <Alert tone="warn" title="仅限内网自用" msg="忽略校验后中间人可截获全部查询内容。" />}
                      {draft.tlsMode === 'ca' && (
                        <div className="cp-field" style={{ marginBottom: 0 }}>
                          <label htmlFor="c-ca">CA 证书文件</label>
                          <input id="c-ca" type="file" accept=".pem,.crt,.cer,.txt" className="cp-file"
                            onChange={(e) => {
                              const f = e.target.files && e.target.files[0]
                              if (!f) return
                              const rd = new FileReader()
                              rd.onload = () => { dirty.current = true; setDraft((d) => ({ ...d, caPem: String(rd.result || '') })) }
                              rd.readAsText(f)
                            }} />
                          {draft.caPem && <div className="cp-hint">已读取证书（{draft.caPem.length} 字符）</div>}
                        </div>
                      )}
                    </div>
                  </details>
                  <HoldToConfirm label="按住连接" holdMs={650} disabled={testing} onConfirm={() => onConnect(draft)} />
                  {last && recents && recents.length > 0 && <div className="cp-swaprow"><button type="button" className="cp-linkbtn" onClick={() => onSwapMode('recent')}>← 返回最近连接</button></div>}
                </motion.div>
              )}

              {/* 握手日志（连接中/成功/失败） */}
              {(mode === 'log') && (
                <motion.div key="log" className="cp-view" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }} transition={SPRING_STD}>
                  <div className="cp-ph">{logKind === 'success' ? '已连接 · ' : logKind === 'fail' ? '连接失败 · ' : '正在握手 · '}<span className="mono">{short(activeUrl || draft.url)}</span></div>
                  <div className="cp-term">
                    <AnimatePresence initial={false}>
                      {logLines.map((l, i) => (
                        <motion.div key={i} className="cp-tl" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
                          <span className="cp-pfx">→</span>
                          <span className={'cp-tt' + (l.run ? ' run' : '') + (l.err ? ' err' : '')}>{l.text}</span>
                          {l.ms != null && <span className="cp-ms">{l.ms}ms</span>}
                          {l.ok && <span className="cp-ok">✓</span>}
                          {l.err && <span className="cp-er">✕</span>}
                          {l.run && <span className="cp-ms">…</span>}
                        </motion.div>
                      ))}
                    </AnimatePresence>
                  </div>
                  <div className="cp-progress"><motion.i animate={{ width: logKind === 'run' ? '62%' : '100%' }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} /></div>
                  {/* 成功：日志收尾即自动进入（无按钮无 Alert）；失败：重试+修改并排 */}
                  {logKind === 'fail' && (
                    <div className="cp-btnrow">
                      <motion.button type="button" className="cp-btn primary" whileTap={{ scale: 0.97 }} transition={SPRING_TAP} onClick={onReconnect}>重试连接</motion.button>
                      <motion.button type="button" className="cp-btn" whileTap={{ scale: 0.97 }} transition={SPRING_TAP}
                        onClick={() => onSwapMode('form')}>修改连接信息</motion.button>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </div>
      </div>
    </div>
  )
}
