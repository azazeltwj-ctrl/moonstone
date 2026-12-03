import { useEffect, useRef } from 'react'

/**
 * ConnectHero - 连接页全页动效背景岛（连接页动效原型 v8 · B 方案增强全页版落地）。
 * 画布 fixed 铺满视口（pointer-events:none 不拦截 UI）；四层动效：
 * ① 全图星尘 ② 环境辉光（v9 审美重做：无轮廓径向渐变光斑，呼吸 + 缓随游标，
 * 空闲 Lissajous 全页漫游；原 Morphing Blob 的多边形轮廓被实机否决）
 * ③ 点击涟漪环 ④ 词形嬗变粒子（三词轮换；转场三形态轮换；星座连线呼吸；拖尾；
 * 3400 点高清点阵，锁定左侧原区域）。
 * 交互四件套全页生效：划入排斥 / 按住磁吸 / 点击冲击波 / 近距辉光。
 * 工程化（原型验证过）：rloop 三级调度（rAF→MessageChannel→Worker）+ 帧异常不杀循环
 * + 2s 心跳复活 + 场景时钟累积制 + 防抖重建 + 卸载全清。
 * 岛红线：无业务状态；theme 进 → 色板重读；词表/区域常量集中可配。
 */

const RMF = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/* 帧调度三级降级 + 不可杀设计（原型同款） */
function rloop(frame) {
  let stopped = false, last = 0, rafId = 0, ch = null, w = null, wurl = null, lastTick = 0, hb = 0
  const run = (now) => {
    lastTick = performance.now()
    try { frame(now) } catch (e) { console.error('[ConnectHero frame]', e && e.name, e && e.message, (e && e.stack || '').split('\n')[1] || '') }   /* 帧异常不杀循环 */
  }
  const kickMsg = () => {
    try {
      if (ch) { try { ch.port1.close(); ch.port2.close() } catch {} }
      ch = new MessageChannel()
      ch.port1.onmessage = () => {
        if (stopped) return
        const now = performance.now()
        if (now - last >= 12) { last = now; run(now) }
        try { ch.port2.postMessage(0) } catch { /* port 失效由心跳复活 */ }
      }
      ch.port2.postMessage(0)
      return true
    } catch (e) { return false }
  }
  const tickRaf = (now) => {
    if (stopped) return
    last = performance.now()
    run(now)
    rafId = requestAnimationFrame(tickRaf)
  }
  rafId = requestAnimationFrame(tickRaf)
  setTimeout(() => {
    if (stopped || performance.now() - lastTick < 300) return
    cancelAnimationFrame(rafId)
    if (!kickMsg()) {
      try {
        wurl = URL.createObjectURL(new Blob(['const t=()=>{postMessage(1);setTimeout(t,16)};t()'], { type: 'text/javascript' }))
        w = new Worker(wurl)
        w.onmessage = () => { if (!stopped) run(performance.now()) }
      } catch {}
    }
  }, 400)
  hb = setInterval(() => {
    if (stopped) { clearInterval(hb); return }
    if (performance.now() - lastTick > 1500) kickMsg()
  }, 2000)
  return {
    cancel() {
      stopped = true
      clearInterval(hb)
      cancelAnimationFrame(rafId)
      if (ch) { try { ch.port1.close(); ch.port2.close() } catch {} }
      if (w) { try { w.terminate() } catch {}; if (wurl) URL.revokeObjectURL(wurl) }
    }
  }
}

/* 文字像素采样：返回 {pts, fs}。W/H 取整（小数宽会让 getImageData stride 错位）。
   采样画布即字形区域（左带），动效层全页 */
