import { area, curveMonotoneX, line } from "d3-shape";
import { scaleLinear } from "d3-scale";
import { useMemo } from "react";
import { boxScore, trackingLeaders } from "../lib/boxscore";
import { AWAY, HOME, PLAY_TYPE, downDistance, num, pct, quarter, signedPct, coverageName, routeName } from "../lib/format";
import { mostOpen, nearestDefender, target } from "../lib/geometry";
import type { FeedRow, Game, GameMeta, Play, Season } from "../lib/types";

/* ---------------- scorebug ---------------- */

export function Scorebug(props: {
  meta: GameMeta; home: number; away: number; row?: FeedRow; playing: boolean; finished: boolean;
}) {
  const { meta, home, away, row } = props;
  const dd = row ? downDistance(row.down, row.ydstogo) : null;
  return (
    <div className="bug" role="status" aria-label={`${meta.away} ${away}, ${meta.home} ${home}`}>
      <div className={`team ${row?.posteam === meta.away ? "has-ball" : ""}`}>
        <span className="chip" style={{ background: AWAY }} />
        <span className="abbr">{meta.away}</span>
        <span className="ball" title="Possession" />
        <span className="score">{away}</span>
      </div>
      <div className={`team ${row?.posteam === meta.home ? "has-ball" : ""}`}>
        <span className="chip" style={{ background: HOME }} />
        <span className="abbr">{meta.home}</span>
        <span className="ball" title="Possession" />
        <span className="score">{home}</span>
      </div>
      <div className="clock">
        <span>{props.finished ? "Final" : row ? quarter(row.qtr) : ""}</span>
        <span>{props.finished ? "" : row?.time}</span>
      </div>
      <div className={`dd ${dd ? "" : "empty"}`}>{dd ?? (row ? PLAY_TYPE[row.play_type] ?? row.play_type : "")}</div>
      <div className="tag">
        <i />
        2023 week {meta.week} replay
      </div>
    </div>
  );
}

/* ---------------- live stat panel ---------------- */

function Sparkline({ cp, upto }: { cp: (number | null)[]; upto: number }) {
  const W = 300, H = 74, pad = { l: 32, r: 8, t: 8, b: 16 };
  const x = scaleLinear().domain([0, Math.max(1, cp.length - 1)]).range([pad.l, W - pad.r]);
  const y = scaleLinear().domain([0, 1]).range([H - pad.b, pad.t]);
  const pts = cp.slice(0, upto + 1).map((v, i) => [i, v] as const).filter((d): d is readonly [number, number] => d[1] != null);
  const path = line<readonly [number, number]>().x((d) => x(d[0])).y((d) => y(d[1])).curve(curveMonotoneX)(pts) ?? "";
  const lastPt = pts[pts.length - 1];
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Completion probability through the flight">
      {[0, 0.5, 1].map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="#1f3444" />
          <text x={pad.l - 5} y={y(v) + 3.5} textAnchor="end">{v * 100}%</text>
        </g>
      ))}
      <text x={pad.l} y={H - 3}>throw</text>
      <text x={W - pad.r} y={H - 3} textAnchor="end">arrival</text>
      <path d={path} fill="none" stroke="#00a888" strokeWidth={2} />
      {lastPt && <circle cx={x(lastPt[0])} cy={y(lastPt[1])} r={4} fill="#00a888" stroke="#0e1a22" strokeWidth={2} />}
    </svg>
  );
}

