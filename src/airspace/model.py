"""Completion probability from tracking, scored on weeks the model never saw.

Two models, because they answer different questions:

    at_throw    uses only what is known when the ball leaves the hand (separation at the throw,
                throw distance, air yards, the receiver's speed). Completion over expected from
                this model credits a quarterback for where he threw, not for what happened after.
    at_arrival  adds positions when the ball arrives (separation at arrival, closing speed,
                defenders within 2 yards). Catch over expected from this model is about the
                receiver and the nearest defender.

Both are gradient-boosted trees (scikit-learn HistGradientBoostingClassifier). Missing values are
allowed: on 8% of plays no defender is tracked while the ball is in the air, and those are mostly
wide-open screens, so "missing" is itself informative and the trees learn that.

Every play gets an out-of-fold probability: the season is split into six blocks of three weeks,
and each block is predicted by a model trained on the other fifteen weeks.
"""

from __future__ import annotations

import numpy as np
import polars as pl
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score

AT_THROW = [
    "separation_at_throw",
    "throw_distance",
    "air_yards",
    "land_dist_to_sideline",
    "target_speed_at_throw",
    "time_to_throw",
]
AT_ARRIVAL = AT_THROW + [
    "separation_at_arrival",
    "closing_speed",
    "defenders_within_2yd",
    "air_time",
]
FEATURES = {"at_throw": AT_THROW, "at_arrival": AT_ARRIVAL}
WEEK_BLOCKS = 6


def week_block(week: pl.Expr) -> pl.Expr:
    return ((week - 1) // (18 // WEEK_BLOCKS)).alias("fold")


def _model() -> HistGradientBoostingClassifier:
    return HistGradientBoostingClassifier(
        max_iter=300, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=40, l2_regularization=1.0, random_state=0
    )


def out_of_fold(plays: pl.DataFrame, name: str) -> np.ndarray:
    """Out-of-fold completion probability for every play (NaN where the play has no outcome)."""
    cols = FEATURES[name]
    df = plays.with_columns(week_block(pl.col("week")))
    x = df.select(cols).to_numpy().astype(float)
    y = df["complete"].to_numpy()
    fold = df["fold"].to_numpy()
    pred = np.full(df.height, np.nan)
    for f in np.unique(fold):
        train, test = fold != f, fold == f
        m = _model().fit(x[train], y[train].astype(int))
        pred[test] = m.predict_proba(x[test])[:, 1]
    return pred


def add_probabilities(plays: pl.DataFrame) -> pl.DataFrame:
    """Adds cp_at_throw, cp_at_arrival and the over-expected columns (complete minus probability)."""
    out = plays
    for name in FEATURES:
        p = out_of_fold(plays, name)
        out = out.with_columns(pl.Series(f"cp_{name}", p))
    return out.with_columns(
        (pl.col("complete").cast(pl.Float64) - pl.col("cp_at_throw")).alias("cpoe_at_throw"),
        (pl.col("complete").cast(pl.Float64) - pl.col("cp_at_arrival")).alias("cpoe_at_arrival"),
    )


def evaluate(plays: pl.DataFrame) -> pl.DataFrame:
    """Out-of-fold scores for both models next to nflverse's completion probability and a constant
    baseline, on the same plays (those where every probability exists)."""
    df = plays.drop_nulls(["cp_at_throw", "cp_at_arrival", "nflverse_cp", "complete"])
    y = df["complete"].cast(pl.Int8).to_numpy()
    base = np.full(len(y), y.mean())
    rows = []
    for label, p in [
        ("constant (league completion rate)", base),
        ("nflverse cp (play-by-play model, no tracking)", df["nflverse_cp"].to_numpy()),
        ("tracking, at the throw", df["cp_at_throw"].to_numpy()),
        ("tracking, at arrival", df["cp_at_arrival"].to_numpy()),
    ]:
        rows.append(
            {
                "model": label,
                "plays": len(y),
                "auc": float("nan") if p is base else roc_auc_score(y, p),
                "brier": brier_score_loss(y, p),
                "log_loss": log_loss(y, np.clip(p, 1e-6, 1 - 1e-6)),
            }
        )
    return pl.DataFrame(rows)


def calibration(plays: pl.DataFrame, col: str, bins: int = 10) -> pl.DataFrame:
    """Predicted vs actual completion rate in equal-width probability bins."""
    return (
        plays.drop_nulls([col, "complete"])
        .with_columns((pl.col(col) * bins).floor().clip(0, bins - 1).alias("bin"))
        .group_by("bin")
        .agg(
            pl.len().alias("plays"),
            pl.col(col).mean().alias("predicted"),
            pl.col("complete").cast(pl.Float64).mean().alias("actual"),
        )
        .sort("bin")
    )