function sampleText(word, W0, H0, cap, fsOverride = 0) {
  const W = Math.floor(W0), H = Math.floor(H0)
  const c = document.createElement('canvas')
  const x = c.getContext('2d', { willReadFrequently: true })
  let fs = fsOverride || Math.floor(H * .46)
  const fit = () => { x.font = `900 ${fs}px 'Segoe UI','Arial Black',sans-serif`; const w = x.measureText(word).width; if (w > W * .92) fs = Math.floor(fs * W * .92 / w) }
  if (!fsOverride) { fit(); fit() }
  c.width = W; c.height = H
  x.font = `900 ${fs}px 'Segoe UI','Arial Black',sans-serif`
  x.textAlign = 'center'; x.textBaseline = 'middle'
  x.fillStyle = '#fff'
  x.fillText(word, W / 2, H * .52)
  const img = x.getImageData(0, 0, W, H).data
  let gap = 6, pts = []
  do {
    pts = []
    for (let py = 0; py < H; py += gap) for (let px = 0; px < W; px += gap) {
      if (img[(py * W + px) * 4 + 3] > 120) pts.push({ x: px + (Math.random() - .5) * 2.4, y: py + (Math.random() - .5) * 2.4 })
    }
    gap++
  } while (pts.length > cap)
  return { pts, fs }
}

