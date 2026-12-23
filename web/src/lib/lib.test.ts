import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { boxScore, trackingLeaders } from "./boxscore";
import { ball, losFromYardLine, mostOpen, nearestDefender, position } from "./geometry";
import { CARD_MS, FRAME_MS, HOLD_MS, advance, frameAt, isFinished, nextTracked } from "./replay";
import type { FeedRow, Game, Play, Player } from "./types";

const pl = (id: number, side: "off" | "def", role: string, xy: (number | null)[]): Player => ({ id, name: `P${id}`, pos: "WR", side, role, xy });

function play(): Play {
  // 3 frames before the throw (n_pre = 3), 2 in the air. Passer at (30, 26); target runs up the field.
  return {
    game_id: 1, play_id: 10, week: 1, offense: "AAA", defense: "BBB", down: 1, ydstogo: 10, los: 35,
    land: [50, 20], n_frames: 5, n_pre: 3,
    players: [
      pl(1, "off", "Passer", [30, 26, 30, 26, 30, 26, null, null, null, null]),
      pl(2, "off", "Targeted Receiver", [40, 20, 42, 20, 44, 20, 47, 20, 50, 20]),
      pl(3, "off", "Other Route Runner", [36, 45, 37, 45, 38, 45, null, null, null, null]),
      pl(4, "def", "Defensive Coverage", [40, 23, 42, 23, 44, 24, 47, 22, 50, 21]),
      pl(5, "def", "Defensive Coverage", [45, 40, 45, 40, 45, 40, null, null, null, null]),
    ],
    live: { cp: [0.6, 0.55, 0.7], sep: [4, 2, 1] }, summary: {} as Play["summary"], description: "",
  };
}

const row = (o: Partial<FeedRow>): FeedRow => ({
  play_id: 1, qtr: 1, time: "15:00", down: 1, ydstogo: 10, yrdln: "AAA 25", posteam: "AAA", defteam: "BBB",
  play_type: "pass", desc: "", yards_gained: 0, epa: 0, home_wp: 0.5, total_home_score: 0, total_away_score: 0,
  passer_player_name: null, receiver_player_name: null, rusher_player_name: null, pass_attempt: 0, complete_pass: 0,
  interception: 0, sack: 0, rush_attempt: 0, touchdown: 0, passing_yards: null, receiving_yards: null,
  rushing_yards: null, qb_scramble: 0, penalty: 0, tracked: false, ...o,
});

describe("geometry", () => {
  it("holds the last tracked spot and marks it not live", () => {
    const qb = play().players[0];
    expect(position(qb, 5)).toEqual({ x: 30, y: 26, live: false });
    expect(position(qb, 2)).toEqual({ x: 30, y: 26, live: true });
  });

  it("only counts defenders tracked at that frame", () => {
    const p = play();
    expect(nearestDefender(p, p.players[1], 3)?.yards).toBeCloseTo(4);
    expect(nearestDefender(p, p.players[1], 5)?.yards).toBeCloseTo(1);
    // receiver 3 is not tracked in the air: its held spot is compared with live defenders only
    expect(nearestDefender(p, p.players[2], 5)?.player.id).toBe(4);
  });

  it("finds the most open receiver before the throw", () => {
    const p = play();
    const m = mostOpen(p, 1)!;
    expect(m.player.id).toBe(3);
    expect(m.yards).toBeCloseTo(Math.hypot(9, 5));
    // receiver 3 is behind a line at x = 38, so only the target (x = 40) counts
    expect(mostOpen(p, 1, 38)!.player.id).toBe(2);
    // nobody past the line: fall back to everyone
    expect(mostOpen(p, 1, 99)!.player.id).toBe(3);
  });

  it("draws the ball from the release to the landing spot", () => {
    const p = play();
    expect(ball(p, 2)).toEqual({ x: 30, y: 26, height: 0 });
    const end = ball(p, 5)!;
    expect(end.x).toBeCloseTo(50);
    expect(end.y).toBeCloseTo(20);
    expect(end.height).toBeCloseTo(0);
    expect(ball(p, 4)!.height).toBeGreaterThan(0);
  });

  it("converts nflverse yard lines with the offense moving right", () => {
    expect(losFromYardLine("GB 35", "GB")).toBe(45);
    expect(losFromYardLine("NO 35", "GB")).toBe(75);
    expect(losFromYardLine("50", "GB")).toBe(60);
    expect(losFromYardLine(null, "GB")).toBeNull();
  });
});

