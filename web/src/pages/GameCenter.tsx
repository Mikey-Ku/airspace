import { useCallback, useEffect, useRef, useState } from "react";
import { Box, Feed, LivePanel, Scorebug, WinProb } from "../components/Broadcast";
import { Field, type ViewMode } from "../components/Field";
import { useData } from "../lib/data";
import { AWAY, HOME, PLAY_TYPE } from "../lib/format";
import { losFromYardLine } from "../lib/geometry";
import { CARD_MS, FRAME_MS, advance, duration, firstOfQuarter, frameAt, isFinished, nextTracked, type ReplayState } from "../lib/replay";
import type { Game, GameMeta } from "../lib/types";

const SPEEDS = [1, 2, 4];

/** Deep link to a moment: #/game?g=<game_id>&i=<feed index>&t=<ms into the play>. Opens paused there. */
function linkParams() {
  const q = new URLSearchParams(window.location.hash.split("?")[1] ?? "");
  const num = (k: string) => (q.has(k) ? Number(q.get(k)) : null);
  return { g: num("g"), i: num("i"), t: num("t") };
}
const reduceMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function GameCenter() {
  const { data: games } = useData<GameMeta[]>("games/index.json");
  const [gameId, setGameId] = useState<number | null>(() => linkParams().g);
  const id = gameId ?? games?.[0]?.game_id ?? null;
  const { data: game, error } = useData<Game>(id ? `games/${id}.json` : null);
  // a pasted moment link in an open tab: remount the replay at that moment
  const [linkKey, setLinkKey] = useState(0);
  useEffect(() => {
    const on = () => {
      const l = linkParams();
      if (l.g != null) {
        setGameId(l.g);
        setLinkKey((k) => k + 1);
      }
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  return (
    <>
      <div className="filters" style={{ marginBottom: 8 }}>
        <div className="seg" role="group" aria-label="Game">
          {games?.map((g) => (
            <button key={g.game_id} className="btn" aria-pressed={g.game_id === id} onClick={() => setGameId(g.game_id)}>
              Week {g.week}: {g.away} at {g.home}
            </button>
          ))}
        </div>
        <span className="note" style={{ margin: 0 }}>
          Three of the closest games of 2023, replayed from nflverse play-by-play. Tracked replays of 32 selected pass plays are on
          the Highlights page.
        </span>
      </div>
      {error && <div className="empty">{error}</div>}
      {game && <Replay key={`${game.meta.game_id}-${linkKey}`} game={game} />}
    </>
  );
}

function Replay({ game }: { game: Game }) {
  const link = linkParams();
  const linked = link.g === game.meta.game_id && link.i != null;
  const clock = useRef<ReplayState>(linked ? { index: link.i!, t: link.t ?? 0 } : { index: 0, t: 0 });
  const [, setTick] = useState(0);
  const [playing, setPlaying] = useState(!reduceMotion && !linked);
  const [speed, setSpeed] = useState(1);
  const [mode, setMode] = useState<ViewMode>("broadcast");
  const opts = useRef({ playing, speed });
  opts.current = { playing, speed };

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let shown = "";
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(100, now - last);
      last = now;
      if (opts.current.playing) clock.current = advance(game, clock.current, dt, opts.current.speed);
      if (isFinished(game, clock.current) && opts.current.playing) setPlaying(false);
      const key = `${clock.current.index}:${Math.floor(clock.current.t / FRAME_MS)}`;
      if (key !== shown) {
        shown = key;
        setTick((t) => t + 1);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [game]);

  const jump = useCallback((index: number) => {
    clock.current = { index: Math.max(0, Math.min(game.feed.length - 1, index)), t: 0 };
    setTick((t) => t + 1);
  }, [game]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === " ") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === "ArrowRight") jump(clock.current.index + 1);
      else if (e.key === "ArrowLeft") jump(clock.current.index - 1);
      else if (e.key.toLowerCase() === "n") jump(nextTracked(game, clock.current.index));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [game, jump]);

  const s = clock.current;
  const row = game.feed[s.index];
  const play = row.tracked ? game.plays[String(row.play_id)] : undefined;
  const frame = frameAt(game, s);
  const dur = duration(game, s.index);
  const holding = play ? s.t >= play.n_frames * FRAME_MS : s.t >= CARD_MS / 2;
  // the score changes when the play is over, not at the snap
  const scoreRow = holding ? row : game.feed[s.index - 1];
  const finished = isFinished(game, s);
  const offIsHome = row.posteam === game.meta.home;
  const offColor = offIsHome ? HOME : AWAY;
  const defColor = offIsHome ? AWAY : HOME;
  const los = play ? play.los : losFromYardLine(row.yrdln, row.posteam);
  const getFrame = useCallback(() => clock.current.t / FRAME_MS + 1, []);
  const hasTracked = Object.keys(game.plays).length > 0;

  return (
    <div className={playing ? "playing" : ""}>
      <Scorebug
        meta={game.meta}
        home={scoreRow?.total_home_score ?? 0}
        away={scoreRow?.total_away_score ?? 0}
        row={row}
        playing={playing}
        finished={finished}
      />
      <div className="gc game">
        <div className="game-feed">
          <Feed game={game} index={s.index} onJump={jump} />
        </div>
        <div className="game-main">
          <div className="stage">
            <Field
              play={play}
              getFrame={getFrame}
              card={{ los, firstDown: los != null && row.ydstogo ? los + row.ydstogo : null }}
              offColor={offColor}
              defColor={defColor}
              endzones={[row.posteam ?? "", row.defteam ?? ""]}
              mode={mode}
            />
            <div className="stage-tools">
              <div className="seg" role="group" aria-label="Camera">
                <button className="btn" aria-pressed={mode === "broadcast"} onClick={() => setMode("broadcast")}>Broadcast</button>
                <button className="btn" aria-pressed={mode === "top"} onClick={() => setMode("top")}>All-22</button>
              </div>
            </div>
            <div className="lower-third">
              <span className="lt-label" style={{ background: offColor }}>
                {row.posteam ?? ""} {PLAY_TYPE[row.play_type] ?? row.play_type}
              </span>
              <span className="lt-text">{row.desc}</span>
            </div>
          </div>
          <div className="controls">
            <button className="btn primary" onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause" : "Play"}>
              {playing ? "Pause" : finished ? "Ended" : "Play"}
            </button>
            <div className="seg" role="group" aria-label="Speed">
              {SPEEDS.map((v) => (
                <button key={v} className="btn" aria-pressed={speed === v} onClick={() => setSpeed(v)}>{v}x</button>
              ))}
            </div>
            {hasTracked && (
              <button className="btn" onClick={() => jump(nextTracked(game, s.index))} title="Shortcut: N">Next tracked play</button>
            )}
            <div className="seg" role="group" aria-label="Jump to quarter">
              {[1, 2, 3, 4].map((q) => (
                <button key={q} className="btn" onClick={() => jump(firstOfQuarter(game, q))}>Q{q}</button>
              ))}
            </div>
            <input
              className="scrub"
              type="range"
              min={0}
              max={game.feed.length - 1}
              value={s.index}
              onChange={(e) => jump(Number(e.target.value))}
              aria-label="Position in the game"
            />
            <a
              className="muted"
              href={`#/game?g=${game.meta.game_id}&i=${s.index}&t=${Math.round(s.t)}`}
              title="Link to this moment (opens paused)"
            >
              {play ? `${((s.t / dur) * 100).toFixed(0)}% of play` : "play-by-play only"}, link
            </a>
          </div>
          <WinProb game={game} index={s.index} />
        </div>
        <div className="rail">
          <LivePanel row={row} play={play} frame={frame} holding={holding} />
          <Box game={game} index={holding ? s.index : s.index - 1} />
        </div>
      </div>
    </div>
  );
}