export function LivePanel({ row, play, frame, holding }: { row?: FeedRow; play?: Play; frame: number; holding: boolean }) {
  if (!play) {
    if (!row) return null;
    return (
      <section className="panel" aria-label="This play">
        <h3>
          This play <small>no tracking for this play</small>
        </h3>
        <div className="stats">
          <Stat k="Type" v={PLAY_TYPE[row.play_type] ?? row.play_type} />
          <Stat k="Yards" v={row.yards_gained == null ? "n/a" : String(row.yards_gained)} />
          <Stat k="Expected points added" v={row.epa == null ? "n/a" : (row.epa >= 0 ? "+" : "") + row.epa.toFixed(2)} sub="nflverse" />
          <Stat k="Home win probability" v={pct(row.home_wp)} sub="nflverse, before the snap" />
        </div>
      </section>
    );
  }
  const s = play.summary;
  const thrown = frame > play.n_pre;
  const i = Math.max(0, Math.min(play.live.cp.length - 1, frame - play.n_pre));
  const cpNow = thrown ? play.live.cp[i] : null;
  const tgtNow = target(play);
  const nearNow = thrown && tgtNow ? nearestDefender(play, tgtNow, frame) : null;
  const sepNow = thrown ? nearNow?.yards ?? play.live.sep[i] : null;
  const open = !thrown ? mostOpen(play, frame, play.los) : null;
  const tgt = target(play);
  const result = s.interception ? "Intercepted" : s.complete ? "Complete" : "Incomplete";
  return (
    <section className="panel" aria-label="This play" aria-live="off">
      <h3>
        This play <small>{s.passer_name} to {tgt?.name ?? s.target_name}</small>
      </h3>
      <div className="stats">
        <Stat
          k={thrown ? "Time to throw" : "Since the snap"}
          v={thrown ? num(s.time_to_throw) : num((frame - 1) / 10)}
          unit="s"
          sub={s.pressure ? "under pressure" : s.pass_rushers ? `${s.pass_rushers} rushers` : ""}
        />
        <Stat
          k={thrown ? "Separation now" : "Most open receiver"}
          v={thrown ? num(sepNow) : open ? num(open.yards) : "n/a"}
          unit="yd"
          sub={thrown ? (nearNow ? `nearest now: ${nearNow.player.name}` : "no defender tracked nearby") : open?.player.name ?? ""}
        />
        <Stat
          k="Completion probability"
          v={thrown ? pct(cpNow) : ""}
          pending={thrown ? undefined : "after the throw"}
          sub={thrown ? `live model, ${pct(play.live.cp[0])} at the throw` : ""}
        />
        <Stat k="Air yards" v={thrown ? num(s.air_yards, 0) : ""} pending={thrown ? undefined : "after the throw"} sub={thrown ? routeName(s.route) : ""} />
        <Stat
          k="Closing speed"
          v={holding ? (s.closing_speed != null ? num(s.closing_speed) : "n/a") : ""}
          pending={holding ? undefined : "at the catch point"}
          unit={holding && s.closing_speed != null ? "yd/s" : undefined}
          sub={holding ? (s.closing_speed == null ? "not a contested throw" : "gap closed while in the air") : ""}
        />
        <Stat
          k="Result"
          v={holding ? result : ""}
          pending={holding ? undefined : "at the catch point"}
          sub={holding ? `over expected ${signedPct((s.complete ? 1 : 0) - s.cp_at_throw)}` : coverageName(s.coverage) + (s.man_zone ? ` (${s.man_zone})` : "")}
        />
        <div className="stat wide">
          <div className="k">Completion probability, live from the throw to the catch point</div>
          <Sparkline cp={play.live.cp} upto={thrown ? i : -1} />
        </div>
      </div>
    </section>
  );
}

/** One tile. `pending` names the moment the value appears (it is not missing, it has not happened yet). */
function Stat({ k, v, unit, sub, pending }: { k: string; v: string; unit?: string; sub?: string; pending?: string }) {
  return (
    <div className="stat">
      <div className="k">{k}</div>
      <div className="v">
        {pending ? <span className="wait">{pending}</span> : v}
        {!pending && unit && v !== "n/a" && <small>{unit}</small>}
      </div>
      <div className="sub" title={sub}>{sub}</div>
    </div>
  );
}

/* ---------------- win probability ---------------- */

