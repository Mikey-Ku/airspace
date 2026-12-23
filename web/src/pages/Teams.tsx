import { useState } from "react";
import { Bars, Lines, SERIES } from "../charts/charts";
import { useData } from "../lib/data";
import { pct, signedPct } from "../lib/format";
import { n, weighted } from "../lib/season";
import type { Season } from "../lib/types";

type Fmt = (v: number) => string;
const two: Fmt = (v) => v.toFixed(2);
const METRICS: Record<"Offense" | "Defense", { label: string; col: string; fmt: Fmt }[]> = {
  Offense: [
    { label: "Time to throw (s)", col: "time_to_throw", fmt: two },
    { label: "Separation at the throw (yd)", col: "separation_at_throw", fmt: two },
    { label: "Air yards", col: "air_yards", fmt: (v) => v.toFixed(1) },
    { label: "Completion over expected", col: "cpoe", fmt: (v) => signedPct(v) },
    { label: "Man coverage faced", col: "man_rate_faced", fmt: (v) => pct(v) },
  ],
  Defense: [
    { label: "Man coverage rate", col: "man_rate", fmt: (v) => pct(v) },
    { label: "Separation allowed at the throw (yd)", col: "separation_allowed_at_throw", fmt: two },
    { label: "Separation allowed at arrival (yd)", col: "separation_allowed_at_arrival", fmt: two },
    { label: "Closing speed (yd/s)", col: "closing_speed", fmt: two },
    { label: "Catch over expected allowed", col: "catch_over_expected_allowed", fmt: (v) => signedPct(v) },
  ],
};

export function Teams() {
  const { data: s, error } = useData<Season>("season.json");
  const [side, setSide] = useState<"Offense" | "Defense">("Defense");
  const [mi, setMi] = useState(0);
  const [picked, setPicked] = useState<string[] | null>(null);
  if (error) return <div className="empty">{error}</div>;
  if (!s) return null;
  const m = METRICS[side][mi];
  const rows = s[side === "Offense" ? "team_week_offense" : "team_week_defense"];
  const teams = [...new Set(rows.map((r) => String(r.team)))].sort();
  const season = teams
    .map((t) => {
      const tr = rows.filter((r) => r.team === t);
      return { label: t, v: weighted(tr, m.col, "plays") ?? 0, n: tr.reduce((a, r) => a + Number(r.plays), 0) };
    })
    .sort((a, b) => b.v - a.v);
  // default: highest vs lowest on this metric; colors follow the pick order and stay with the team
  const chosen = picked ?? [season[0].label, season[season.length - 1].label];
  const color = (t: string) => SERIES[chosen.indexOf(t)];
  const toggle = (t: string) => {
    const cur = picked ?? chosen;
    setPicked(cur.includes(t) ? cur.filter((x) => x !== t) : cur.length >= 4 ? cur : [...cur, t]);
  };
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Teams</h1>
          <p>Pick up to four teams. Opens on the highest and lowest team for the metric. Weekly points show the plays behind them.</p>
        </div>
      </div>
      <div className="filters">
        <div className="seg" role="group" aria-label="Side">
          {(["Offense", "Defense"] as const).map((x) => (
            <button key={x} className="btn" aria-pressed={x === side} onClick={() => { setSide(x); setMi(0); setPicked(null); }}>{x}</button>
          ))}
        </div>
        <label className="field-ctl">
          Metric
          <select value={mi} onChange={(e) => { setMi(Number(e.target.value)); setPicked(null); }}>
            {METRICS[side].map((x, i) => <option key={x.col} value={i}>{x.label}</option>)}
          </select>
        </label>
        <div className="seg" role="group" aria-label="Teams" style={{ flexWrap: "wrap" }}>
          {teams.map((t) => (
            <button key={t} className="btn" aria-pressed={chosen.includes(t)} onClick={() => toggle(t)} style={chosen.includes(t) ? { background: color(t), borderColor: color(t) } : undefined}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <div className="grid2" style={{ gridTemplateColumns: "minmax(0, 1.5fr) minmax(0, 1fr)" }}>
        <section className="panel">
          <h3>{m.label}, week by week <small>hover a week for its number of plays</small></h3>
          <Lines
            series={chosen.map((t) => ({
              name: t,
              color: color(t),
              points: Array.from({ length: 18 }, (_, i) => {
                const r = rows.find((x) => x.team === t && Number(x.week) === i + 1);
                return { x: i + 1, y: r ? n(r, m.col) : null, n: r ? Number(r.plays) : 0 };
              }),
            }))}
            xLabel="week"
            xDomain={[1, 18]}
            yFmt={m.fmt}
            height={340}
          />
        </section>
        <section className="panel">
          <h3>Season, all {teams.length} teams <small>weighted by plays</small></h3>
          <Bars rows={season.map((r) => ({ ...r, color: chosen.includes(r.label) ? color(r.label) : undefined }))} fmt={m.fmt} nLabel="plays" />
        </section>
      </div>
      <p className="note">Rates are per tracked pass play. The tracking covers 77% of 2023 pass attempts, so these are not season totals.</p>
    </>
  );
}
