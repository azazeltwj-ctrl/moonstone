/**
 * easyui LiveLineChart（移植自 easyui.site live-line-chart，照源码改写）：
 * 实时右滚折线——rAF 直绘 DOM（60fps 不触发 React 重渲），hover 暂停 + scrub 十字读值，
 * 大数 readout + 窗口涨跌 + Live/Pause；剥 TS 与 Tailwind → eu- 样式类 + 主题 CSS 变量。
 * 岛红线：数据 props 进（source 订阅 / initial 种子），无业务状态。
 */
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  CHART_COLORS, clamp, cx, defaultFormat, defaultTick, focus, muted, Tooltip, useDismissOutside, useElementWidth,
} from "./chart-primitives.jsx";
import { buildFrame, pctText, valueAt, visibleExtent } from "./live-line-utils.js";

const LIVE_M = { l: 46, t: 8, r: 12, b: 22 };

export function LiveLineChart({
  source,
  initial,
  intervalMs = 1000,
  windowSeconds = 60,
  height = 220,
  color = CHART_COLORS[0],
  unit = "",
  formatValue = defaultFormat,
  domain,
  showReadout = true,
  ariaLabel,
  className = "",
}) {
  const reduce = useReducedMotion();
  const uid = useId().replace(/:/g, "");
  const [rootRef, width] = useElementWidth(640);
  const wrapRef = useRef(null);
  const svgRef = useRef(null);
  const lineEl = useRef(null);
  const areaEl = useRef(null);
  const headEl = useRef(null);
  const haloEl = useRef(null);
  const crossLine = useRef(null);
  const crossDot = useRef(null);
  const tickEls = useRef([null, null, null]);

  const buf = useRef([]);
  const size = useRef({ w: width, h: height });
  const live = useRef({ delay: intervalMs, win: windowSeconds * 1000, domain, reduce: !!reduce, fmt: formatValue });
  const flags = useRef({ paused: false, hoverX: null, dirty: true });
  const fmtTick = useRef(defaultTick);

  const [latest, setLatest] = useState(initial?.length ? initial[initial.length - 1] : null);
  const [first, setFirst] = useState(initial?.length ? initial[0] : null);
  const [manualPause, setManualPause] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [scrub, setScrub] = useState(null);
  const paused = manualPause || hovering;

  useDismissOutside(wrapRef, hovering, useCallback(() => {
    flags.current.hoverX = null;
    setHovering(false);
    setScrub(null);
  }, []));

  // 动画循环的 props/状态视图保持新鲜（不重启循环）
  useEffect(() => {
    live.current = { delay: reduce ? 0 : intervalMs, win: windowSeconds * 1000, domain, reduce: !!reduce, fmt: formatValue };
    size.current = { w: width, h: height };
    flags.current.paused = paused;
    flags.current.dirty = true;
  }, [intervalMs, windowSeconds, domain, reduce, formatValue, width, height, paused]);

  const push = useCallback((value, time) => {
    if (!Number.isFinite(value)) return;
    const b = buf.current;
    let t = time ?? Date.now();
    if (b.length && t <= b[b.length - 1].t) t = b[b.length - 1].t + 1;
    b.push({ t, v: value });
    if (b.length > 6000) b.splice(0, b.length - 6000);
    flags.current.dirty = true;
    setLatest(value);
    setFirst((f) => f ?? value);
  }, []);

  // 种子历史 + 订阅数据源
  useEffect(() => {
    if (initial?.length) {
      const end = Date.now();
      buf.current = initial.map((v, i) => ({ t: end - (initial.length - 1 - i) * intervalMs, v }));
      flags.current.dirty = true;
    }
    const stop = source?.(push);
    return () => {
      if (typeof stop === "function") stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 渲染循环：直绘 DOM（60fps 零 React 重渲）
  useEffect(() => {
    let raf = 0;
    let last = 0;
    let dc = Date.now() - live.current.delay;
    let visible = true;
    let lastLabels = 0;
    let lastScrub = "";
    const dom = { lo: 0, hi: 1, init: false };

    const geom = () => {
      const { w, h } = size.current;
      return { l: LIVE_M.l, t: LIVE_M.t, iw: Math.max(10, w - LIVE_M.l - LIVE_M.r), ih: Math.max(10, h - LIVE_M.t - LIVE_M.b) };
    };

    const draw = (dt, now) => {
      const b = buf.current;
      const { win, domain: fixed } = live.current;
      const g = geom();
      if (b.length < 2 || !lineEl.current || !areaEl.current) return;

      // y 域向可见数据缓动
      let lo, hi;
      if (fixed) {
        [lo, hi] = fixed;
        dom.lo = lo; dom.hi = hi; dom.init = true;
      } else {
        const ext = visibleExtent(b, dc, win);
        const pad = (ext.max - ext.min) * 0.16 || Math.max(1, Math.abs(ext.max) * 0.05);
        lo = ext.min - pad;
        hi = ext.max + pad;
        if (!dom.init) { dom.lo = lo; dom.hi = hi; dom.init = true; }
        else {
          const k = live.current.reduce ? 1 : 1 - Math.exp((-dt / 1000) * 5);
          dom.lo += (lo - dom.lo) * k;
          dom.hi += (hi - dom.hi) * k;
        }
      }

      const f = buildFrame(b, dc, win, dom, g);
      lineEl.current.setAttribute("d", f.line);
      areaEl.current.setAttribute("d", f.area);
      if (f.head && headEl.current && haloEl.current) {
        headEl.current.setAttribute("cx", String(f.head.x));
        headEl.current.setAttribute("cy", String(f.head.y));
        haloEl.current.setAttribute("cx", String(f.head.x));
        haloEl.current.setAttribute("cy", String(f.head.y));
      }

      // y 轴刻度（~5×/s 更新，range 缓动时数字保持可读）
      if (now - lastLabels > 200 || flags.current.dirty) {
        lastLabels = now;
        for (let i = 0; i < 3; i++) {
          const el = tickEls.current[i];
          if (el) el.textContent = fmtTick.current(dom.hi - ((dom.hi - dom.lo) * i) / 2);
        }
      }

      // scrub：hover 暂停帧上跟随指针
      const hx = flags.current.hoverX;
      if (hx !== null && crossLine.current && crossDot.current) {
        const x = clamp(hx, g.l, g.l + g.iw);
        const t = f.tStart + ((x - g.l) / g.iw) * win;
        const v = valueAt(b, t);
        if (v !== null) {
          const y = g.t + g.ih - ((v - dom.lo) / (dom.hi - dom.lo || 1)) * g.ih;
          crossLine.current.setAttribute("x1", String(x));
          crossLine.current.setAttribute("x2", String(x));
          crossDot.current.setAttribute("cx", String(x));
          crossDot.current.setAttribute("cy", String(y));
          const ago = Math.max(0, (dc - t) / 1000);
          const key = `${Math.round(x)}|${v.toFixed(2)}|${ago.toFixed(1)}`;
          if (key !== lastScrub) {
            lastScrub = key;
            setScrub({ x, y, v, ago });
          }
        }
      }
    };

    const frame = (now) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(now - last, 100);
      last = now;
      const b = buf.current;
      const { delay, win, reduce: rm } = live.current;
      const f = flags.current;
      if (rm) {
        if (!f.dirty) return;
        if (!f.paused && b.length) dc = b[b.length - 1].t;
      } else if (!f.paused) {
        const target = Date.now() - delay;
        dc += dt * (1 + clamp((target - dc) / 2000, 0, 1.5));
        if (dc > target) dc = target;
        if (target - dc > win) dc = target;
      }
      const keep = dc - win - 5000;
      while (b.length > 2 && b[1].t < keep) b.shift();
      draw(dt, now);
      f.dirty = false;
    };

    const shouldRun = () => visible && !document.hidden;
    const start = () => {
      if (raf || !shouldRun()) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const sync = () => (shouldRun() ? start() : stop());

    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      sync();
    });
    if (wrapRef.current) io.observe(wrapRef.current);
    document.addEventListener("visibilitychange", sync);
    start();
    return () => {
      stop();
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  const pointer = (e) => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box) return;
    flags.current.hoverX = e.clientX - box.left;
    flags.current.paused = true;
    flags.current.dirty = true;
    setHovering(true);
  };
  const leave = (e) => {
    if (e.pointerType !== "mouse") return;
    flags.current.hoverX = null;
    flags.current.dirty = true;
    setHovering(false);
    setScrub(null);
  };

  const g = { l: LIVE_M.l, t: LIVE_M.t, iw: Math.max(10, width - LIVE_M.l - LIVE_M.r), ih: Math.max(10, height - LIVE_M.t - LIVE_M.b) };
  const delta = latest !== null && first !== null && first !== 0 ? ((latest - first) / Math.abs(first)) * 100 : null;
  const winS = windowSeconds;

  return (
    <div ref={rootRef} className={cx("eu-llc", className)}>
      {showReadout && (
        <div className="eu-llc-head">
          <div className="eu-llc-readout">
            <p className="eu-llc-big tnum">
              {latest === null ? "—" : formatValue(latest)}
              {unit && <span className={cx("eu-llc-unit", muted)}>{unit}</span>}
            </p>
            {delta !== null && (
              <p className={cx("eu-llc-delta tnum", muted)}>
                <span className={delta >= 0 ? "eu-up" : "eu-down"}>
                  {delta >= 0 ? "▲" : "▼"} {pctText(Math.abs(delta))}
                </span>{" "}
                over the last {winS >= 120 ? `${Math.round(winS / 60)} min` : `${winS}s`}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setManualPause((p) => !p)}
            aria-pressed={manualPause}
            aria-label={manualPause ? "Resume live updates" : "Pause live updates"}
            className={cx("eu-llc-pause", focus)}
          >
            <span className="eu-llc-live">
              {!paused && !reduce && <span className="eu-llc-ping" />}
              <span className={cx("eu-llc-live-dot", paused ? "paused" : "live")} />
            </span>
            {paused ? "Paused" : "Live"}
          </button>
        </div>
      )}

      <div ref={wrapRef} className="eu-llc-wrap" style={{ height }}>
        <svg
          ref={svgRef}
          width={width}
          height={height}
          role="img"
          aria-label={ariaLabel ?? `Live chart of the last ${winS} seconds${latest !== null ? `, currently ${formatValue(latest)} ${unit}` : ""}`}
          className="eu-llc-svg"
        >
          <defs>
            <linearGradient id={`${uid}-a`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity="0.26" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
            <clipPath id={`${uid}-c`}>
              <rect x={g.l} y={0} width={g.iw + LIVE_M.r} height={height} />
            </clipPath>
          </defs>

          {[0, 1, 2].map((i) => {
            const gy = g.t + (g.ih / 2) * i;
            return (
              <g key={i}>
                <line x1={g.l} x2={width - LIVE_M.r} y1={gy} y2={gy} className="eu-llc-grid" />
                <text
                  ref={(el) => {
                    tickEls.current[i] = el;
                  }}
                  x={g.l - 8}
                  y={gy}
                  textAnchor="end"
                  dominantBaseline="middle"
                  className="eu-llc-tick tnum"
                />
              </g>
            );
          })}
          {[0, 0.5, 1].map((p, i) => (
            <text
              key={i}
              x={g.l + g.iw * p}
              y={height - 6}
              textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"}
              className="eu-llc-tick"
            >
              {i === 2 ? "now" : `−${Math.round(winS * (1 - p))}s`}
            </text>
          ))}

          <g clipPath={`url(#${uid}-c)`}>
            <path ref={areaEl} fill={`url(#${uid}-a)`} />
            <path ref={lineEl} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          </g>

          <motion.circle
            ref={haloEl}
            r={4}
            fill={color}
            style={{ transformBox: "fill-box", transformOrigin: "center", opacity: hovering ? 0 : 1 }}
            animate={paused || reduce ? { scale: 1, opacity: 0 } : { scale: [1, 3], opacity: [0.4, 0] }}
            transition={paused || reduce ? { duration: 0 } : { repeat: Infinity, duration: 1.6, ease: "easeOut" }}
          />
          <circle ref={headEl} r={4} fill={color} className="eu-llc-head-dot" strokeWidth={2} />

          <g style={{ opacity: hovering ? 1 : 0, transition: "opacity .12s" }} pointerEvents="none">
            <line ref={crossLine} y1={g.t} y2={g.t + g.ih} strokeDasharray="2 3" className="eu-llc-cross" />
            <circle ref={crossDot} r={5} fill={color} className="eu-llc-head-dot" strokeWidth={2} />
          </g>

          <rect
            x={g.l}
            y={g.t}
            width={g.iw}
            height={g.ih}
            fill="transparent"
            onPointerMove={pointer}
            onPointerDown={pointer}
            onPointerLeave={leave}
          />
        </svg>

        <Tooltip pos={scrub && hovering ? { x: scrub.x, y: scrub.y } : null} boundsWidth={width}>
          {scrub && (
            <>
              <p className="eu-llc-tip-v tnum">
                {formatValue(scrub.v)}
                {unit && <span className="eu-llc-tip-u">{unit}</span>}
              </p>
              <p className="eu-llc-tip-t tnum">{scrub.ago < 0.5 ? "now" : `${scrub.ago.toFixed(1)}s ago`}</p>
            </>
          )}
        </Tooltip>
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {paused ? "Live updates paused" : ""}
      </p>
    </div>
  );
}
