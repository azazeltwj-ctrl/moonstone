/**
 * easyui DonutChart（移植自 easyui.site donut-chart，照源码改写）：
 * 手写 SVG 甜甜圈 + 半环仪表（variant="donut"|"semi"），framer-motion 弧线弹簧、
 * 活动切片中心读数、切片过滤图例；剥 TS 与 Tailwind → eu- 样式类 + 主题 CSS 变量。
 * 改写点：新增 centerText —— 利用率语义下中心读数不用切片求和（sum 恒为 100），
 * 由调用方直传展示文本（如 "56%"）；图例/tooltip 仍显示真实切片值。
 * 岛红线：数据 props 进，无业务状态。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "framer-motion";
import {
  CHART_COLORS, Dot, EASE_OUT, clamp, cx, defaultFormat, focus, muted, useDismissOutside, useElementWidth,
} from "./chart-primitives.jsx";

const pt = (cxp, cyp, r, a) => ({ x: cxp + r * Math.sin(a), y: cyp - r * Math.cos(a) });
function arcPath(cxp, cyp, r, a0, a1) {
  const p0 = pt(cxp, cyp, r, a0);
  const p1 = pt(cxp, cyp, r, a1);
  return `M${p0.x.toFixed(2)} ${p0.y.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
}

function AnimatedNumber({ value, format, fromZero }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(fromZero && !reduce ? 0 : value);
  const fmt = useRef(format);
  fmt.current = format;
  const text = useTransform(mv, (v) => fmt.current(v));
  useEffect(() => {
    const c = animate(mv, value, { duration: reduce ? 0 : 0.8, ease: EASE_OUT });
    return () => c.stop();
  }, [value, mv, reduce]);
  return <motion.span>{text}</motion.span>;
}

function Arc({ centre, r, a0, a1, color, width, dim, animated, delay, label, onEnter, onLeave, onClick }) {
  const s = useMotionValue(a0);
  const e = useMotionValue(animated ? a0 : a1);
  const w = useMotionValue(width);
  const first = useRef(true);
  const d = useTransform([s, e], ([x, y]) => arcPath(centre.x, centre.y, r, x, Math.max(y, x + 0.0004)));

  useEffect(() => {
    const intro = first.current && animated;
    const spring = { type: "spring", duration: 0.7, bounce: 0 };
    const c1 = animate(s, a0, intro ? { duration: 0 } : spring);
    const c2 = animate(e, a1, intro ? { duration: 1, ease: EASE_OUT, delay } : spring);
    first.current = false;
    return () => {
      c1.stop();
      c2.stop();
    };
  }, [a0, a1, animated, delay, s, e]);
  useEffect(() => {
    const c = animate(w, width, { type: "spring", duration: 0.35, bounce: 0.15 });
    return () => c.stop();
  }, [width, w]);

  return (
    <g style={{ opacity: dim ? 0.35 : 1, transition: "opacity .2s" }}>
      <motion.path d={d} fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" />
      <motion.path
        d={d}
        fill="none"
        stroke="transparent"
        strokeWidth={30}
        strokeLinecap="round"
        pointerEvents="stroke"
        style={{ cursor: "pointer" }}
        onPointerEnter={onEnter}
        onPointerLeave={onLeave}
        onClick={onClick}
        aria-label={label}
      />
    </g>
  );
}

export function DonutChart({
  data,
  variant = "donut",
  size = 240,
  thickness = 16,
  centerLabel = "Total",
  centerText = null,
  formatValue = defaultFormat,
  showLegend = true,
  animated = true,
  ariaLabel,
  className = "",
}) {
  const reduce = useReducedMotion();
  const anim = animated && !reduce;
  const [rootRef, rootW] = useElementWidth(560);
  const [hidden, setHidden] = useState([]);
  const [active, setActive] = useState(null);
  const wrapRef = useRef(null);
  useDismissOutside(wrapRef, active !== null, useCallback(() => setActive(null), []));

  const semi = variant === "semi";
  const side = showLegend && rootW >= 520;
  const D = Math.round(Math.max(120, Math.min(size, side ? rootW * 0.42 : rootW)));
  const grow = thickness + 6;
  const r = D / 2 - grow / 2 - 1;
  const cy = semi ? r + grow / 2 + 1 : D / 2;
  const H = semi ? Math.round(r + grow + 3) : D;
  const centre = { x: D / 2, y: cy };

  const items = data.map((d, i) => ({ ...d, i, color: d.color ?? CHART_COLORS[i % CHART_COLORS.length], off: hidden.includes(i) }));
  const total = items.reduce((s, x) => s + (x.off ? 0 : Math.max(0, x.value)), 0);
  const S = semi ? -Math.PI / 2 : 0;
  const A = semi ? Math.PI : Math.PI * 2;
  const pad = 3.5 / r + thickness / 2 / r;
  let acc = 0;
  const segs = items.map((it) => {
    const f = it.off || total === 0 ? 0 : Math.max(0, it.value) / total;
    const a0 = S + acc * A;
    acc += f;
    const a1 = S + acc * A;
    const room = a1 - a0 - 2 * pad;
    const mid = (a0 + a1) / 2;
    return { ...it, f, a0: room > 0 ? a0 + pad : mid, a1: room > 0 ? a1 - pad : mid };
  });

  const toggle = (i) =>
    setHidden((h) => (h.includes(i) ? h.filter((x) => x !== i) : items.length - h.length > 1 ? [...h, i] : h));
  const act = active !== null ? segs[active] : null;
  const valueSize = clamp(D * 0.15, 22, 34);
  /* centerText 场景（利用率语义）：中心读数静态，不被 hover 切片替换 */
  const staticCenter = centerText != null;

  if (!data.length) return <p className={`eu-donut-empty ${muted}`}>No data</p>;

  return (
    <div ref={rootRef} className={cx("eu-donut", side ? "eu-donut-side" : "eu-donut-stacked", className)}>
      <div ref={wrapRef} className="eu-donut-wrap" style={{ width: D, height: H }}>
        <svg
          width={D}
          height={H}
          role="img"
          aria-label={ariaLabel ?? `${semi ? "Gauge" : "Donut"} chart. Total ${formatValue(total)}`}
          className="eu-donut-svg"
        >
          <path
            d={semi ? arcPath(centre.x, centre.y, r, S + pad, S + A - pad) : arcPath(centre.x, centre.y, r, 0, Math.PI * 1.9999)}
            fill="none"
            strokeWidth={thickness}
            strokeLinecap="round"
            className="eu-donut-track"
          />
          {segs.map((sg, i) => (
            <Arc
              key={i}
              centre={centre}
              r={r}
              a0={sg.a0}
              a1={sg.a1}
              color={sg.color}
              width={sg.off ? 0 : active === i ? thickness + 4 : thickness}
              dim={active !== null && active !== i}
              animated={anim}
              delay={0.12 + i * 0.09}
              label={`${sg.label}: ${formatValue(sg.value)}`}
              onEnter={() => setActive(i)}
              onLeave={() => setActive(null)}
              onClick={() => setActive((a) => (a === i ? null : i))}
            />
          ))}
        </svg>

        <div className={cx("eu-donut-centre", semi ? "eu-donut-centre-semi" : "eu-donut-centre-full")}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={staticCenter ? "center" : (active ?? "total")}
              className="eu-donut-centre-in"
              initial={{ opacity: 0, y: reduce ? 0 : 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: reduce ? 0 : -4 }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
            >
              {!semi && <p className={`eu-donut-cl ${muted}`}>{!staticCenter && act ? act.label : centerLabel}</p>}
              <p className="eu-donut-cv tnum" style={{ fontSize: valueSize }}>
                {staticCenter ? centerText
                  : act ? formatValue(act.value)
                  : <AnimatedNumber value={total} format={formatValue} fromZero={anim} />}
              </p>
              {!staticCenter && act && <p className={`eu-donut-cp tnum ${muted}`}>{Math.round(act.f * 100)}%</p>}
            </motion.div>
          </AnimatePresence>
        </div>
        {semi && centerLabel && <div className="eu-donut-caption">{centerLabel}</div>}
      </div>

      {showLegend && (
        <ul className="eu-donut-legend" aria-label="Legend">
          {segs.map((sg, i) => (
            <li key={i}>
              <button
                type="button"
                aria-pressed={!sg.off}
                onClick={() => toggle(i)}
                onPointerEnter={(e) => e.pointerType === "mouse" && setActive(i)}
                onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                className={cx("eu-donut-li", focus, sg.off ? "off" : "")}
              >
                <Dot color={sg.color} />
                <span className={cx("eu-donut-li-l", sg.off && "off")}>{sg.label}</span>
                <span className="eu-donut-li-v tnum">{formatValue(sg.value)}</span>
                <span className={`eu-donut-li-p tnum ${muted}`}>{sg.off ? "—" : `${Math.round(sg.f * 100)}%`}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