export function WinProb({ game, index }: { game: Game; index: number }) {
  const W = 560, H = 190, pad = { l: 34, r: 10, t: 12, b: 18 };
  const x = scaleLinear().domain([0, game.feed.length - 1]).range([pad.l, W - pad.r]);
  const y = scaleLinear().domain([0, 1]).range([H - pad.b, pad.t]);
  const pts = game.feed.slice(0, index + 1).map((r, i) => [i, r.home_wp ?? 0.5] as [number, number]);
  const above = area<[number, number]>().x((d) => x(d[0])).y0(y(0.5)).y1((d) => y(Math.max(0.5, d[1])))(pts) ?? "";
  const below = area<[number, number]>().x((d) => x(d[0])).y0(y(0.5)).y1((d) => y(Math.min(0.5, d[1])))(pts) ?? "";
  const ln = line<[number, number]>().x((d) => x(d[0])).y((d) => y(d[1]))(pts) ?? "";
  const qStarts = [2, 3, 4].map((q) => game.feed.findIndex((r) => r.qtr >= q)).filter((i) => i > 0);
  const now = pts[pts.length - 1];
  const homeWp = now?.[1] ?? 0.5;
  const lead = homeWp >= 0.5 ? `${game.meta.home} ${pct(homeWp)}` : `${game.meta.away} ${pct(1 - homeWp)}`;
  return (
    <section className="panel">
      <h3>
        Win probability <small>{lead}, nflverse model</small>
      </h3>
      <div className="chart">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Win probability, ${lead}`}>
          {qStarts.map((i, k) => (
            <g key={i}>
              <line x1={x(i)} x2={x(i)} y1={pad.t} y2={H - pad.b} stroke="#1f3444" />
              <text x={x(i) + 4} y={H - 4}>Q{k + 2}</text>
            </g>
          ))}
          <line x1={pad.l} x2={W - pad.r} y1={y(0.5)} y2={y(0.5)} stroke="#2c4557" strokeDasharray="3 3" />
          <text x={pad.l - 6} y={y(0.92)} textAnchor="end" fill={HOME}>{game.meta.home}</text>
          <text x={pad.l - 6} y={y(0.08) + 4} textAnchor="end">{game.meta.away}</text>
          <defs>
            <clipPath id="wp-above"><rect x={0} y={0} width={W} height={y(0.5)} /></clipPath>
            <clipPath id="wp-below"><rect x={0} y={y(0.5)} width={W} height={H} /></clipPath>
          </defs>
          <path d={above} fill={HOME} opacity={0.16} />
          <path d={below} fill={AWAY} opacity={0.16} />
          <path d={ln} fill="none" stroke={HOME} strokeWidth={2} clipPath="url(#wp-above)" />
          <path d={ln} fill="none" stroke={AWAY} strokeWidth={2} clipPath="url(#wp-below)" />
          {now && <circle cx={x(now[0])} cy={y(now[1])} r={4} fill="#eaf0f4" stroke="#0e1a22" strokeWidth={2} />}
        </svg>
      </div>
    </section>
  );
}

/* ---------------- feed ---------------- */

export function Feed({ game, index, onJump }: { game: Game; index: number; onJump: (i: number) => void }) {
  const rows = game.feed.slice(Math.max(0, index - 30), index + 1).map((r, k, arr) => ({ r, i: index - (arr.length - 1 - k) })).reverse();
  return (
    <section className="panel">
      <h3>
        Play by play <small>{index + 1} of {game.feed.length}</small>
      </h3>
      <ol className="feed">
        {rows.map(({ r, i }) => {
          const dd = downDistance(r.down, r.ydstogo);
          const big = Math.abs(r.epa ?? 0) >= 2.5 || (r.touchdown ?? 0) === 1;
          return (
            <li key={i} className={`${i === index ? "now" : ""} ${big ? "big" : ""}`}>
              <button className="when" onClick={() => onJump(i)} style={{ background: "none", border: 0, padding: 0, textAlign: "left", cursor: "pointer" }}>
                <b>{quarter(r.qtr)} {r.time}</b>
                {r.posteam ?? ""}
              </button>
              <div className="what">
                <span className="head">
                  {dd ? `${dd}, ${r.yrdln ?? ""}` : PLAY_TYPE[r.play_type] ?? r.play_type}
                  {r.tracked && <span className="mark">tracked</span>}
                </span>
                <div>{r.desc}</div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/* ---------------- box score ---------------- */

export function Box({ game, index }: { game: Game; index: number }) {
  const b = useMemo(() => boxScore(game, index), [game, index]);
  const sep = useMemo(() => trackingLeaders(game, index), [game, index]);
  const color = (t: string) => (t === game.meta.home ? HOME : AWAY);
  const Tm = ({ t }: { t: string }) => <span className="tm" style={{ background: color(t) }} />;
  const teams = [game.meta.away, game.meta.home];
  return (
    <section className="panel">
      <h3>
        Box score <small>builds as the game plays</small>
      </h3>
      <BoxTable head={["Team", "Plays", "Yards", "Pass", "Rush"]}>
        {teams.map((t) => (
          <tr key={t}>
            <td><Tm t={t} />{t}</td><td>{b.teams[t].plays}</td><td>{b.teams[t].yards}</td><td>{b.teams[t].passYds}</td><td>{b.teams[t].rushYds}</td>
          </tr>
        ))}
      </BoxTable>
      <BoxTable head={["Passing", "C/Att", "Yds", "TD", "Int"]}>
        {b.passing.slice(0, 3).map((p) => (
          <tr key={p.name}><td><Tm t={p.team} />{p.name}</td><td>{p.cmp}/{p.att}</td><td>{p.yds}</td><td>{p.td}</td><td>{p.int}</td></tr>
        ))}
      </BoxTable>
      <BoxTable head={["Receiving", "Rec/Tgt", "Yds", "TD"]}>
        {b.receiving.slice(0, 5).map((p) => (
          <tr key={p.name}><td><Tm t={p.team} />{p.name}</td><td>{p.rec}/{p.tgt}</td><td>{p.yds}</td><td>{p.td}</td></tr>
        ))}
      </BoxTable>
      <BoxTable head={["Rushing", "Car", "Yds", "TD"]}>
        {b.rushing.slice(0, 4).map((p) => (
          <tr key={p.name}><td><Tm t={p.team} />{p.name}</td><td>{p.att}</td><td>{p.yds}</td><td>{p.td}</td></tr>
        ))}
      </BoxTable>
      <BoxTable head={["Separation, tracked targets", "Tgt", "At throw", "Arrival", "Caught"]}>
        {sep.slice(0, 6).map((p) => (
          <tr key={p.name}>
            <td><Tm t={p.team} />{p.name}</td><td>{p.targets}</td><td>{num(p.sepThrow)}</td><td>{num(p.sepArrival)}</td><td>{p.caught}</td>
          </tr>
        ))}
      </BoxTable>
    </section>
  );
}

function BoxTable({ head, children }: { head: string[]; children: React.ReactNode }) {
  const empty = !children || (Array.isArray(children) && children.length === 0);
  return (
    <table className="box">
      <thead>
        <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
      </thead>
      <tbody>{empty ? <tr><td colSpan={head.length} className="none">None yet</td></tr> : children}</tbody>
    </table>
  );
}

/* ---------------- season ticker ---------------- */

export function Ticker({ season }: { season: Season | null }) {
  const items = useMemo(() => (season ? tickerItems(season) : []), [season]);
  if (!items.length) return <div className="ticker" />;
  return (
    <div className="ticker" aria-label="Season numbers">
      <span className="lbl">2023 season</span>
      <div style={{ overflow: "hidden", flex: 1 }}>
        <div className="track">
          {[...items, ...items].map((t, i) => (
            <span key={i} aria-hidden={i >= items.length}>
              <b>{t.k}</b>
              {t.v}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function tickerItems(s: Season): { k: string; v: string }[] {
  const out: { k: string; v: string }[] = [];
  const top = (rows: Season[string], col: string, minCol: string, min: number, n: number, desc = true) =>
    rows
      .filter((r) => Number(r[minCol]) >= min && r[col] != null)
      .sort((a, b) => (desc ? Number(b[col]) - Number(a[col]) : Number(a[col]) - Number(b[col])))
      .slice(0, n);
  const qb = top(s.qb_season, "cpoe", "dropbacks", 250, 5);
  out.push({ k: "Completion over expected, QBs with 250+ dropbacks:", v: qb.map((r) => `${r.player_name} ${signedPct(Number(r.cpoe))}`).join("   ") });
  const fast = top(s.qb_season, "time_to_throw", "dropbacks", 250, 3, false);
  out.push({ k: "Quickest release:", v: fast.map((r) => `${r.player_name} ${num(Number(r.time_to_throw), 2)} s`).join("   ") });
  const rec = top(s.receiver_season, "separation_at_throw", "targets", 60, 4).filter((r) => r.position === "WR" || r.position === "TE");
  out.push({ k: "Most separation at the throw, 60+ targets:", v: rec.map((r) => `${r.player_name} ${num(Number(r.separation_at_throw), 2)} yd`).join("   ") });
  const coe = top(s.receiver_season, "catch_over_expected", "targets", 60, 4);
  out.push({ k: "Catch over expected:", v: coe.map((r) => `${r.player_name} ${signedPct(Number(r.catch_over_expected))}`).join("   ") });
  const def = top(s.defender_season, "closing_speed", "times_nearest_at_arrival", 40, 4);
  out.push({ k: "Fastest closing defenders, 40+ targets:", v: def.map((r) => `${r.player_name} ${num(Number(r.closing_speed), 2)} yd/s`).join("   ") });
  const man = [...s.coverage_splits].filter((r) => r.man_zone === "man" || r.man_zone === "zone");
  const sepBy = (mz: string) => {
    const rows = man.filter((r) => r.man_zone === mz);
    const n = rows.reduce((a, r) => a + Number(r.plays), 0);
    return rows.reduce((a, r) => a + Number(r.separation_at_throw) * Number(r.plays), 0) / n;
  };
  out.push({ k: "Separation at the throw:", v: `man coverage ${num(sepBy("man"), 2)} yd   zone ${num(sepBy("zone"), 2)} yd` });
  const ms = s.model_scores.find((r) => String(r.model).startsWith("tracking, at the throw"));
  const nfl = s.model_scores.find((r) => String(r.model).startsWith("nflverse"));
  if (ms && nfl) out.push({ k: "Completion model accuracy (AUC):", v: `tracking ${num(Number(ms.auc), 3)} vs play-by-play ${num(Number(nfl.auc), 3)} on ${Number(ms.plays).toLocaleString()} plays` });
  const t = s.totals?.[0];
  if (t) out.push({ k: "Tracked pass plays:", v: `${Number(t.plays).toLocaleString()} in ${t.games} games, median time to throw ${num(Number(t.median_time_to_throw))} s` });
  return out;
}
