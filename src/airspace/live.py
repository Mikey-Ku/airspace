"""Live completion probability: one estimate per tenth of a second while the ball is in the air.

From the throw (frame 0) to the arrival, an in-flight model sees where things stand at that instant:

    sep_now         yards from the targeted receiver to the nearest defender
    tgt_to_land     yards from the receiver to the landing spot
    def_to_land     yards from the nearest defender to the landing spot
    t_left          seconds until the ball arrives
    frac            share of the flight elapsed (0 to 1)
    plus the play's separation at the throw, throw distance, air yards and landing distance to the sideline

Trained and scored like model.py: six blocks of three weeks, each predicted by a model fit on the
other fifteen weeks, so every frame's probability is out of sample. The live line on screen is a
model estimate, not a replay of anything broadcast.

Like the Big Data Bowl 2026 task itself, the model is given the ball's landing spot and flight time,
which the throw fixes at release. That is why it is sharper than cp_at_throw even at frame 0: the
receiver's distance to where the ball will come down is a strong signal the at-throw model never had.

Frame 0 is the throw and measures every defender on the field; frames after it only see the defenders
the tracking follows in the air (the ones near the play).
"""

from __future__ import annotations

import duckdb
import numpy as np
import polars as pl
from sklearn.metrics import brier_score_loss, roc_auc_score

from airspace import metrics
from airspace.model import _model, week_block

PLAY_FEATURES = ["separation_at_throw", "throw_distance", "air_yards", "land_dist_to_sideline"]
FRAME_FEATURES = ["sep_now", "tgt_to_land", "def_to_land", "t_left", "frac"]
FEATURES = FRAME_FEATURES + PLAY_FEATURES


def flight_frames(con: duckdb.DuckDBPyConnection, plays: pl.DataFrame) -> pl.DataFrame:
    """One row per play per frame in the air, with the in-flight features."""
    metrics.create_views(con)
    con.register(
        "plays_df", plays.select(["game_id", "play_id", "week", "complete", "land_x", "land_y"] + PLAY_FEATURES)
    )
    return con.sql("""
        with n as (select game_id, play_id, max(frame_id) as n_out from outp group by all),
             last_in as (select game_id, play_id, max(frame_id) as f from inp group by all),
             -- frame 0 is the throw (last input frame, every defender on the field), frames 1..n are in the air
             -- (defenders tracked in the air only)
             pos as (
               select i.game_id, i.play_id, 0 as frame_id, i.player_role, i.player_side, i.xn, i.yn
               from inp_n i join last_in l using (game_id, play_id) where i.frame_id = l.f
               union all
               select game_id, play_id, frame_id, player_role, player_side, xn, yn from out_n),
             tgt as (select game_id, play_id, frame_id, xn as tx, yn as ty from pos
                     where player_role = 'Targeted Receiver'),
             d as (select game_id, play_id, frame_id, xn as dx, yn as dy from pos where player_side = 'Defense'),
             near as (
               select t.game_id, t.play_id, t.frame_id,
                      min(sqrt(power(d.dx - t.tx, 2) + power(d.dy - t.ty, 2))) as sep_now,
                      min(sqrt(power(d.dx - p.land_x, 2) + power(d.dy - p.land_y, 2))) as def_to_land
               from tgt t join plays_df p using (game_id, play_id)
               left join d using (game_id, play_id, frame_id)
               group by all)
        select p.game_id, p.play_id, p.week, p.complete, t.frame_id as frame,
               near.sep_now,
               sqrt(power(t.tx - p.land_x, 2) + power(t.ty - p.land_y, 2)) as tgt_to_land,
               near.def_to_land,
               (n.n_out - t.frame_id) / 10.0 as t_left,
               t.frame_id::double / n.n_out as frac,
               p.separation_at_throw, p.throw_distance, p.air_yards, p.land_dist_to_sideline
        from tgt t
        join plays_df p using (game_id, play_id)
        join n using (game_id, play_id)
        left join near using (game_id, play_id, frame_id)
        order by p.game_id, p.play_id, t.frame_id
    """).pl()


def out_of_fold(frames: pl.DataFrame) -> pl.DataFrame:
    """Adds cp_live: out-of-fold probability for every frame (folds by week, so a play never
    contributes frames to both training and test)."""
    df = frames.with_columns(week_block(pl.col("week")))
    x = df.select(FEATURES).to_numpy().astype(float)
    y = df["complete"].cast(pl.Int8).to_numpy()
    fold = df["fold"].to_numpy()
    pred = np.full(df.height, np.nan)
    for f in np.unique(fold):
        train, test = fold != f, fold == f
        pred[test] = _model().fit(x[train], y[train]).predict_proba(x[test])[:, 1]
    return df.drop("fold").with_columns(pl.Series("cp_live", pred))


def evaluate(frames: pl.DataFrame) -> pl.DataFrame:
    """How sharp the live estimate gets as the ball travels: AUC and Brier by share of flight elapsed."""
    rows = []
    buckets = [("at the throw", -1.0, 0.0), ("0-25%", 0.0, 0.25), ("25-50%", 0.25, 0.5), ("50-75%", 0.5, 0.75),
               ("75-100%", 0.75, 1.0)]  # fmt: skip
    for name, lo, hi in buckets:
        s = frames.filter((pl.col("frac") > lo) & (pl.col("frac") <= hi))
        y = s["complete"].cast(pl.Int8).to_numpy()
        p = s["cp_live"].to_numpy()
        rows.append(
            {
                "flight_elapsed": name,
                "frames": s.height,
                "plays": s.select("game_id", "play_id").n_unique(),
                "auc": roc_auc_score(y, p),
                "brier": brier_score_loss(y, p),
            }
        )
    return pl.DataFrame(rows)


def markdown(scores: pl.DataFrame) -> str:
    """docs/LIVE_MODEL.md, written by scripts/export_web.py from the scores it just computed."""
    lines = [
        "# Live completion model",
        "",
        "Generated by `scripts/export_web.py`. Code: `src/airspace/live.py`.",
        "",
        "The probability on the game center, one estimate per tenth of a second from the throw to the arrival.",
        "Folds as in docs/MODEL.md (six blocks of three weeks), so every frame's estimate is out of sample.",
        "",
        "| Flight elapsed | Frames | Plays | AUC | Brier |",
        "|---|---|---|---|---|",
    ]
    for r in scores.iter_rows(named=True):
        lines.append(
            f"| {r['flight_elapsed']} | {r['frames']:,} | {r['plays']:,} | {r['auc']:.3f} | {r['brier']:.3f} |"
        )
    lines += [
        "",
        f"- **Frame features**: {', '.join(FRAME_FEATURES)}.",
        f"- **Play features**: {', '.join(PLAY_FEATURES)}.",
        "",
        "The model is given the landing spot and flight time, as in the Big Data Bowl 2026 task; the throw fixes",
        "both at release. That is why it beats the at-the-throw model in docs/MODEL.md even at frame 0: how far",
        "the receiver is from where the ball will come down is a strong signal that model never had. It is a",
        "description of how the play unfolded, not a forecast a broadcaster could make before the catch.",
        "",
        "Frame 0 measures every defender on the field; later frames see only the defenders the tracking",
        "follows in the air (the ones near the play).",
    ]
    return "\n".join(lines) + "\n"
