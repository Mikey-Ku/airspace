import { useCallback, useEffect, useRef, useState } from "react";
import { LivePanel } from "../components/Broadcast";
import { Field, type ViewMode } from "../components/Field";
import { useData } from "../lib/data";
import { AWAY, HOME } from "../lib/format";
import { FRAME_MS, HOLD_MS } from "../lib/replay";
import type { Play } from "../lib/types";

const GROUPS: Record<string, string> = {
  "tightest completion": "Caught with the least room at the catch point",
  "fastest close": "Incomplete after the defender closed fastest",
  "least likely completion": "Caught despite the lowest completion probability at the throw",
  "disputed passer": "The tracked passer is not the credited thrower (kept with a quality warning)",
};

export function Highlights() {
  const { data, error } = useData<(Play & { why: string })[]>("highlights.json");
  const [sel, setSel] = useState(0);
  const [mode, setMode] = useState<ViewMode>("broadcast");
  if (error) return <div className="empty">{error}</div>;
  if (!data) return null;
  const play = data[sel];
  const groups = [...new Set(data.map((d) => d.why))];
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Highlights</h1>
          <p>
            {data.length} plays picked by rule, not by hand (scripts/export_plays.py): the extremes of the season on
            separation, closing speed and completion probability. The list gives the at-the-throw model; the panel's live
            model also knows where the ball lands, so its first number differs.
          </p>
        </div>
      </div>
      <Stage key={`${play.game_id}-${play.play_id}`} play={play} mode={mode} setMode={setMode}>
        <div className="grid2">
          {groups.map((g) => (
            <section className="panel" key={g}>
              <h3>{g.replace(/^\w/, (c) => c.toUpperCase())} <small>{GROUPS[g]}</small></h3>
              <ul className="list" style={{ maxHeight: 260 }}>
                {data.map((d, i) => d.why === g && (
                  <li key={i}>
                    <button aria-current={i === sel} onClick={() => setSel(i)}>
                      <span className="t">{d.summary.passer_name} to {d.summary.target_name}</span>
                      <span className="s">
                        Week {d.week}, {d.offense} vs {d.defense}:{" "}
                        {g === "fastest close" && d.summary.closing_speed != null
                          ? `defender closed ${d.summary.closing_speed.toFixed(1)} yd/s, `
                          : ""}
                        {d.summary.separation_at_arrival == null
                          ? "no defender tracked at arrival"
                          : `separation ${d.summary.separation_at_arrival.toFixed(1)} yd at arrival`}
                        , completion probability {(d.summary.cp_at_throw * 100).toFixed(0)}% at the throw
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Stage>
    </>
  );
}

/** A clock that loops one play: frames at 10 per second, a hold, then again. */
function useLoop(play: Play) {
  const t = useRef(0);
  const [, setTick] = useState(0);
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let shown = -1;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      t.current += Math.min(100, now - last);
      last = now;
      if (t.current > play.n_frames * FRAME_MS + HOLD_MS) t.current = 0;
      const f = Math.floor(t.current / FRAME_MS);
      if (f !== shown) {
        shown = f;
        setTick((k) => k + 1);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [play]);
  return t;
}

function Stage(props: { play: Play; mode: ViewMode; setMode: (m: ViewMode) => void; children: React.ReactNode }) {
  const { play, mode, setMode } = props;
  const t = useLoop(play);
  const getFrame = useCallback(() => t.current / FRAME_MS + 1, [t]);
  const frame = Math.min(play.n_frames, Math.floor(t.current / FRAME_MS) + 1);
  return (
    <div className="gc hl">
      <div className="hl-stage">
        <div className="stage">
          <Field play={play} getFrame={getFrame} offColor={HOME} defColor={AWAY} endzones={[play.offense, play.defense]} mode={mode} />
          <div className="stage-tools">
            <div className="seg" role="group" aria-label="Camera">
              <button className="btn" aria-pressed={mode === "broadcast"} onClick={() => setMode("broadcast")}>Broadcast</button>
              <button className="btn" aria-pressed={mode === "top"} onClick={() => setMode("top")}>All-22</button>
            </div>
          </div>
          <div className="lower-third">
            <span className="lt-label">Week {play.week}: {play.offense} vs {play.defense}</span>
            <span className="lt-text">{play.description}</span>
          </div>
        </div>
      </div>
      <div className="rail hl-rail">
        <LivePanel play={play} frame={frame} holding={t.current >= play.n_frames * FRAME_MS} />
      </div>
      <div className="hl-list">{props.children}</div>
    </div>
  );
}
