import { DotInterval, Lines, SERIES } from "../charts/charts";
import { useData } from "../lib/data";
import { coverageName, num, pct } from "../lib/format";
import { n, weighted } from "../lib/season";
import type { Season as S } from "../lib/types";

export function Season() {
  const { data: s, error } = useData<S>("season.json");
  if (error) return <div className="empty">{error}</div>;
  if (!s) return null;
  const t = s.totals[0];
  const score = (prefix: string) => s.model_scores.find((r) => String(r.model).startsWith(prefix))!;
  const thr = score("tracking, at the throw"), nfl = score("nflverse");
  const liveEnd = s.live_scores[s.live_scores.length - 1];
  const cov = s.coverage_splits
    .filter((r) => Number(r.plays) >= 200 && r.coverage !== "unlabelled")
    .sort((a, b) => Number(b.separation_at_throw) - Number(a.separation_at_throw));
  const curve = ["man", "zone"].map((mz, i) => ({
    name: `${mz} coverage`,
    color: SERIES[i],
    points: s.separation_curve.filter((r) => r.man_zone === mz).map((r) => ({ x: Number(r.bin), y: n(r, "rate"), n: Number(r.plays) })),
  }));
  const manRows = s.coverage_splits.filter((r) => r.man_zone === "man");
  const zoneRows = s.coverage_splits.filter((r) => r.man_zone === "zone");
  const sepMan = weighted(manRows, "separation_at_throw", "plays");
  const sepZone = weighted(zoneRows, "separation_at_throw", "plays");
  const nMan = manRows.reduce((a, r) => a + Number(r.plays), 0);
  const nZone = zoneRows.reduce((a, r) => a + Number(r.plays), 0);
  const tight = s.separation_curve.filter((r) => Number(r.bin) === 0);
  const tightN = tight.reduce((a, r) => a + Number(r.plays), 0);
  const tightRate = weighted(tight, "rate", "plays");
  const roomy = (mz: string) => weighted(s.separation_curve.filter((r) => r.man_zone === mz && Number(r.bin) >= 4), "rate", "plays");
  const roomyN = s.separation_curve.filter((r) => Number(r.bin) >= 4).reduce((a, r) => a + Number(r.plays), 0);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>The 2023 season in the air</h1>
          <p>Every tracked pass play from weeks 1 to 18, after the quality checks.</p>
        </div>
      </div>
      <div className="tiles">
        <Tile k="Tracked pass plays" v={Number(t.plays).toLocaleString()} sub={`${t.games} games, ${t.dropped} dropped by checks`} />
        <Tile k="Median time to throw" v={`${num(n(t, "median_time_to_throw"))} s`} sub="snap to release" />
        <Tile k="Median separation at the throw" v={`${num(n(t, "median_separation"))} yd`} sub="receiver to nearest defender" />
        <Tile k="Completion model AUC" v={num(n(thr, "auc"), 3)} sub={`vs ${num(n(nfl, "auc"), 3)} from play-by-play alone`} />
        <Tile k="Live model AUC near the catch" v={num(n(liveEnd, "auc"), 3)} sub="last quarter of the flight" />
      </div>
      <div className="season">
        <section className="panel">
          <h3>Completion rate by separation when the ball arrives <small>hover a point for its number of plays</small></h3>
          <Lines series={curve} xLabel="yards of separation at arrival, rounded down (0 is under a yard, 8 is 8 or more)" yFmt={(v) => pct(v)} yDomain={[0, 1]} />
        </section>
        <section className="panel">
          <h3>Separation at the throw by coverage <small>coverages on 200+ plays, 95% intervals</small></h3>
          <DotInterval
            rows={cov.map((r) => ({
              label: `${coverageName(String(r.coverage))}${r.coverage === "2_MAN" ? "" : ` (${r.man_zone})`}`,
              v: Number(r.separation_at_throw),
              lo: n(r, "separation_at_throw_low"),
              hi: n(r, "separation_at_throw_high"),
              n: Number(r.plays),
            }))}
            fmt={(v) => `${v.toFixed(1)} yd`}
            nLabel="plays"
            reference={{ v: weighted(s.coverage_splits, "separation_at_throw", "plays") ?? 0, label: "league" }}
          />
        </section>
        <section className="panel stories">
          <h3>What the tracking says <small>computed from the charts, with sample sizes</small></h3>
          <div className="story">
            <b>Man coverage takes away room before the ball is thrown</b>
            <p>
              Receivers had {num(sepMan, 2)} yards of separation at the throw against man coverage ({nMan.toLocaleString()} plays) and{" "}
              {num(sepZone, 2)} against zone ({nZone.toLocaleString()} plays). In the chart, every man coverage's 95% interval sits below every zone coverage's.
            </p>
          </div>
          <div className="story">
            <b>Under a yard of room, most passes fall incomplete</b>
            <p>
              With the nearest defender within a yard when the ball arrived, {pct(tightRate)} of passes were caught
              ({tightN.toLocaleString()} plays). With four yards or more it was {pct(roomy("man"))} against man and{" "}
              {pct(roomy("zone"))} against zone ({roomyN.toLocaleString()} plays).
            </p>
          </div>
          <div className="story">
            <b>Tracking predicts completions better than the situation does</b>
            <p>
              Scored on weeks it never trained on, the at-the-throw model reaches AUC {num(n(thr, "auc"), 3)}, against{" "}
              {num(n(nfl, "auc"), 3)} for nflverse's play-by-play model on the same {Number(thr.plays).toLocaleString()} plays. The live model
              sharpens to {num(n(liveEnd, "auc"), 3)} as the ball comes down.
            </p>
          </div>
        </section>
      </div>
    </>
  );
}

export function Tile({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div className="stat">
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      <div className="sub">{sub}</div>
    </div>
  );
}
