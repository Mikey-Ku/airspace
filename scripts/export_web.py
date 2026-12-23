"""Writes everything the game center reads into web/public/data, and scores the live model.

    uv run python scripts/export_web.py

Needs the raw Big Data Bowl files (for frames) and data/derived (from build_tables.py). Writes:
    web/public/data/games/index.json and games/<game_id>.json   full games picked by rule, play-by-play only
    web/public/data/highlights.json                              the published highlight plays
    web/public/data/season.json                                  season tables, model scores, quality summary
    web/public/data/plays.json                                   per-play numbers (no positions) for player pages
    data/derived/live_scores.csv, docs/LIVE_MODEL.md             live model accuracy by share of flight elapsed
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import polars as pl

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from airspace import live, web
from airspace import paths as P
from airspace.db import connect

OUT = P.REPO / "web" / "public" / "data"
(OUT / "games").mkdir(parents=True, exist_ok=True)


def dump(obj, path: Path) -> None:
    path.write_text(json.dumps(obj, separators=(",", ":"), allow_nan=False))
    print(f"{path.relative_to(P.REPO)}  {path.stat().st_size / 1024:,.0f} KB")


con = connect()
plays = pl.read_parquet(P.DERIVED / "plays.parquet")

print("live model ...")
frames_live = live.out_of_fold(live.flight_frames(con, plays))
scores = live.evaluate(frames_live)
scores.write_csv(P.DERIVED / "live_scores.csv", float_precision=4)
print(scores)
(P.REPO / "docs" / "LIVE_MODEL.md").write_text(live.markdown(scores))

games = web.pick_games(con)
print(games)
published = pl.read_csv(P.PLAYS / "published_plays.csv")
# frames only for the published highlights; the full games are play-by-play (see src/airspace/web.py)
keys = published.select("game_id", "play_id").unique()
assert keys.height <= web.MAX_PUBLISHED_PLAYS, f"{keys.height} plays of frames is over the cap"

frames = web.play_frames(con, keys)
roster = con.sql("select * from roster_play").pl().join(keys, on=["game_id", "play_id"])
tracked = web.play_json(plays.join(keys, on=["game_id", "play_id"]), frames, roster, frames_live)

pbp = con.sql("select * from pbp").pl()
index = []
for g in games.iter_rows(named=True):
    pg = pbp.filter(pl.col("old_game_id") == str(g["game_id"]))
    gj = web.game_json(g, pg, tracked)
    dump(gj, OUT / "games" / f"{g['game_id']}.json")
    index.append({**gj["meta"], "tracked_plays": len(gj["plays"]), "feed_plays": len(gj["feed"])})
dump(index, OUT / "games" / "index.json")

highlights = [
    {"why": r["why"], **tracked[(r["game_id"], r["play_id"])]}
    for r in published.iter_rows(named=True)
    if (r["game_id"], r["play_id"]) in tracked
]
dump(highlights, OUT / "highlights.json")

tables = {
    n: pl.read_csv(P.DERIVED / f"{n}.csv", infer_schema_length=20000)
    for n in ["qb_season", "receiver_season", "defender_season", "team_week_offense", "team_week_defense",
              "coverage_splits", "model_scores", "model_calibration", "live_scores"]
}  # fmt: skip
q = pl.read_csv(P.DERIVED / "quality_flags.csv", infer_schema_length=20000)
tables["quality"] = (
    q.group_by("check", "severity")
    .agg(pl.len().alias("flags"), pl.struct("game_id", "play_id").n_unique().alias("plays"),
         pl.col("detail").first().alias("example"))
    .sort("severity", "flags", descending=[False, True])
)  # fmt: skip
pq = pl.read_csv(P.DERIVED / "play_quality.csv")
sep = (
    plays.drop_nulls(["separation_at_arrival", "man_zone"])
    .filter(pl.col("man_zone").is_in(["man", "zone"]))
    .with_columns(pl.col("separation_at_arrival").clip(0, 8).floor().alias("bin"))
    .group_by("man_zone", "bin")
    .agg(pl.col("complete").cast(pl.Float64).mean().alias("rate"), pl.len().alias("plays"))
    .sort("man_zone", "bin")
)
tables["separation_curve"] = sep
season = web.season_json(tables)
season["totals"] = [{
    "plays_checked": pq.height, "plays": plays.height, "games": plays["game_id"].n_unique(),
    "dropped": int((~pq["kept"]).sum()), "warned": int(pq["warnings"].is_not_null().sum()),
    "median_time_to_throw": plays["time_to_throw"].median(), "median_separation": plays["separation_at_throw"].median(),
    "completion_rate": plays["complete"].mean(),
}]  # fmt: skip
dump(season, OUT / "season.json")

# per-play numbers for the player pages, columnar to keep it small (no positions)
slim_cols = ["game_id", "play_id", "week", "offense", "defense", "passer_id", "target_id", "nearest_defender_id",
             "separation_at_throw", "separation_at_arrival", "air_yards", "land_y", "time_to_throw", "closing_speed",
             "complete", "cp_at_throw", "cp_at_arrival", "man_zone", "tight_window"]  # fmt: skip
slim = plays.select(slim_cols).with_columns(pl.col(pl.Float64).round(2))
dump({c: slim[c].to_list() for c in slim_cols}, OUT / "plays.json")
