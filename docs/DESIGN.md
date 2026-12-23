# Dashboard design

A broadcast-style game center over tracking data, with season pages behind it. React, TypeScript and
Canvas in `web/`, reading JSON that `scripts/export_web.py` writes to `web/public/data`. Static: no server.

    cd web && pnpm install && pnpm dev      # http://localhost:5174


## Pages

| Page | Question it answers | Main view |
|---|---|---|
| Game center | What happened, play by play, and what did the tracking see? | three full games replayed in order: scorebug, broadcast or All-22 field, live stat rail with completion probability in the air, play-by-play feed, win probability, box score that builds as the game goes |
| Highlights | What does a tight window look like? | the 32 published plays, chosen by rule, looping on the field with the live rail |
| Season | What does separation buy, and how does coverage change it? | key numbers, three findings computed from the tables, completion by separation (man vs zone), separation by coverage with 95% intervals |
| Leaderboards | Who gets open, who throws open, who closes? | ranked dot-and-interval chart, minimum-sample slider, team and position filters, sortable table |
| Players | How did one player do, week by week? | season tiles, weekly line against the league, every tracked play |
| Teams | How do teams throw and cover? | weekly lines for up to four teams (default: highest vs lowest), season bars for all 32 |
| Method | How are numbers made, and where do they stop? | model scores, live model by flight elapsed, calibration, quality checks, definitions and limits |

## What is published

Big Data Bowl data is for non-commercial use, so frames are published only by rule (`src/airspace/web.py`,
tested in `tests/test_web.py`): the three closest games (final margin of 3 or less) with the most tracked
pass plays, no team twice, plus the 32 highlight plays. Everything else is per-play numbers without
positions, season tables, or nflverse play-by-play.

## Game center

- The replay clock is pure functions in `web/src/lib/replay.ts`: 10 frames a second, a hold after each
  tracked play, a card for untracked plays. Positions are interpolated between frames for drawing; every
  number on screen uses the whole frame, so the field and the rail agree.
- Broadcast camera: a pinhole perspective from behind the sideline, following the action. All-22 is a
  straight top view. Players the tracking stops following in the air hold their last spot as hollow rings.
- The ball is not tracked: its flight is drawn from release to the given landing spot.
- Live completion probability is `docs/LIVE_MODEL.md`. Win probability and expected points are nflverse's.
- Deep links: `#/game?g=<game_id>&i=<feed row>&t=<ms>`.

## Rules the charts follow

- Every chart shows its sample size: in the tooltip, the title, or the caption.
- Rollups carry 95% intervals; leaderboards say plainly that overlapping intervals mean the order is not settled.
- Colors: dataviz reference palette, dark steps on studio navy `#0e1a22`. Series in fixed order: blue
  `#338ced`, orange `#e76624`, aqua `#00a888`, yellow `#d28e05`. A team keeps its color while others are
  added or removed. Home is blue and away orange on the game center.
- Above or below expected uses blue and red around a dotted league line; text never wears a series color.
- One y-axis per chart. Weekly lines break at bye weeks instead of bridging them. No team logos or league marks.
- Motion: the replay respects reduced motion (starts paused, camera snaps instead of gliding).
