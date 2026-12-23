import { scaleBand, scaleLinear } from "d3-scale";
import { line } from "d3-shape";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/* Charts follow docs/DESIGN.md: one axis, sample size in every tooltip, intervals where they exist,
   series in fixed palette order, text in text colors. */

export const SERIES = ["#24427a", "#c8352e", "#2f8f6f", "#d99a1e"];
const GRID = "#e2e6ec";
const MUTED = "#8c95a3";
const RED = "#c8352e";

type Tip = { x: number; y: number; body: ReactNode } | null;

export function useTip() {
  const [tip, setTip] = useState<Tip>(null);
  const show = (e: React.MouseEvent, body: ReactNode) => setTip({ x: e.clientX + 14, y: e.clientY + 14, body });
  const hide = () => setTip(null);
  const node = tip ? (
    <div className="tip" style={{ left: Math.min(tip.x, window.innerWidth - 290), top: tip.y }}>
      {tip.body}
    </div>
  ) : null;
  return { show, hide, node };
}

/** Chart width follows its container, so text renders at its real size instead of scaling with a viewBox. */
export function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(280, el.clientWidth - 20)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, w };
}

export interface DotRow {
  label: string;
  v: number;
  lo?: number | null;
  hi?: number | null;
  n: number;
  extra?: string;
}

/** Ranked dots with 95% intervals. Diverging rows color by sign around zero (above / below expected). */
export function DotInterval(props: {
  rows: DotRow[];
  fmt: (v: number) => string;
  nLabel: string;
  diverging?: boolean;
  reference?: { v: number; label: string };
}) {
  const { rows, fmt, nLabel, diverging, reference } = props;
  const tip = useTip();
  const { ref, w: W } = useWidth(760);
  const row = 24, pad = { l: Math.min(200, W * 0.36), r: 24, t: 22, b: 26 };
  const H = pad.t + pad.b + rows.length * row;
  const vals = rows.flatMap((r) => [r.v, r.lo ?? r.v, r.hi ?? r.v]).concat(reference ? [reference.v] : []).concat(diverging ? [0] : []);
  const ext = [Math.min(...vals), Math.max(...vals)];
  const padX = (ext[1] - ext[0]) * 0.06 || 1;
  const x = scaleLinear().domain([ext[0] - padX, ext[1] + padX]).range([pad.l, W - pad.r]).nice();
  const y = scaleBand().domain(rows.map((_, i) => String(i))).range([pad.t, H - pad.b]);
  return (
    <div className="chart" ref={ref}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Ranked chart with 95% intervals">
        {x.ticks(W < 560 ? 4 : 6).map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={pad.t - 6} y2={H - pad.b} stroke={GRID} />
            <text x={x(t)} y={H - 8} textAnchor="middle">{fmt(t)}</text>
          </g>
        ))}
        {reference && (
          <g>
            <line x1={x(reference.v)} x2={x(reference.v)} y1={pad.t - 10} y2={H - pad.b} stroke="#8c95a3" strokeDasharray="3 3" />
            <text x={x(reference.v)} y={pad.t - 12} textAnchor="middle">{reference.label}</text>
          </g>
        )}
        {rows.map((r, i) => {
          const cy = (y(String(i)) ?? 0) + y.bandwidth() / 2;
          // values that round to 0.0% read as on expected, so they are not drawn as below it
          const color = diverging ? (r.v > -0.0005 ? SERIES[0] : RED) : SERIES[0];
          const body = (
            <>
              <b>{r.label}</b>
              <br />
              {fmt(r.v)}
              {r.lo != null && r.hi != null && <><br />95% interval {fmt(r.lo)} to {fmt(r.hi)}</>}
              <br />n = {r.n.toLocaleString()} {nLabel}
              {r.extra && <><br />{r.extra}</>}
            </>
          );
          return (
            <g key={r.label} onMouseMove={(e) => tip.show(e, body)} onMouseLeave={tip.hide}>
              <rect x={0} y={cy - row / 2} width={W} height={row} fill="transparent" />
              <text x={pad.l - 10} y={cy + 4} textAnchor="end" className="label">{r.label}</text>
              {r.lo != null && r.hi != null && <line x1={x(r.lo)} x2={x(r.hi)} y1={cy} y2={cy} stroke={MUTED} strokeWidth={2} />}
              <circle cx={x(r.v)} cy={cy} r={5} fill={color} stroke="#ffffff" strokeWidth={2} />
            </g>
          );
        })}
      </svg>
      {tip.node}
    </div>
  );
}

