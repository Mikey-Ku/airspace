import type { Play, Player } from "./types";

export const FIELD_LENGTH = 120;
export const FIELD_WIDTH = 53.3;

export interface Spot {
  x: number;
  y: number;
  live: boolean; // false when the player is not tracked at this frame and holds the last known spot
}

/** Where a player is at a frame (1-based). Untracked frames hold the last tracked spot. */
export function position(p: Player, frame: number): Spot | null {
  for (let f = frame; f >= 1; f--) {
    const x = p.xy[2 * (f - 1)];
    const y = p.xy[2 * (f - 1) + 1];
    if (x != null && y != null) return { x, y, live: f === frame };
  }
  return null;
}

export const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

export const passer = (play: Play) => play.players.find((p) => p.role === "Passer");
export const target = (play: Play) => play.players.find((p) => p.role === "Targeted Receiver");

/** Nearest defender to a player at a frame, among defenders whose spot is live (tracked now). */
export function nearestDefender(play: Play, who: Player, frame: number): { player: Player; yards: number } | null {
  const me = position(who, frame);
  if (!me) return null;
  let best: { player: Player; yards: number } | null = null;
  for (const d of play.players) {
    if (d.side !== "def") continue;
    const s = position(d, frame);
    if (!s || !s.live) continue;
    const yards = dist(me, s);
    if (!best || yards < best.yards) best = { player: d, yards };
  }
  return best;
}

/** Before the throw: the most open eligible receiver past the line of scrimmage (largest gap to the nearest
 *  defender). A back still in the backfield is not "open", so it only counts when nobody is past the line. */
export function mostOpen(play: Play, frame: number, los = -Infinity): { player: Player; yards: number } | null {
  const eligible = play.players.filter((p) => p.side === "off" && p.role !== "Passer");
  const past = eligible.filter((p) => (position(p, frame)?.x ?? -Infinity) > los);
  let best: { player: Player; yards: number } | null = null;
  for (const p of past.length ? past : eligible) {
    const n = nearestDefender(play, p, frame);
    if (n && (!best || n.yards > best.yards)) best = { player: p, yards: n.yards };
  }
  return best;
}

/** The ball is not tracked. Before the throw it sits with the passer; in the air it is drawn on a straight
 *  line from the release to the landing spot, with a height curve for the drawing only. */
export function ball(play: Play, frame: number): { x: number; y: number; height: number } | null {
  const qb = passer(play);
  const release = qb ? position(qb, Math.min(frame, play.n_pre)) : null;
  if (!release) return null;
  if (frame <= play.n_pre) return { x: release.x, y: release.y, height: 0 };
  const start = qb ? position(qb, play.n_pre) : release;
  const t = Math.min(1, (frame - play.n_pre) / Math.max(1, play.n_frames - play.n_pre));
  return {
    x: start!.x + (play.land[0] - start!.x) * t,
    y: start!.y + (play.land[1] - start!.y) * t,
    height: 4 * t * (1 - t),
  };
}

/** Field x of the line of scrimmage from an nflverse yard line like "GB 35", offense moving toward +x. */
export function losFromYardLine(yrdln: string | null, posteam: string | null): number | null {
  if (!yrdln) return null;
  const [side, num] = yrdln.split(" ");
  const n = Number(num ?? side);
  if (Number.isNaN(n)) return null;
  if (yrdln.trim() === "50") return 60;
  const own = side === posteam;
  return 10 + (own ? n : 100 - n);
}
