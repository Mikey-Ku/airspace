import type { FeedRow, Game } from "./types";

/** Box score built from nflverse play-by-play up to and including a feed row, so it grows as the replay runs. */

export interface PassLine { name: string; team: string; cmp: number; att: number; yds: number; td: number; int: number; sacks: number }
export interface RushLine { name: string; team: string; att: number; yds: number; td: number }
export interface RecLine { name: string; team: string; tgt: number; rec: number; yds: number; td: number }
export interface TeamLine { team: string; plays: number; yards: number; passYds: number; rushYds: number; firstHalfPts?: number }

export interface BoxScore {
  passing: PassLine[];
  rushing: RushLine[];
  receiving: RecLine[];
  teams: Record<string, TeamLine>;
}

const n = (v: number | null | undefined) => v ?? 0;

function counts(r: FeedRow): boolean {
  // Plays wiped out by a penalty (play_type "no_play") do not count toward stats.
  return r.play_type !== "no_play";
}

export function boxScore(game: Game, upTo: number): BoxScore {
  const pass = new Map<string, PassLine>();
  const rush = new Map<string, RushLine>();
  const rec = new Map<string, RecLine>();
  const teams: Record<string, TeamLine> = {};
  for (const t of [game.meta.home, game.meta.away]) teams[t] = { team: t, plays: 0, yards: 0, passYds: 0, rushYds: 0 };

  for (const r of game.feed.slice(0, upTo + 1)) {
    if (!counts(r) || !r.posteam) continue;
    const team = r.posteam;
    const isPass = n(r.pass_attempt) === 1 || n(r.sack) === 1;
    const isRush = n(r.rush_attempt) === 1;
    if (isPass || isRush) {
      teams[team].plays += 1;
      teams[team].yards += n(r.yards_gained);
    }
    if (isPass && r.passer_player_name) {
      const k = r.passer_player_name;
      const p = pass.get(k) ?? { name: k, team, cmp: 0, att: 0, yds: 0, td: 0, int: 0, sacks: 0 };
      if (n(r.sack) === 1) p.sacks += 1;
      else {
        p.att += 1;
        p.cmp += n(r.complete_pass);
        p.yds += n(r.passing_yards);
        p.int += n(r.interception);
        if (n(r.touchdown) === 1 && n(r.complete_pass) === 1) p.td += 1;
      }
      pass.set(k, p);
      teams[team].passYds += n(r.sack) === 1 ? n(r.yards_gained) : n(r.passing_yards);
    }
    if (isPass && r.receiver_player_name && n(r.sack) === 0) {
      const k = r.receiver_player_name;
      const c = rec.get(k) ?? { name: k, team, tgt: 0, rec: 0, yds: 0, td: 0 };
      c.tgt += 1;
      c.rec += n(r.complete_pass);
      c.yds += n(r.receiving_yards);
      if (n(r.touchdown) === 1 && n(r.complete_pass) === 1) c.td += 1;
      rec.set(k, c);
    }
    if (isRush && r.rusher_player_name) {
      const k = r.rusher_player_name;
      const c = rush.get(k) ?? { name: k, team, att: 0, yds: 0, td: 0 };
      c.att += 1;
      c.yds += n(r.rushing_yards);
      if (n(r.touchdown) === 1) c.td += 1;
      rush.set(k, c);
      teams[team].rushYds += n(r.rushing_yards);
    }
  }
  const byYds = <T extends { yds: number }>(m: Map<string, T>) => [...m.values()].sort((a, b) => b.yds - a.yds);
  return { passing: byYds(pass), rushing: byYds(rush), receiving: byYds(rec), teams };
}

/** Tracking notes for the game so far: separation per receiver on tracked targets. */
export interface SepLine { name: string; team: string; targets: number; sepThrow: number; sepArrival: number | null; caught: number }

export function trackingLeaders(game: Game, upTo: number): SepLine[] {
  const m = new Map<string, { team: string; n: number; st: number; sa: number; na: number; caught: number }>();
  for (const r of game.feed.slice(0, upTo + 1)) {
    if (!r.tracked) continue;
    const p = game.plays[String(r.play_id)];
    if (!p) continue;
    const s = p.summary;
    const e = m.get(s.target_name) ?? { team: p.offense, n: 0, st: 0, sa: 0, na: 0, caught: 0 };
    e.n += 1;
    e.st += s.separation_at_throw;
    if (s.separation_at_arrival != null) {
      e.sa += s.separation_at_arrival;
      e.na += 1;
    }
    e.caught += s.complete ? 1 : 0;
    m.set(s.target_name, e);
  }
  return [...m.entries()]
    .map(([name, e]) => ({ name, team: e.team, targets: e.n, sepThrow: e.st / e.n, sepArrival: e.na ? e.sa / e.na : null, caught: e.caught }))
    .sort((a, b) => b.targets - a.targets || b.sepThrow - a.sepThrow);
}
