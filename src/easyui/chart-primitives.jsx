/**
 * easyui 图表共享原语（移植自 easyui.site src/lib/chart-primitives.tsx，照源码改写：
 * 剥 TS 与 Tailwind → eu- 样式类 + 主题 CSS 变量；供 LiveLineChart / DonutChart 等岛共享）。
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { motion, useSpring } from "framer-motion";

export const CHART_COLORS = ["#6d7cff", "#34d1bf", "#ffb44c", "#ff6b8b", "#a78bfa", "#5ac8fa"];

export const EASE_OUT = [0.23, 1, 0.32, 1];
export const SPRING = { type: "spring", duration: 0.5, bounce: 0 };

export const clamp = (v, min, max) => Math.min(Math.max(v, min), max);
export const cx = (...a) => a.filter(Boolean).join(" ");

const compactFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const fullFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
export const defaultFormat = (n) => fullFmt.format(n);
export const defaultTick = (n) => compactFmt.format(n);

/* Tailwind 时代的工具类字符串 → 本项目 eu- 类（base.css 定义） */
export const muted = "eu-muted";
export const focus = "eu-focus";

/** 容器宽度（ResizeObserver；initial 保证首帧有合理尺寸） */
export function useElementWidth(initial) {
  const ref = useRef(null);
  const [width, setWidth] = useState(initial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(Math.round(el.clientWidth) || initial);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [initial]);
  return [ref, width];
}

/** 触屏场景：点击图表外清掉 hover/tap 选中 */
export function useDismissOutside(ref, open, close) {
  useEffect(() => {
    if (!open) return;
    const down = (e) => {
      if (!ref.current?.contains(e.target)) close();
    };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [ref, open, close]);
}

/* ---------------------------------- Tooltip -------------------------------- */

export function Tooltip({ pos, boundsWidth, children }) {
  const ref = useRef(null);
  const seen = useRef(false);
  const x = useSpring(0, { stiffness: 520, damping: 42, mass: 0.6 });
  const y = useSpring(0, { stiffness: 520, damping: 42, mass: 0.6 });

  useLayoutEffect(() => {
    if (!pos) {
      seen.current = false;
      return;
    }
    const w = ref.current?.offsetWidth ?? 130;
    const h = ref.current?.offsetHeight ?? 60;
    const tx = clamp(pos.x - w / 2, 0, Math.max(0, boundsWidth - w));
    let ty = pos.y - h - 12;
    if (ty < 0) ty = pos.y + 18;
    if (!seen.current) {
      x.jump(tx);
      y.jump(ty);
      seen.current = true;
    } else {
      x.set(tx);
      y.set(ty);
    }
  }, [pos, boundsWidth, x, y]);

  return (
    <motion.div
      ref={ref}
      aria-hidden
      className="eu-tip"
      style={{ x, y }}
      initial={false}
      animate={{ opacity: pos ? 1 : 0 }}
      transition={{ duration: 0.14, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
}

export function Dot({ color }) {
  return <span className="eu-dot" style={{ background: color }} aria-hidden />;
}

/* ------------------------------ SegmentedControl --------------------------- */

/**
 * easyui SegmentedControl（移植自 easyui.site src/lib/chart-primitives.tsx，照源码改写）：
 * 胶囊分段选择器，滑块以 layoutId 弹簧滑动到当前项；radigroup 语义 + 键盘可达。
 * 岛红线：数据 props 进（value/options），事件出（onChange）。
 *
 * 用法：<SegmentedControl value="2000" onChange={fn} label="采集频率"
 *        options={[{ value: '2000', label: '2s' }, ...]} />
 */
export function SegmentedControl({ value, onChange, options = [], label }) {
  const id = useId();
  return (
    <div role="radiogroup" aria-label={label} className="eu-seg">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on}
            onClick={() => onChange && onChange(o.value)}
            className={cx("eu-seg-btn", focus, on ? "on" : "")}>
            {on && (
              <motion.span
                layoutId={id}
                className="eu-seg-thumb"
                transition={{ type: "spring", duration: 0.3, bounce: 0.15 }}
              />
            )}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
