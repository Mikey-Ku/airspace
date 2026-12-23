import { useMemo, useState } from "react";
import { DotInterval } from "../charts/charts";
import { useData } from "../lib/data";
import { num, pct, signedPct } from "../lib/format";
import { n, weighted } from "../lib/season";
import type { Row, Season } from "../lib/types";

type Fmt = (v: number) => string;
interface Metric { label: string; col: string; fmt: Fmt; diverging?: boolean; lowFirst?: boolean }
interface Board { table: string; n: string; nLabel: string; min: number; positions?: Record<string, string[]>; metrics: Metric[]; columns: [string, string, Fmt][] }

const yd: Fmt = (v) => `${v.toFixed(2)} yd`;
const BOARDS: Record<string, Board> = {
  Quarterbacks: {
    table: "qb_season", n: "dropbacks", nLabel: "dropbacks", min: 200,
    metrics: [
      { label: "Completion over expected, at the throw", col: "cpoe", fmt: (v) => signedPct(v), diverging: true },
      { label: "Time to throw", col: "time_to_throw", fmt: (v) => `${v.toFixed(2)} s`, lowFirst: true },
      { label: "Air yards per attempt", col: "air_yards", fmt: (v) => v.toFixed(1) },
    ],
    columns: [
      ["dropbacks", "Dropbacks", (v) => String(v)], ["cpoe", "CPOE", (v) => signedPct(v)], ["nflverse_cpoe", "nflverse CPOE", (v) => signedPct(v)],
      ["time_to_throw", "Time to throw", (v) => num(v, 2)], ["air_yards", "Air yds", (v) => num(v)], ["tight_window_rate", "Tight window", (v) => pct(v, 1)],
      ["completion_rate", "Comp.", (v) => pct(v, 1)], ["expected_completion_rate", "Expected", (v) => pct(v, 1)],
    ],
  },
  Receivers: {
    table: "receiver_season", n: "targets", nLabel: "targets", min: 50,
    positions: { WR: ["WR"], TE: ["TE"], RB: ["RB", "FB"] },
    metrics: [
      { label: "Catch over expected, at arrival", col: "catch_over_expected", fmt: (v) => signedPct(v), diverging: true },
      { label: "Separation at the throw", col: "separation_at_throw", fmt: yd },
      { label: "Separation at arrival", col: "separation_at_arrival", fmt: yd },
    ],
    columns: [
      ["targets", "Targets", (v) => String(v)], ["separation_at_throw", "Sep. throw", (v) => num(v, 2)], ["separation_at_arrival", "Sep. arrival", (v) => num(v, 2)],
      ["tight_window_share", "Tight window", (v) => pct(v, 1)], ["catch_rate", "Catch", (v) => pct(v, 1)], ["expected_catch_rate", "Expected", (v) => pct(v, 1)],
      ["catch_over_expected", "Over exp.", (v) => signedPct(v)], ["air_yards", "Air yds", (v) => num(v)],
    ],
  },
  Defenders: {
    table: "defender_season", n: "times_nearest_at_arrival", nLabel: "targets as nearest defender", min: 30,
    positions: { CB: ["CB"], S: ["FS", "SS", "S"], LB: ["ILB", "MLB", "OLB", "LB"] },
    metrics: [
      { label: "Catch over expected allowed", col: "catch_over_expected_allowed", fmt: (v) => signedPct(v), diverging: true, lowFirst: true },
      { label: "Separation allowed at arrival", col: "separation_allowed", fmt: yd, lowFirst: true },
      { label: "Closing speed", col: "closing_speed", fmt: (v) => `${v.toFixed(2)} yd/s` },
    ],
    columns: [
      ["times_nearest_at_arrival", "Targets", (v) => String(v)], ["separation_allowed", "Sep. allowed", (v) => num(v, 2)],
      ["contested_throws", "Contested", (v) => String(v)], ["closing_speed", "Closing", (v) => num(v, 2)],
      ["completion_allowed", "Comp. allowed", (v) => pct(v, 1)], ["expected_completion_allowed", "Expected", (v) => pct(v, 1)],
      ["catch_over_expected_allowed", "Over exp.", (v) => signedPct(v)],
    ],
  },
};

