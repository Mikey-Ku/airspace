<h1 align="center">airspace</h1>

<p align="center">
  <strong>Every 2023 pass play, measured from player tracking: how much room the receiver had, how fast the defender closed, and what that did to the chance of a catch.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/python-3.12-3776AB?logo=python&logoColor=white" alt="Python 3.12">
  <img src="https://img.shields.io/badge/SQL-DuckDB-FFF000?logo=duckdb&logoColor=black" alt="DuckDB">
  <img src="https://img.shields.io/badge/TypeScript-React-3178C6?logo=typescript&logoColor=white" alt="TypeScript and React">
  <a href="https://github.com/Mikey-Ku/airspace/actions/workflows/ci.yml"><img src="https://github.com/Mikey-Ku/airspace/actions/workflows/ci.yml/badge.svg?branch=main" alt="tests"></a>
</p>

<p align="center">
  <a href="https://mikey-ku.github.io/airspace/"><strong>Open the live dashboard</strong></a> &nbsp;·&nbsp; no install, runs in the browser
</p>

<p align="center">
  <img src="docs/media/play.gif" width="960" alt="A tracked pass play replayed from above: the throw, the receiver and nearest defender labelled with the gap between them, and a panel with time to throw, separation and live completion probability">
</p>

The league publishes where all 22 players stand ten times a second. This project turns a
season of that data (14,108 pass plays, 4.9 million rows from the
[Big Data Bowl 2026](https://www.kaggle.com/competitions/nfl-big-data-bowl-2026-prediction))
into a dashboard a coach or analyst can read: separation at the throw and at the catch,
closing speed, time to throw, coverage, and a completion probability that updates while the
ball is in the air. Every play passes 17 data quality checks first.

## Highlights

<table>
  <tr>
    <td align="center"><h3>0.759 vs 0.704</h3>AUC of the tracking completion model vs a play-by-play model with no tracking, 14,105 held-out plays</td>
    <td align="center"><h3>17 checks</h3>each one SQL query with its own test: 3 plays dropped, 41 flagged, 14,105 kept</td>
    <td align="center"><h3>15 plays</h3>where the tracked passer is not the player the play-by-play credits (trick plays), caught by a cross-source check</td>
  </tr>
  <tr>
    <td align="center"><h3>3.18 vs 5.26 yd</h3>separation at the throw against man vs zone coverage (5,728 and 8,346 plays)</td>
    <td align="center"><h3>34.5%</h3>of passes caught with a defender within a yard at the catch point (2,341 plays)</td>
    <td align="center"><h3>0.783 to 0.861</h3>AUC of the live model from the throw to the last quarter of the ball's flight</td>
  </tr>
</table>

Where each number comes from: [docs/MODEL.md](docs/MODEL.md), [docs/QUALITY.md](docs/QUALITY.md),
[docs/LIVE_MODEL.md](docs/LIVE_MODEL.md), all written by the scripts below.

## What you see

| Page | What it answers |
|---|---|
| **Highlights** | 32 plays picked by rule (the season's extremes), replayed frame by frame with the gap to the nearest defender and the live catch chance |
| **Season** | League tables and three findings, each with its sample size |
| **Leaderboards, Players, Teams** | Separation, time to throw, closing speed and catch rate over expected, with 95% intervals |
| **Game center** | Three of the closest games of 2023 replayed from play-by-play: scorebug, feed, box score, win probability |
| **Method** | How each metric, check and model is computed |

## How it works

<p align="center">
  <img src="docs/media/pipeline.svg" width="1000" alt="The pipeline: tracking CSVs and nflverse play-by-play are loaded in DuckDB, pass 17 quality checks, become 8 tracking metrics and completion models, and go out as derived tables, a static site and reports">
</p>

1. **Load.** DuckDB reads the raw tracking CSVs in place and joins each play to nflverse play-by-play and participation (14,108 of 14,108 matched).
2. **Check.** 17 SQL checks at three levels: an error drops the play, a warning keeps it out of the metrics it affects, info is only reported. Each check has a test that plants the fault in a small synthetic play, so they run in CI without the raw data.
3. **Measure.** Eight metrics per play from the positions: separation at the throw and at arrival, closing speed, time to throw, tight windows, air yards, air time and defenders within 2 yards (definitions in [docs/DATA_DICTIONARY.md](docs/DATA_DICTIONARY.md)).
4. **Model.** Gradient-boosted completion models (scikit-learn) at the throw and at arrival. The season is cut into six blocks of three weeks and every play is scored by a model trained on the other blocks.
5. **Publish.** Python writes derived tables and the JSON the site reads. The site is static React, TypeScript and Canvas, so it is hosted free on GitHub Pages.

## How well it works

| Completion model, 14,105 held-out plays | AUC | Brier | Log loss |
|---|---|---|---|
| League completion rate (constant) | n/a | 0.214 | 0.619 |
| nflverse `cp` (play-by-play, no tracking) | 0.704 | 0.190 | 0.563 |
| **Tracking, at the throw** | **0.759** | **0.171** | **0.518** |
| Tracking, at arrival | 0.797 | 0.158 | 0.486 |

Lower Brier and log loss are better. The play-by-play model knows down, distance and air
yards but not where anyone is standing, so the gap is what tracking adds. The live model on
the site is a separate model that also uses where the ball lands and how long it is in the
air, which is why it already reaches AUC 0.783 at the throw
([docs/LIVE_MODEL.md](docs/LIVE_MODEL.md)). Calibration by
decile is in [docs/MODEL.md](docs/MODEL.md): for example, plays given 85.8% were caught 85.6%
of the time (4,158 plays).

## Run it

The site needs only the committed data:

```bash
cd web && pnpm install && pnpm dev        # http://localhost:5174
```

Rebuilding the tables needs the raw competition files from
[Kaggle](https://www.kaggle.com/competitions/nfl-big-data-bowl-2026-prediction/data), which are not in this repo:

```bash
uv sync
uv run python scripts/run_quality.py      # 17 checks   -> docs/QUALITY.md
uv run python scripts/build_tables.py     # metrics, models, season tables -> data/derived/
uv run python scripts/export_web.py       # the JSON the site reads -> web/public/data/
```

| Command | What it does |
|---|---|
| `uv run pytest` | 47 Python tests: checks, metrics, models, publishing limits |
| `uv run ruff check .` | Lint |
| `cd web && pnpm test` | 18 front-end tests |
| `cd web && pnpm build` | Typecheck and production build |

GitHub Actions runs all of them on every push, then deploys the site.

```
src/airspace/   loading, quality checks, metrics, models, publishing rule
scripts/        the pipeline steps above
data/derived/   published tables (derived only)
web/            the site
docs/           generated reports: data summary, quality, models, data dictionary
```

## Limits

- One season (2023), pass plays only, from the snap to the catch point. Runs and yards after the catch are not tracked.
- Tracking covers 14,108 of the season's 18,397 pass attempts (76.7%), so totals are per tracked play, not full-season counts.
- The models are told where the ball lands and how long it is in the air, as in the competition task. They describe a throw that was made; they cannot choose one.
- Arrival separation is left missing, not filled in, when no defender is tracked in the air (8% of plays, mostly wide-open screens).
- Catch rate over expected comes with a 95% interval; small samples are shown but marked.

## Data and terms

Big Data Bowl data is for non-commercial use. This repo holds derived tables and frames for
32 plays only, and a test (`tests/test_derived.py`) fails the build if the site would publish
frames for more than 40. The raw files stay on Kaggle. Play-by-play is from
[nflverse](https://github.com/nflverse). Not affiliated with the NFL.