export interface Series {
  name: string;
  color: string;
  points: { x: number; y: number | null; n?: number }[];
  dashed?: boolean;
}

/** Lines over a numeric x (weeks, probability bins). Legend always present for 2+ series. */
export function Lines(props: {
  series: Series[];
  xLabel: string;
  yFmt: (v: number) => string;
  xFmt?: (v: number) => string;
  xDomain?: [number, number];
  yDomain?: [number, number];
  diagonal?: boolean;
  height?: number;
}) {
  const { series, xLabel, yFmt, xFmt = String, diagonal } = props;
  const tip = useTip();
  const { ref, w: W } = useWidth(640);
  const H = props.height ?? 300, pad = { l: 48, r: 16, t: 12, b: 38 };
  const all = series.flatMap((s) => s.points.filter((p) => p.y != null));
  const xd = props.xDomain ?? [Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.x))];
  const yv = all.map((p) => p.y as number);
  const yd = props.yDomain ?? [Math.min(...yv), Math.max(...yv)];
  const x = scaleLinear().domain(xd).range([pad.l, W - pad.r]);
  const y = scaleLinear().domain(yd).range([H - pad.b, pad.t]).nice();
  const path = line<{ x: number; y: number | null }>().defined((p) => p.y != null).x((p) => x(p.x)).y((p) => y(p.y as number));
  return (
    <div className="chart" ref={ref}>
      {series.length > 1 && (
        <div className="legend">
          {series.map((s) => (
            <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>
          ))}
        </div>
      )}
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={series.map((s) => s.name).join(", ")}>
        {y.ticks(5).map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={GRID} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end">{yFmt(t)}</text>
          </g>
        ))}
        {x.ticks(Math.min(18, xd[1] - xd[0] + 1)).filter((t) => Number.isInteger(t) || xd[1] <= 1).map((t) => (
          <text key={t} x={x(t)} y={H - 20} textAnchor="middle">{xFmt(t)}</text>
        ))}
        <text x={(pad.l + W - pad.r) / 2} y={H - 3} textAnchor="middle">{xLabel}</text>
        {diagonal && <line x1={x(xd[0])} y1={y(xd[0])} x2={x(xd[1])} y2={y(xd[1])} stroke={MUTED} strokeDasharray="3 3" />}
        {series.map((s) => (
          <g key={s.name}>
            <path d={path(s.points) ?? ""} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dashed ? "4 4" : undefined} />
            {!s.dashed &&
              s.points.filter((p) => p.y != null).map((p) => (
                <circle
                  key={p.x}
                  cx={x(p.x)}
                  cy={y(p.y as number)}
                  r={4.5}
                  fill={s.color}
                  stroke="#ffffff"
                  strokeWidth={2}
                  onMouseMove={(e) =>
                    tip.show(e, <><b>{s.name}</b><br />{xLabel} {xFmt(p.x)}: {yFmt(p.y as number)}{p.n != null && <><br />n = {p.n.toLocaleString()}</>}</>)
                  }
                  onMouseLeave={tip.hide}
                />
              ))}
          </g>
        ))}
      </svg>
      {tip.node}
    </div>
  );
}

/** Horizontal bars, one per row, highlighted rows in series color and the rest muted. */
export function Bars(props: { rows: { label: string; v: number; n: number; color?: string }[]; fmt: (v: number) => string; nLabel: string }) {
  const tip = useTip();
  const { rows, fmt, nLabel } = props;
  const { ref, w: W } = useWidth(420);
  const row = 19, pad = { l: 44, r: 52, t: 4, b: 4 };
  const H = pad.t + pad.b + rows.length * row;
  const x = scaleLinear().domain([0, Math.max(...rows.map((r) => r.v))]).range([pad.l, W - pad.r]);
  return (
    <div className="chart" ref={ref}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Bar chart">
        {rows.map((r, i) => {
          const yy = pad.t + i * row;
          return (
            <g key={r.label} onMouseMove={(e) => tip.show(e, <><b>{r.label}</b><br />{fmt(r.v)}<br />n = {r.n.toLocaleString()} {nLabel}</>)} onMouseLeave={tip.hide}>
              <text x={pad.l - 8} y={yy + row / 2 + 4} textAnchor="end" className="label">{r.label}</text>
              <rect x={pad.l} y={yy + 2} width={Math.max(1, x(r.v) - pad.l)} height={row - 4} rx={3} fill={r.color ?? "#c9d1dd"} />
              <text x={x(r.v) + 6} y={yy + row / 2 + 4}>{fmt(r.v)}</text>
            </g>
          );
        })}
      </svg>
      {tip.node}
    </div>
  );
}