export function Leaderboards() {
  const { data: s, error } = useData<Season>("season.json");
  const [group, setGroup] = useState("Quarterbacks");
  const [mi, setMi] = useState(0);
  const [minN, setMinN] = useState<number | null>(null);
  const [pos, setPos] = useState<string | null>(null);
  const [team, setTeam] = useState("");
  const [sort, setSort] = useState<{ col: string; desc: boolean } | null>(null);
  const b = BOARDS[group];
  const m = b.metrics[Math.min(mi, b.metrics.length - 1)];
  const min = minN ?? b.min;
  const all = useMemo(() => (s ? s[b.table] : []), [s, b.table]);
  const rows = all.filter(
    (r) =>
      Number(r[b.n]) >= min &&
      r[m.col] != null &&
      (!team || r.team === team) &&
      (!pos || !b.positions || b.positions[pos].includes(String(r.position))),
  );
  const ranked = [...rows].sort((a, c) => (m.lowFirst ? n(a, m.col)! - n(c, m.col)! : n(c, m.col)! - n(a, m.col)!));
  const league = weighted(all, m.col, b.n);
  const tableRows = sort ? [...rows].sort((a, c) => (sort.desc ? 1 : -1) * ((n(c, sort.col) ?? -1e9) - (n(a, sort.col) ?? -1e9))) : ranked;
  if (error) return <div className="empty">{error}</div>;
  if (!s) return null;
  const maxN = Math.max(...all.map((r) => Number(r[b.n])));
  const teams = [...new Set(all.map((r) => String(r.team)))].sort();
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Leaderboards</h1>
          <p>Ranked with 95% intervals. Where intervals overlap, the order between those players is not settled.</p>
        </div>
      </div>
      <div className="filters">
        <div className="seg" role="group" aria-label="Group">
          {Object.keys(BOARDS).map((g) => (
            <button key={g} className="btn" aria-pressed={g === group} onClick={() => { setGroup(g); setMi(0); setMinN(null); setPos(null); setSort(null); }}>{g}</button>
          ))}
        </div>
        <label className="field-ctl">
          Metric
          <select value={mi} onChange={(e) => { setMi(Number(e.target.value)); setSort(null); }}>
            {b.metrics.map((x, i) => <option key={x.col} value={i}>{x.label}</option>)}
          </select>
        </label>
        <label className="field-ctl">
          Minimum {b.nLabel}: {min}
          <input type="range" min={1} max={maxN} value={min} onChange={(e) => setMinN(Number(e.target.value))} />
        </label>
        <label className="field-ctl">
          Team
          <select value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">All teams</option>
            {teams.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        {b.positions && (
          <div className="seg" role="group" aria-label="Position">
            <button className="btn" aria-pressed={pos == null} onClick={() => setPos(null)}>All</button>
            {Object.keys(b.positions).map((p) => <button key={p} className="btn" aria-pressed={pos === p} onClick={() => setPos(p)}>{p}</button>)}
          </div>
        )}
      </div>
      {ranked.length === 0 ? (
        <div className="empty">No players meet these filters. Lower the minimum or clear the team.</div>
      ) : (
        <div className="grid2" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.2fr)" }}>
          <section className="panel">
            <h3>{m.label} <small>top {Math.min(20, ranked.length)} of {ranked.length}, at least {min} {b.nLabel}</small></h3>
            <DotInterval
              rows={ranked.slice(0, 20).map((r) => ({
                label: `${r.player_name}  ${r.team}`,
                v: n(r, m.col)!,
                lo: n(r, `${m.col}_low`),
                hi: n(r, `${m.col}_high`),
                n: Number(r[b.n]),
              }))}
              fmt={m.fmt}
              nLabel={b.nLabel}
              diverging={m.diverging}
              reference={league != null ? { v: league, label: "league" } : undefined}
            />
            <p className="note" style={{ padding: "0 12px 10px" }}>
              League line weighted by {b.nLabel}.{m.diverging ? " Blue is above expected, red below." : ""}
            </p>
          </section>
          <section className="panel">
            <h3>All {ranked.length} players <small>click a column to sort</small></h3>
            <div className="scroll" style={{ maxHeight: 640 }}>
              <table className="data">
                <thead>
                  <tr>
                    <th className="l">Player</th>
                    <th className="l">Team</th>
                    {b.columns.map(([c, label]) => (
                      <th key={c} onClick={() => setSort({ col: c, desc: sort?.col === c ? !sort.desc : true })} aria-sort={sort?.col === c ? (sort.desc ? "descending" : "ascending") : undefined}>
                        {label}{sort?.col === c ? (sort.desc ? " ▾" : " ▴") : ""}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tableRows.map((r: Row) => (
                    <tr key={String(r.nfl_id)}>
                      <td>{r.player_name}</td>
                      <td className="l">{r.team}{r.position ? ` ${r.position}` : ""}</td>
                      {b.columns.map(([c, , f]) => <td key={c}>{r[c] == null ? "n/a" : f(Number(r[c]))}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {group === "Quarterbacks" && (
              <p className="note" style={{ padding: "8px 12px 10px" }}>
                nflverse CPOE averages {signedPct(weighted(all, "nflverse_cpoe", b.n))} across these quarterbacks and ours averages{" "}
                {signedPct(weighted(all, "cpoe", b.n))}, so compare players within a column, not across the two.
              </p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