describe("replay clock", () => {
  const p = play();
  const game: Game = {
    meta: { game_id: 1, week: 1, home: "AAA", away: "BBB", home_score: 0, away_score: 0, date: "", stadium: "", roof: "" },
    feed: [row({ play_id: 1 }), row({ play_id: 10, tracked: true }), row({ play_id: 11 })],
    plays: { "10": p },
  };

  it("spends a card on untracked rows and frames plus a hold on tracked ones", () => {
    let s = advance(game, { index: 0, t: 0 }, CARD_MS - 1);
    expect(s.index).toBe(0);
    s = advance(game, s, 1);
    expect(s).toEqual({ index: 1, t: 0 });
    expect(frameAt(game, s)).toBe(1);
    s = advance(game, s, 2 * FRAME_MS + 10);
    expect(frameAt(game, s)).toBe(3);
    s = advance(game, s, 10 * FRAME_MS);
    expect(frameAt(game, s)).toBe(5); // clamped during the hold
    s = advance(game, { index: 1, t: 0 }, p.n_frames * FRAME_MS + HOLD_MS);
    expect(s.index).toBe(2);
  });

  it("speeds up and stops at the end", () => {
    const s = advance(game, { index: 0, t: 0 }, 1e9, 4);
    expect(s.index).toBe(2);
    expect(isFinished(game, s)).toBe(true);
    expect(nextTracked(game, 0)).toBe(1);
    expect(nextTracked(game, 1)).toBe(1);
  });
});

describe("box score", () => {
  const game: Game = {
    meta: { game_id: 1, week: 1, home: "AAA", away: "BBB", home_score: 0, away_score: 0, date: "", stadium: "", roof: "" },
    feed: [
      row({ pass_attempt: 1, complete_pass: 1, passer_player_name: "Q", receiver_player_name: "R", passing_yards: 12, receiving_yards: 12, yards_gained: 12 }),
      row({ pass_attempt: 1, passer_player_name: "Q", receiver_player_name: "R", yards_gained: 0 }),
      row({ pass_attempt: 1, sack: 1, passer_player_name: "Q", yards_gained: -7 }),
      row({ rush_attempt: 1, rusher_player_name: "B", rushing_yards: 30, yards_gained: 30, touchdown: 1 }),
      row({ play_type: "no_play", pass_attempt: 1, complete_pass: 1, passer_player_name: "Q", passing_yards: 50 }),
    ],
    plays: {},
  };

  it("counts passing, sacks, receiving and rushing, and skips penalties", () => {
    const b = boxScore(game, 4);
    expect(b.passing[0]).toMatchObject({ name: "Q", cmp: 1, att: 2, yds: 12, sacks: 1 });
    expect(b.receiving[0]).toMatchObject({ name: "R", tgt: 2, rec: 1, yds: 12 });
    expect(b.rushing[0]).toMatchObject({ name: "B", att: 1, yds: 30, td: 1 });
    expect(b.teams.AAA).toMatchObject({ plays: 4, yards: 35, passYds: 5, rushYds: 30 });
  });

  it("only counts rows up to the replay position", () => {
    expect(boxScore(game, 0).passing[0].att).toBe(1);
  });
});

describe("published game files", () => {
  const dir = join(__dirname, "../../public/data/games");
  const files = readdirSync(dir).filter((f) => f !== "index.json");

  it("exist and are few (Big Data Bowl terms: published games are capped)", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(files.length).toBeLessThanOrEqual(3);
  });

  for (const f of files) {
    const game: Game = JSON.parse(readFileSync(join(dir, f), "utf8"));
    it(`${f}: the feed ends on the final score and every tracked row has frames`, () => {
      const last = game.feed[game.feed.length - 1];
      expect(last.total_home_score).toBe(game.meta.home_score);
      expect(last.total_away_score).toBe(game.meta.away_score);
      for (const r of game.feed.filter((r) => r.tracked)) {
        const p = game.plays[String(r.play_id)];
        expect(p).toBeDefined();
        expect(p.live.cp.length).toBe(p.n_frames - p.n_pre + 1);
        for (const pl of p.players) expect(pl.xy.length).toBe(2 * p.n_frames);
      }
    });

    it(`${f}: box score passing yards match the play-by-play`, () => {
      const b = boxScore(game, game.feed.length - 1);
      const pbpYards = game.feed.filter((r) => r.play_type !== "no_play").reduce((s, r) => s + (r.passing_yards ?? 0), 0);
      expect(b.passing.reduce((s, p) => s + p.yds, 0)).toBe(pbpYards);
      expect(trackingLeaders(game, game.feed.length - 1).reduce((s, l) => s + l.targets, 0)).toBe(
        game.feed.filter((r) => r.tracked).length,
      );
    });
  }
});

describe("format", async () => {
  const { signedPct, downDistance, coverageName } = await import("./format");
  it("signs percentages but not ones that round to zero", () => {
    expect(signedPct(0.051)).toBe("+5.1%");
    expect(signedPct(-0.0031)).toBe("−0.3%");
    expect(signedPct(-0.0002)).toBe("0.0%");
    expect(signedPct(null)).toBe("n/a");
  });
  it("names downs and coverages", () => {
    expect(downDistance(3, 7)).toBe("3rd & 7");
    expect(downDistance(null, 10)).toBeNull();
    expect(coverageName("COVER_2")).toBe("Cover 2");
    expect(coverageName("2_MAN")).toBe("2-Man");
  });
});
