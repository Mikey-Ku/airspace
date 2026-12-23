"""Export tracking frames for a small, fixed set of plays for the play viewer.

The Big Data Bowl data is for non-commercial use and the raw files stay out of this repo; only these
plays' frames are published (a test caps it at 60). The selection is a rule, not a hand pick:

    tightest completions        completed with the least separation at arrival
    fastest closes              incomplete passes where the nearest defender closed fastest
    least likely completions    completed with the lowest completion probability at the throw
    disputed passer             plays where the tracked passer is not the credited thrower
    storyline plays             listed in data/plays/storyline_plays.csv, if present

    uv run python scripts/export_plays.py
"""

from __future__ import annotations

import sys
from pathlib import Path

import polars as pl

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from airspace import metrics
from airspace import paths as P
from airspace.db import connect

PER_GROUP = 8

plays = pl.read_parquet(P.DERIVED / "plays.parquet")
contested = plays.filter(pl.col("closing_speed").is_not_null() & pl.col("warnings").is_null())
groups = {
    "tightest completion": contested.filter(pl.col("complete")).sort("separation_at_arrival").head(PER_GROUP),
    "fastest close": contested.filter(~pl.col("complete")).sort("closing_speed", descending=True).head(PER_GROUP),
    "least likely completion": plays.filter(pl.col("complete") & pl.col("warnings").is_null())
    .sort("cp_at_throw")
    .head(PER_GROUP),
    "disputed passer": plays.filter(pl.col("warnings").str.contains("passer_name_mismatch")).head(PER_GROUP),
}
picked = pl.concat(
    [g.select("game_id", "play_id").with_columns(pl.lit(name).alias("why")) for name, g in groups.items()]
)
story = P.PLAYS / "storyline_plays.csv"
if story.exists():
    picked = pl.concat([picked, pl.read_csv(story).select("game_id", "play_id", "why")])
picked = picked.unique(["game_id", "play_id"], keep="first", maintain_order=True)

con = connect()
metrics.create_views(con)
con.register("picked", picked)
frames = con.sql("""
    with n as (select game_id, play_id, max(frame_id) as n_in from inp group by all),
         pre as (
           select i.game_id, i.play_id, i.nfl_id, i.frame_id as frame, 'before throw' as phase, i.xn as x, i.yn as y
           from inp_n i join picked using (game_id, play_id)),
         air as (
           select o.game_id, o.play_id, o.nfl_id, n.n_in + o.frame_id as frame, 'ball in the air' as phase,
                  o.xn as x, o.yn as y
           from out_n o join picked using (game_id, play_id) join n using (game_id, play_id))
    select f.*, r.player_name, r.player_position, r.player_side, r.player_role
    from (select * from pre union all select * from air) f
    join roster_play r using (game_id, play_id, nfl_id)
    order by game_id, play_id, frame, nfl_id
""").pl()

P.PLAYS.mkdir(parents=True, exist_ok=True)
frames.write_parquet(P.PLAYS / "frames.parquet")
picked.write_csv(P.PLAYS / "published_plays.csv")
print(f"{picked.height} plays, {frames.height:,} frame rows")
print(picked.group_by("why").len())
