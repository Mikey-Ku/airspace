import { useMemo, useState } from "react";
import { Lines, SERIES } from "../charts/charts";
import { useData } from "../lib/data";
import { num, pct, signedPct } from "../lib/format";
import { n } from "../lib/season";
import type { Row, Season } from "../lib/types";
import { Tile } from "./Season";

type Cols = Record<string, (number | string | boolean | null)[]>;

const ROLES = {
  Quarterback: { table: "qb_season", idCol: "passer_id", nCol: "dropbacks", metric: "cp_gap", label: "Completion over expected" },
  Receiver: { table: "receiver_season", idCol: "target_id", nCol: "targets", metric: "separation_at_throw", label: "Separation at the throw (yd)" },
  Defender: { table: "defender_season", idCol: "nearest_defender_id", nCol: "times_nearest_at_arrival", metric: "separation_at_arrival", label: "Separation allowed at arrival (yd)" },
} as const;
type Role = keyof typeof ROLES;

export function Players() {
  const { data: s } = useData<Season>("season.json");
  const { data: cols, error } = useData<Cols>("plays.json");
  const [role, setRole] = useState<Role>("Receiver");
  const [query, setQuery] = useState("");
  const [pid, setPid] = useState<number | null>(null);
  const cfg = ROLES[role];
  const people = useMemo(
    () => (s ? [...s[cfg.table]].filter((r) => Number(r[cfg.nCol]) >= 10).sort((a, b) => Number(b[cfg.nCol]) - Number(a[cfg.nCol])) : []),
    [s, cfg],
  );
  const shown = people.filter((r) => String(r.player_name).toLowerCase().includes(query.toLowerCase())).slice(0, 60);
  const who = people.find((r) => Number(r.nfl_id) === pid) ?? people[0];

  const plays = useMemo(() => {
    if (!cols || !who) return [];
    const ids = cols[cfg.idCol];
    const out: Row[] = [];
    for (let i = 0; i < ids.length; i++) {
      if (Number(ids[i]) !== Number(who.nfl_id)) continue;
      const r: Row = {};
      for (const k of Object.keys(cols)) r[k] = cols[k][i];
      out.push(r);
    }
    return out;
  }, [cols, who, cfg]);

  const weekly = useMemo(() => {
    if (!cols) return { me: [], league: [] };
    const metric = (r: Row) => (cfg.metric === "cp_gap" ? (r.complete ? 1 : 0) - Number(r.cp_at_throw) : n(r, cfg.metric));
    const agg = (rows: Row[]) => {
      const m = new Map<number, { s: number; c: number }>();
      for (const r of rows) {
        const v = metric(r);
        if (v == null || Number.isNaN(v)) continue;
        const e = m.get(Number(r.week)) ?? { s: 0, c: 0 };
        e.s += v;
        e.c += 1;
        m.set(Number(r.week), e);
      }
      // every week 1-18, null where there were no plays, so a bye breaks the line instead of bridging it
      return Array.from({ length: 18 }, (_, i) => {
        const e = m.get(i + 1);
        return { x: i + 1, y: e ? e.s / e.c : null, n: e?.c ?? 0 };
      });
    };
    const league: Row[] = [];
    const weeks = cols.week;
    for (let i = 0; i < weeks.length; i++) {
      const r: Row = { week: weeks[i], complete: cols.complete[i], cp_at_throw: cols.cp_at_throw[i] };
      if (cfg.metric !== "cp_gap") r[cfg.metric] = cols[cfg.metric][i];
      league.push(r);
    }
    return { me: agg(plays), league: agg(league) };
  }, [cols, plays, cfg]);

  if (error) return <div className="empty">{error}</div>;
  if (!s || !who) return null;
  const tiles: [string, string, string?][] =
    role === "Quarterback"
      ? [["Dropbacks", String(who.dropbacks)], ["Time to throw", `${num(n(who, "time_to_throw"), 2)} s`], ["Tight-window rate", pct(n(who, "tight_window_rate"), 1)], ["Air yards", num(n(who, "air_yards"))], ["Completion over expected", signedPct(n(who, "cpoe")), `95%: ${signedPct(n(who, "cpoe_low"))} to ${signedPct(n(who, "cpoe_high"))}`]]
      : role === "Receiver"
        ? [["Targets", String(who.targets)], ["Separation at throw", `${num(n(who, "separation_at_throw"), 2)} yd`], ["Separation at arrival", `${num(n(who, "separation_at_arrival"), 2)} yd`], ["Catch rate", pct(n(who, "catch_rate"), 1), `expected ${pct(n(who, "expected_catch_rate"), 1)}`], ["Catch over expected", signedPct(n(who, "catch_over_expected")), `95%: ${signedPct(n(who, "catch_over_expected_low"))} to ${signedPct(n(who, "catch_over_expected_high"))}`]]
        : [["Targets as nearest", String(who.times_nearest_at_arrival)], ["Separation allowed", `${num(n(who, "separation_allowed"), 2)} yd`], ["Closing speed", `${num(n(who, "closing_speed"), 2)} yd/s`], ["Completion allowed", pct(n(who, "completion_allowed"), 1), `expected ${pct(n(who, "expected_completion_allowed"), 1)}`], ["Catch over exp. allowed", signedPct(n(who, "catch_over_expected_allowed"))]];
  const fmt = cfg.metric === "cp_gap" ? (v: number) => signedPct(v, 0) : (v: number) => v.toFixed(1);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{String(who.player_name)} <span style={{ color: "var(--ink-3)", fontWeight: 500 }}>{String(who.team)}{who.position ? ` ${who.position}` : ""}</span></h1>
          <p>Every tracked play this season, week by week against the league.</p>
        </div>
      </div>
      <div className="gc" style={{ gridTemplateColumns: "280px minmax(0, 1fr)" }}>
        <section className="panel">
          <div className="filters" style={{ padding: 10, margin: 0 }}>
            <div className="seg" role="group" aria-label="Role">
              {(Object.keys(ROLES) as Role[]).map((r) => (
                <button key={r} className="btn" aria-pressed={r === role} onClick={() => { setRole(r); setPid(null); }}>{r === "Quarterback" ? "QB" : r}</button>
              ))}
            </div>
            <label className="field-ctl" style={{ width: "100%" }}>
              Find a player
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name" style={{ width: "100%" }} />
            </label>
          </div>
          <ul className="list" style={{ maxHeight: 620 }}>
            {shown.map((r) => (
              <li key={String(r.nfl_id)}>
                <button aria-current={Number(r.nfl_id) === Number(who.nfl_id)} onClick={() => setPid(Number(r.nfl_id))}>
                  <span className="t">{String(r.player_name)}</span>
                  <span className="s">{String(r.team)}{r.position ? ` ${r.position}` : ""}, {String(r[cfg.nCol])} plays</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <div style={{ minWidth: 0 }}>
          <div className="tiles">
            {tiles.map(([k, v, sub]) => <Tile key={k} k={k} v={v} sub={sub} />)}
          </div>
          <section className="panel" style={{ marginBottom: 10 }}>
            <h3>{cfg.label}, week by week <small>hover a week for its number of plays</small></h3>
            <Lines
              series={[
                { name: String(who.player_name), color: SERIES[0], points: weekly.me },
                { name: "League", color: "#5f7687", points: weekly.league, dashed: true },
              ]}
              xLabel="week"
              xDomain={[1, 18]}
              yFmt={fmt}
              height={260}
            />
          </section>
          <section className="panel">
            <h3>Plays <small>{plays.length} tracked</small></h3>
            <div className="scroll">
              <table className="data">
                <thead>
                  <tr><th className="l">Week</th><th className="l">Matchup</th><th>Sep. throw</th><th>Sep. arrival</th><th>Air yds</th><th>Comp. prob.</th><th>Result</th><th className="l">Coverage</th></tr>
                </thead>
                <tbody>
                  {plays.map((r) => (
                    <tr key={`${r.game_id}-${r.play_id}`}>
                      <td className="l">{String(r.week)}</td>
                      <td className="l">{String(r.offense)} vs {String(r.defense)}</td>
                      <td>{num(n(r, "separation_at_throw"))}</td>
                      <td>{num(n(r, "separation_at_arrival"))}</td>
                      <td>{num(n(r, "air_yards"), 0)}</td>
                      <td>{pct(n(r, "cp_at_throw"))}</td>
                      <td>{r.complete ? "Caught" : "Incomplete"}</td>
                      <td className="l">{r.man_zone ? String(r.man_zone) : "n/a"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