/* ── 场景工厂 ── */
function createScene(canvas) {
  const ctx = canvas.getContext('2d')
  let W = 320, H = 240, GW = 320, GH = 240
  let acc = '#0069ed', c2v = '#4ccac1', fg = '#1a2330', bg = '#f7f8f9'
  let disposed = false
  const readColors = () => {
    const cs = getComputedStyle(document.documentElement)
    acc = (cs.getPropertyValue('--accent') || '').trim() || acc
    c2v = (cs.getPropertyValue('--accent2') || '').trim() || c2v
    fg = (cs.getPropertyValue('--fg') || '').trim() || fg
    bg = (cs.getPropertyValue('--bg') || '').trim() || bg
  }
  readColors()
  const rgba = (hex, a) => {
    const m = /^#(..)(..)(..)/.exec(hex)
    if (!m) return 'rgba(127,127,140,' + a + ')'
    const n = parseInt(hex.slice(1), 16)
    return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')'
  }
  const easeIO = (t) => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
  const easeO = (t) => 1 - Math.pow(1 - t, 3)
  const rand = (a, b) => a + Math.random() * (b - a)
  /* 全局鼠标：全页生效（视口坐标即画布坐标） */
  const mouse = { x: -9999, y: -9999, down: false }
  const waves = []
  const onMouseMove = (e) => { mouse.x = e.clientX; mouse.y = e.clientY }
  const onMouseLeave = () => { mouse.x = -9999; mouse.y = -9999; mouse.down = false }
  const onMouseDown = (e) => { mouse.down = true; waves.push({ x: e.clientX, y: e.clientY, t: performance.now() }) }
  const onMouseUp = () => { mouse.down = false }
  addEventListener('mousemove', onMouseMove)
  document.documentElement.addEventListener('mouseleave', onMouseLeave)
  addEventListener('mousedown', onMouseDown)
  addEventListener('mouseup', onMouseUp)

  /* ── 画布尺寸（全页）+ 字形区域（左带） ── */
  const size = () => {
    const dpr = Math.min(devicePixelRatio || 1, 2)
    W = Math.max(320, Math.round(innerWidth)); H = Math.max(240, Math.round(innerHeight))
    canvas.width = W * dpr; canvas.height = H * dpr
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px'
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    GW = Math.min(W * .52, 1040); GH = H
  }
  size()
  /* ── 全图星尘 ── */
  const dust = []
  const buildDust = () => {
    dust.length = 0
    const n = Math.round(W * H / 9000)
    for (let i = 0; i < n; i++) dust.push({ x: rand(0, W), y: rand(0, H), vx: rand(-.06, .06), vy: rand(-.1, -.03), r: rand(.8, 1.7), acc: Math.random() < .18, ph: rand(0, 6.28), kick: 0, kx: 0, ky: 0 })
  }
  buildDust()
  /* ── 词形粒子（三词轮换，区域=左带） ── */
  const WORDS = ['MOONSTONE', 'ELASTICSEARCH', 'OPENSEARCH']
  const NW = WORDS.length, CAP = 3400
  let parts = [], wi = 0
  const buildWords = () => {
    const baseFit = sampleText(WORDS[1], GW, GH, CAP)
    const sampled = WORDS.map((wd) => sampleText(wd, GW, GH, CAP, baseFit.fs).pts.sort((p, q) => (p.x - q.x) || (p.y - q.y)))
    const N = Math.max.apply(null, sampled.map((s) => s.length))
    parts = Array.from({ length: N }, (_, i) => ({ P: sampled.map((s) => s[i % s.length]), cur: { ...sampled[0][i % sampled[0].length] }, acc: Math.random() < .08, ph: rand(0, 6.28), ox: 0, oy: 0, ovx: 0, ovy: 0 }))
  }
  buildWords()
  /* ── 环境辉光（v9 审美重做，替代 Morphing Blob） ── */
  const glow = { cx: W * .5, cy: H * .46, last: performance.now() }
  const seedGlow = () => { glow.cx = W * .5; glow.cy = H * .46 }
  seedGlow()

  /* ── 常量 ── */
  const HOLD = 2800, TRANS = 1250, GATHER = 1550
  const CYC = HOLD + TRANS + GATHER
  const STYLES = ['burst', 'vortex', 'wave']
  let sc = 0, lastNow = performance.now()
  /* 离场脚本轨迹（三形态） */
  function outPos(s, p, style, T) {
    const s0 = s._s0
    if (style === 'burst') return { x: s0.x + s._v.x * p, y: s0.y + s._v.y * p }
    if (style === 'vortex') {
      const ang = (s.ph > 3.14 ? 1 : -1) * p * (1.5 + (s.ph % 1) * 1.3)
      const r0 = Math.hypot(s0.x - W / 2, s0.y - H / 2)
      const a0 = Math.atan2(s0.y - H / 2, s0.x - W / 2)
      const r = r0 * (1 + .4 * p)
      return { x: W / 2 + Math.cos(a0 + ang) * r, y: H / 2 + Math.sin(a0 + ang) * r }
    }
    const col = Math.floor(s0.x / 16)
    const dly = (col % 26) * 12
    const lp = Math.min(1, Math.max(0, (p * TRANS - dly) / Math.max(1, TRANS - dly)))
    const dir = s.ph > 3.14 ? 1 : -1
    return { x: s0.x + (T.x - s0.x) * lp * .3, y: s0.y + Math.sin(lp * Math.PI) * 52 * dir }
  }
  /* 环境辉光（v9 审美重做）。实机迭代史：Morphing Blob（8 锚点 bezier ±26% 方差
     + 三层缩放拷贝柔光）放大数百像素后呈不规则多边形轮廓，实机被否——根因是
     「有轮廓」，调半径/方差/弹簧都无解。改为无轮廓径向渐变光斑：中心亮、边缘
     全透明，天然无边；只承担「氛围光」不承担形状。呼吸 + 缓随游标，空闲
     Lissajous 漫游。GPU 安全（无 ctx.filter）。 */
  function drawGlow(now) {
    const dt = Math.min(.05, Math.max(.001, (now - glow.last) / 1000))
    glow.last = now
    const inside = mouse.x > -9000
    const wx = W * .5 + Math.cos(sc / 4200) * W * .3
    const wy = H * .46 + Math.sin(sc / 3100) * H * .24
    const tx = inside ? mouse.x : wx
    const ty = inside ? mouse.y : wy
    const f = Math.min(.2, dt * 2.2)
    glow.cx += (tx - glow.cx) * f
    glow.cy += (ty - glow.cy) * f
    const R = Math.min(W, H) * .34 * (.92 + .08 * Math.sin(now / 1400))
    const g = ctx.createRadialGradient(glow.cx, glow.cy, 0, glow.cx, glow.cy, R)
    g.addColorStop(0, rgba(c2v, .12))
    g.addColorStop(.45, rgba(acc, .055))
    g.addColorStop(1, rgba(acc, 0))
    ctx.fillStyle = g
    ctx.fillRect(glow.cx - R, glow.cy - R, R * 2, R * 2)
  }

  /* ── 帧循环（场景时钟累积制：冻结恢复零跳变） ── */
  function frame(now) {
    sc += Math.min(50, now - lastNow); lastNow = now
    const t = sc
    const ci = Math.floor(t / CYC)
    const cyc = t % CYC
    if (frame._ci !== undefined && ci > frame._ci) {
      wi = (wi + 1) % NW
      for (const s of parts) { s._cap = false; s._cap1 = false }
      for (const p of dust) {
        const dx = p.x - W / 2, dy = p.y - H / 2, dd = Math.hypot(dx, dy) || 1
        p.kx = dx / dd; p.ky = dy / dd; p.kick = rand(1.2, 3.4)
      }
    }
    frame._ci = ci
    const style = STYLES[ci % 3]
    const inHold = cyc < HOLD
    const inTrans = cyc >= HOLD && cyc < HOLD + TRANS
    const next = (wi + 1) % NW
    const tgt = inHold ? wi : next
    /* 背景：相位边界 300ms 交叉渐变（消除整词闪烁） */
    if (inHold) {
      if (cyc < 300) { ctx.fillStyle = rgba(bg, .4 + .6 * (cyc / 300)); ctx.fillRect(0, 0, W, H) }
      else ctx.clearRect(0, 0, W, H)
    } else {
      const tp = inTrans ? cyc - HOLD : 0
      const ta = inTrans ? .4 + .6 * Math.max(0, 1 - tp / 300) : .4
      ctx.fillStyle = rgba(bg, ta)
      ctx.fillRect(0, 0, W, H)
    }
    /* 涟漪环（全页）。r 必须 ≥0：同帧内 mousedown 的 performance.now() 会晚于本帧
       rAF 时间戳（帧时间戳取帧起点），now - w2.t 可为负 → arc 抛 IndexSizeError */
    for (let k = waves.length - 1; k >= 0; k--) {
      const w2 = waves[k], r = Math.max(0, (now - w2.t) * .8)
      if (r > Math.max(W, H) * 1.3) { waves.splice(k, 1); continue }
      ctx.beginPath()
      ctx.strokeStyle = rgba(acc, Math.max(0, .26 * (1 - r / Math.max(W, H))))
      ctx.lineWidth = 1.4
      ctx.arc(w2.x, w2.y, r, 0, 6.2832)
      ctx.stroke()
    }
    drawGlow(now)
    /* 全图星尘：漂移/鼠标微扰/换词冲击/涟漪推移 */
    for (const p of dust) {
      p.x += p.vx + Math.sin(sc / 900 + p.ph) * .05
      p.y += p.vy
      if (p.y < -8) { p.y = H + 6; p.x = rand(0, W) }
      if (p.x < -8) p.x = W + 6; else if (p.x > W + 8) p.x = -6
      const ddx = p.x - mouse.x, ddy = p.y - mouse.y, ddd = Math.hypot(ddx, ddy)
      if (ddd < 90 && ddd > .5) { const f = (1 - ddd / 90) * 1.1; p.x += ddx / ddd * f; p.y += ddy / ddd * f }
      if (p.kick > 0) { p.x += p.kx * p.kick; p.y += p.ky * p.kick; p.kick *= .82 }
      for (const w2 of waves) {
        const wx2 = p.x - w2.x, wy2 = p.y - w2.y, wd2 = Math.hypot(wx2, wy2)
        const wr2 = (now - w2.t) * .8
        if (Math.abs(wd2 - wr2) < 40 && wd2 > .5) { p.x += wx2 / wd2 * 2.6; p.y += wy2 / wd2 * 2.6 }
      }
      ctx.globalAlpha = .15 + .1 * Math.sin(sc / 700 + p.ph)
      ctx.fillStyle = p.acc ? acc : fg
      ctx.fillRect(p.x, p.y, p.r, p.r)
    }
    ctx.globalAlpha = 1
    /* 定格期星座连线（340ms 渐显渐隐） */
    const lineA = inHold ? Math.max(0, Math.min(1, cyc / 340, (HOLD - cyc) / 340)) : 0
    if (lineA > 0) {
      ctx.strokeStyle = rgba(fg, .13 * lineA)
      ctx.lineWidth = .7
      ctx.beginPath()
      for (let i = 0; i < parts.length - 1; i += 2) {
        const p1 = parts[i], p2 = parts[i + 1]
        const dx = p1.cur.x - p2.cur.x
        if (dx > 24 || dx < -24) continue
        const dy = p1.cur.y - p2.cur.y
        if (dx * dx + dy * dy < 576) { ctx.moveTo(p1.cur.x, p1.cur.y); ctx.lineTo(p2.cur.x, p2.cur.y) }
      }
      ctx.stroke()
    }
    /* 字形粒子主循环 */
    for (let i = 0; i < parts.length; i++) {
      const s = parts[i]
      const T = s.P[tgt]
      let ax, ay
      if (inHold) {
        s.cur.x += (T.x - s.cur.x) * .16
        s.cur.y += (T.y - s.cur.y) * .16
        ax = s.cur.x; ay = s.cur.y
      } else if (inTrans) {
        const p = easeO((cyc - HOLD) / TRANS)
        if (!s._cap) { s._cap = true; s._s0 = { x: s.cur.x, y: s.cur.y }; s._v = { x: (s.cur.x - W / 2) * rand(.8, 1.6) + rand(-W, W) * .18, y: (s.cur.y - H / 2) * rand(.8, 1.4) + rand(-H, H) * .18 } }
        const o = outPos(s, p, style, T)
        ax = o.x; ay = o.y
        s.cur.x = ax; s.cur.y = ay
      } else {
        if (!s._cap1) { s._cap1 = true; s._s1 = { x: s.cur.x, y: s.cur.y } }
        const s1 = s._s1
        const dly = style === 'wave' ? (Math.floor(s1.x / 16) % 26) * 12 : (i / parts.length) * 280 + (s.ph * 40)
        const p = easeIO(Math.min(1, Math.max(0, (cyc - HOLD - TRANS - dly) / Math.max(1, GATHER - dly))))
        if (style === 'burst') {
          const wob = Math.sin(p * Math.PI) * (s.ph - 3.14) * 30
          ax = s1.x + (T.x - s1.x) * p
          ay = s1.y + (T.y - s1.y) * p + wob * .4
        } else if (style === 'vortex') {
          const dir = s.ph > 3.14 ? 1 : -1
          const ang2 = (1 - p) * .8 * dir
          const a1 = Math.atan2(s1.y - H / 2, s1.x - W / 2)
          const r1 = Math.hypot(s1.x - W / 2, s1.y - H / 2)
          const sx = W / 2 + Math.cos(a1 + ang2) * r1, sy = H / 2 + Math.sin(a1 + ang2) * r1
          const wob = Math.sin(p * Math.PI) * (s.ph - 3.14) * 22
          ax = sx + (T.x - sx) * p
          ay = sy + (T.y - sy) * p + wob * .3
        } else {
          const dlyW = (Math.floor(s1.x / 16) % 26) * 12
          const lp = easeIO(Math.min(1, Math.max(0, (cyc - HOLD - TRANS - dlyW) / Math.max(1, GATHER - dlyW))))
          const dir2 = s.ph > 3.3 ? -1 : 1
          ax = s1.x + (T.x - s1.x) * lp
          ay = s1.y + (T.y - s1.y) * lp + Math.sin(lp * Math.PI) * 40 * dir2
        }
        if (p >= 1) { s.cur.x = T.x; s.cur.y = T.y }
      }
      /* 交互力：按住磁吸 / 划入排斥 / 冲击波脉冲 + 弹簧回位 */
      const ix = ax - mouse.x, iy = ay - mouse.y, id = Math.hypot(ix, iy)
      if (mouse.down && id < 340 && id > .5) {
        const f = (1 - id / 340) * 1.5
        s.ovx -= ix / id * f; s.ovy -= iy / id * f
      } else if (id < 120 && id > .5) {
        const f = (1 - id / 120) * 2.2
        s.ovx += ix / id * f; s.ovy += iy / id * f
      }
      for (const w2 of waves) {
        const wx2 = ax - w2.x, wy2 = ay - w2.y, wd2 = Math.hypot(wx2, wy2)
        const wr2 = (now - w2.t) * .8
        if (Math.abs(wd2 - wr2) < 46 && wd2 > .5) {
          const f = (1 - Math.abs(wd2 - wr2) / 46) * 7
          s.ovx += wx2 / wd2 * f; s.ovy += wy2 / wd2 * f
        }
      }
      s.ovx += -s.ox * .085; s.ovy += -s.oy * .085
      s.ovx *= .84; s.ovy *= .84
      s.ox += s.ovx; s.oy += s.ovy
      const px = ax + s.ox, py = ay + s.oy
      const breathe = .78 + .22 * Math.sin(sc / 620 + s.ph)
      const nearF = Math.max(0, 1 - id / 60)
      ctx.globalAlpha = breathe
      const d = 1.8 + .9 * nearF
      if (s.acc) {
        ctx.fillStyle = acc
        ctx.shadowColor = acc; ctx.shadowBlur = 7
        ctx.fillRect(px, py, d, d)
        ctx.shadowBlur = 0
      } else {
        ctx.fillStyle = fg
        ctx.fillRect(px, py, d, d)
        if (nearF > .02) {
          ctx.globalAlpha = breathe * nearF * .85
          ctx.fillStyle = acc
          ctx.fillRect(px - .35, py - .35, d + .7, d + .7)
        }
      }
    }
    ctx.globalAlpha = 1
  }

  /* ── 启动帧循环 ── */
  const L = rloop(frame)

  /* ── 控制 API：重建（resize）/换肤/销毁（监听全清） ── */
  return {
    resize() {
      size(); buildWords(); buildDust(); seedGlow()
      sc = 0; wi = 0; frame._ci = undefined
      readColors()
    },
    retint() { readColors() },
    destroy() {
      disposed = true
      L.cancel()
      removeEventListener('mousemove', onMouseMove)
      document.documentElement.removeEventListener('mouseleave', onMouseLeave)
      removeEventListener('mousedown', onMouseDown)
      removeEventListener('mouseup', onMouseUp)
    }
  }
}

