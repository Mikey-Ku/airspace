"""Invariants on the published tables in data/derived (committed, so this runs in CI)."""

from __future__ import annotations

import json

import polars as pl
import pytest

from airspace import dictionary
from airspace import paths as P
from airspace.web import MAX_PUBLISHED_PLAYS

CSV = [
    "plays",
    "qb_season",
    "receiver_season",
    "defender_season",
    "team_week_offense",
    "team_week_defense",
    "coverage_splits",
    "model_scores",
    "model_calibration",
]


@pytest.fixture(scope="module")
def tables():
    t = {n: pl.read_csv(P.DERIVED / f"{n}.csv", infer_schema_length=20000) for n in CSV}
    t["player_play"] = pl.read_parquet(P.DERIVED / "player_play.parquet")
    return t


def test_every_column_is_documented(tables):
    assert dictionary.undocumented(tables) == []


def test_keys_are_unique(tables):
    assert tables["plays"].select("game_id", "play_id").is_duplicated().sum() == 0
    assert tables["player_play"].select("game_id", "play_id", "nfl_id").is_duplicated().sum() == 0
    for n in ("qb_season", "receiver_season", "defender_season"):
        assert tables[n]["nfl_id"].is_duplicated().sum() == 0
    for n in ("team_week_offense", "team_week_defense"):
        assert tables[n].select("team", "week").is_duplicated().sum() == 0


def test_plays_match_quality_report(tables):
    q = pl.read_csv(P.DERIVED / "play_quality.csv")
    assert tables["plays"].height == q["kept"].sum()


def test_value_ranges(tables):
    p = tables["plays"]
    assert p["separation_at_throw"].min() >= 0
    assert p["separation_at_arrival"].drop_nulls().min() >= 0
    for c in ("cp_at_throw", "cp_at_arrival"):
        assert p[c].is_null().sum() == 0
        assert 0 <= p[c].min() and p[c].max() <= 1
    assert p["air_time"].min() > 0
    assert p["closing_speed"].drop_nulls().abs().max() < 40


def test_every_rollup_has_a_sample_size(tables):
    n_col = {
        "qb_season": "dropbacks",
        "receiver_season": "targets",
        "defender_season": "times_nearest_at_arrival",
        "team_week_offense": "plays",
        "team_week_defense": "plays",
        "coverage_splits": "plays",
    }
    for name, col in n_col.items():
        assert tables[name][col].min() >= 1, name


def test_tracking_models_beat_play_by_play_model(tables):
    s = {r["model"]: r for r in tables["model_scores"].iter_rows(named=True)}
    nfl = next(v for k, v in s.items() if k.startswith("nflverse"))
    for k, v in s.items():
        if k.startswith("tracking"):
            assert v["auc"] > nfl["auc"] and v["brier"] < nfl["brier"], k


def test_no_raw_frames_published():
    """Only derived tables and a few dozen plays of frames may be published (Big Data Bowl terms)."""
    assert not any(P.DERIVED.glob("*input*")) and not any(P.DERIVED.glob("*output*"))
    frames = list(P.PLAYS.glob("*.parquet"))
    if frames:
        n = pl.concat([pl.read_parquet(f).select("game_id", "play_id") for f in frames]).unique().height
        assert n <= MAX_PUBLISHED_PLAYS


def test_site_publishes_frames_for_few_plays():
    """What the hosted site serves: frames only for the highlight plays, never for whole games."""
    site = P.REPO / "web" / "public" / "data"
    with_frames: set[tuple[int, int]] = set()
    for p in json.loads((site / "highlights.json").read_text()):
        if p.get("players"):
            with_frames.add((p["game_id"], p["play_id"]))
    for g in (site / "games").glob("*.json"):
        if g.name == "index.json":
            continue
        game = json.loads(g.read_text())
        for p in game["plays"].values():
            if p.get("players"):
                with_frames.add((p["game_id"], p["play_id"]))
    assert 0 < len(with_frames) <= MAX_PUBLISHED_PLAYS
    # plays.json carries per-play numbers for the player pages, no positions
    slim = json.loads((site / "plays.json").read_text())
    assert not {"x", "y", "xy", "players"} & set(slim)
