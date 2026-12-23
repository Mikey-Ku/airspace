import { Lines, SERIES } from "../charts/charts";
import { useData } from "../lib/data";
import { int, num } from "../lib/format";
import { n } from "../lib/season";
import type { Season } from "../lib/types";

export function Method() {
  const { data: s, error } = useData<Season>("season.json");
  if (error) return <div className="empty">{error}</div>;
  if (!s) return null;
  const t = s.totals[0];
  const cal = ["cp_at_throw", "cp_at_arrival"].map((m, i) => ({
    name: m === "cp_at_throw" ? "at the throw" : "at arrival",
    color: SERIES[i],
    points: s.model_calibration.filter((r) => r.model === m).map((r) => ({ x: Number(r.predicted), y: n(r, "actual"), n: Number(r.plays) })),
  }));
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Method and limits</h1>
          <p>How every number on this site is made, how it was checked, and what this data cannot tell you.</p>
        </div>
      </div>
      <div className="grid2">
        <section className="panel">
          <h3>Completion models <small>scored on weeks they never trained on</small></h3>
          <table className="data">
            <thead><tr><th className="l">Model</th><th>Plays</th><th>AUC</th><th>Brier</th><th>Log loss</th></tr></thead>
            <tbody>
              {s.model_scores.map((r) => (
                <tr key={String(r.model)}>
                  <td>{String(r.model)}</td><td>{int(n(r, "plays"))}</td><td>{num(n(r, "auc"), 3)}</td><td>{num(n(r, "brier"), 3)}</td><td>{num(n(r, "log_loss"), 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3 style={{ borderTop: "1px solid var(--rule)" }}>Live model, by share of the flight elapsed <small>the probability on the game center</small></h3>
          <table className="data">
            <thead><tr><th className="l">Flight elapsed</th><th>Frames</th><th>Plays</th><th>AUC</th><th>Brier</th></tr></thead>
            <tbody>
              {s.live_scores.map((r) => (
                <tr key={String(r.flight_elapsed)}>
                  <td>{String(r.flight_elapsed)}</td><td>{int(n(r, "frames"))}</td><td>{int(n(r, "plays"))}</td><td>{num(n(r, "auc"), 3)}</td><td>{num(n(r, "brier"), 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note" style={{ padding: "0 12px 12px" }}>
            Gradient-boosted trees, six blocks of three weeks, each block predicted by a model fit on the other fifteen weeks. The live model is
            given the landing spot and flight time, as in the Big Data Bowl 2026 task, which is why it is sharper than the at-the-throw model.
          </p>
        </section>
        <section className="panel">
          <h3>Calibration <small>predicted vs actual completion rate, hover a bar for its number of plays</small></h3>
          <Lines series={cal} xLabel="predicted" xDomain={[0, 1]} yDomain={[0, 1]} yFmt={(v) => `${Math.round(v * 100)}%`} xFmt={(v) => `${Math.round(v * 100)}%`} diagonal />
        </section>
      </div>
      <div className="grid2" style={{ marginTop: 10 }}>
        <section className="panel">
          <h3>Data quality <small>{int(n(t, "plays_checked"))} plays checked, {String(t.dropped)} dropped, {String(t.warned)} kept with a warning (one play can fail more than one check)</small></h3>
          <table className="data">
            <thead><tr><th className="l">Check</th><th className="l">Severity</th><th>Flags</th><th>Plays</th></tr></thead>
            <tbody>
              {s.quality.map((r) => (
                <tr key={String(r.check)} title={String(r.example ?? "")}>
                  <td>{String(r.check).replace(/_/g, " ")}</td><td className="l">{String(r.severity)}</td><td>{int(n(r, "flags"))}</td><td>{int(n(r, "plays"))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note" style={{ padding: "0 12px 12px" }}>
            17 checks in SQL, each with a unit test that plants its fault in a synthetic play. Checks that found nothing are listed in
            docs/QUALITY.md.
          </p>
        </section>
        <section className="panel">
          <h3>Definitions and limits</h3>
          <div className="prose" style={{ padding: "4px 14px 8px" }}>
            <ul>
              <li><b>Separation</b>: yards from the targeted receiver to the nearest defender, at the throw and when the ball arrives.</li>
              <li><b>Closing speed</b>: separation at the throw minus at arrival, over the air time. Only on contested throws.</li>
              <li><b>Time to throw</b>: snap to release from the tracking, within 0.2 s of nflverse's value on 85% of plays.</li>
              <li><b>Pass plays only.</b> Runs, sacks and scrambles have no tracking here; they appear in the game feed from play-by-play.</li>
              <li><b>77% of pass attempts</b> are in the tracking set. Rates are per tracked play, not season totals.</li>
              <li><b>The ball is not tracked.</b> Its flight on the field is drawn from the release to the given landing spot.</li>
              <li><b>Only nearby players are tracked in the air.</b> Others hold their spot at the throw, drawn as hollow rings.</li>
              <li><b>Nearest is not always responsible.</b> In zone, the closest defender at arrival may not be the one assigned.</li>
              <li><b>Coverage labels</b> are charted by hand (nflverse participation data), not computed here.</li>
              <li><b>Win probability and expected points</b> come from nflverse's models.</li>
            </ul>
          </div>
        </section>
      </div>
    </>
  );
}