/* ── React 岛组件 ── */
export function ConnectHero({ theme }) {
  const cv = useRef(null)
  const sceneRef = useRef(null)
  const rmRef = useRef(false)
  useEffect(() => {
    const c = cv.current
    if (!c) return
    if (RMF()) {
      rmRef.current = true
      const paint = () => {
        c.width = innerWidth; c.height = innerHeight
        const x = c.getContext('2d')
        const cs = getComputedStyle(document.documentElement)
        x.fillStyle = (cs.getPropertyValue('--fg') || '').trim() || '#1a2330'
        x.font = '900 ' + Math.floor(innerHeight * .14) + "px 'Segoe UI',sans-serif"
        x.textAlign = 'center'; x.textBaseline = 'middle'
        x.fillText('MOONSTONE · ELASTICSEARCH · OPENSEARCH', Math.round(innerWidth * .28), Math.round(innerHeight * .52))
        c.__static = true
      }
      paint()
      addEventListener('resize', paint)
      return () => removeEventListener('resize', paint)
    }
    const scene = createScene(c)
    sceneRef.current = scene
    let t2 = 0
    const onResize = () => {
      clearTimeout(t2)
      t2 = setTimeout(() => scene.resize(), 200)
    }
    addEventListener('resize', onResize)
    return () => {
      removeEventListener('resize', onResize)
      clearTimeout(t2)
      if (sceneRef.current) { sceneRef.current.destroy(); sceneRef.current = null }
    }
  }, [])
  useEffect(() => { if (sceneRef.current) sceneRef.current.retint() }, [theme])
  return <canvas ref={cv} className="connect-hero-canvas" aria-hidden="true" style={{ position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none' }} />
}
