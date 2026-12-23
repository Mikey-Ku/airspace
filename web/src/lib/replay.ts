import type { Game } from "./types";

/** The replay clock. A game is a list of feed rows; tracked pass plays animate frame by frame at 10 per
 *  second and then hold, everything else shows as a card. Pure functions so the timing is testable. */

export const FRAME_MS = 100;
export const HOLD_MS = 2200; // after a tracked play arrives
export const CARD_MS = 2600; // an untracked play

export interface ReplayState {
  index: number; // feed row
  t: number; // ms into the row
}

export function duration(game: Game, index: number): number {
  const row = game.feed[index];
  const play = row?.tracked ? game.plays[String(row.play_id)] : undefined;
  return play ? play.n_frames * FRAME_MS + HOLD_MS : CARD_MS;
}

/** Advance by wall-clock ms at a speed. Stops at the last row. */
export function advance(game: Game, s: ReplayState, ms: number, speed = 1): ReplayState {
  let { index, t } = s;
  t += ms * speed;
  while (index < game.feed.length - 1 && t >= duration(game, index)) {
    t -= duration(game, index);
    index += 1;
  }
  if (index === game.feed.length - 1) t = Math.min(t, duration(game, index));
  return { index, t };
}

/** Animation frame (1-based) for a tracked row, clamped to the play. */
export function frameAt(game: Game, s: ReplayState): number {
  const row = game.feed[s.index];
  const play = row?.tracked ? game.plays[String(row.play_id)] : undefined;
  if (!play) return 0;
  return Math.min(play.n_frames, Math.floor(s.t / FRAME_MS) + 1);
}

export function isFinished(game: Game, s: ReplayState): boolean {
  return s.index === game.feed.length - 1 && s.t >= duration(game, s.index);
}

/** Next feed row that is a tracked pass play, or the same index if there is none. */
export function nextTracked(game: Game, from: number): number {
  for (let i = from + 1; i < game.feed.length; i++) if (game.feed[i].tracked) return i;
  return from;
}

export function firstOfQuarter(game: Game, qtr: number): number {
  const i = game.feed.findIndex((r) => r.qtr >= qtr);
  return i < 0 ? game.feed.length - 1 : i;
}
