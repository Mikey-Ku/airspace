"""The live model's in-flight features, the game-center export, and the limits on what is published."""

from __future__ import annotations

import json
import math

import duckdb
import polars as pl
import pytest
from test_metrics import build

from airspace import live
from airspace import web as W

WEB = W.__file__.rsplit("/src/", 1)[0] + "/web/public/data"


# --- live.flight_frames on the hand-built play: receiver runs (60,20) -> (65,20), the landing spot;
#     the defender starts 3 yd beside him and ends at (62,24)


@pytest.mark.parametrize("direction", ["right", "left"])
def test_flight_frames_geometry(direction):
    con, plays = build(direction, with_con=True)
    f = live.flight_frames(con, plays).sort("frame")
    assert f["frame"].to_list() == list(range(0, 9))  # the throw, then 8 frames in the air
    first, last = f.row(0, named=True), f.row(-1, named=True)
    assert first["frac"] == 0 and last["frac"] == 1
    assert first["t_left"] == pytest.approx(0.8) and last["t_left"] == 0
    assert first["sep_now"] == pytest.approx(3.0)
    assert first["tgt_to_land"] == pytest.approx(5.0)
    assert last["sep_now"] == pytest.approx(5.0)  # (65,20) to (62,24)
    assert last["tgt_to_land"] == pytest.approx(0.0)
    assert last["def_to_land"] == pytest.approx(5.0)
    assert f["separation_at_throw"].unique().to_list() == [pytest.approx(3.0)]


def test_throw_frame_sees_every_defender_air_frames_only_tracked_ones():
    con, plays = build(with_con=True)
    # a defender 1 yd from the receiver at the throw who is not tracked in the air
    con.sql(
        "insert into inp select * replace (5 as nfl_id, 60.0 as x, 21.0 as y) from inp where nfl_id = 4 and frame_id = 12"
    )
    f = live.flight_frames(con, plays).sort("frame")
    assert f.row(0, named=True)["sep_now"] == pytest.approx(1.0)
    assert f.row(1, named=True)["sep_now"] > 2.5  # back to the tracked defender


def test_evaluate_buckets_every_frame_once():
    fracs = [0.0, 0.1, 0.25, 0.3, 0.5, 0.6, 0.75, 0.9, 1.0]
    rows = [{"game_id": 1, "play_id": i * 2 + c, "frac": fr, "complete": bool(c), "cp_live": 0.3 + 0.4 * c}
            for i, fr in enumerate(fracs) for c in (0, 1)]  # fmt: skip
    ev = live.evaluate(pl.DataFrame(rows))
    assert ev["flight_elapsed"].to_list() == ["at the throw", "0-25%", "25-50%", "50-75%", "75-100%"]
    assert ev["frames"].sum() == len(rows) and ev["frames"][0] == 2
    assert (ev["auc"] == 1.0).all()


# --- web.pick_games: the rule for which full games are published


def _games_con(games):
    con = duckdb.connect()
    pbp = pl.DataFrame(
        [{"old_game_id": str(g), "home_team": h, "away_team": a, "week": 1, "total_home_score": hs,
          "total_away_score": as_} for g, h, a, hs, as_, _ in games]
    )  # fmt: skip
    inp = pl.DataFrame(
        [{"game_id": g, "play_id": p} for g, *_, n in games for p in range(n)],
        schema={"game_id": pl.Int64, "play_id": pl.Int64},
    )
    con.register("pbp_v", pbp)
    con.register("inp_v", inp)
    con.sql("create table pbp as select * from pbp_v")
    con.sql("create table inp as select * from inp_v")
    return con


def test_pick_games_rule():
    games = [
        (1, "KC", "DET", 21, 20, 50),  # close, most tracked
        (2, "BUF", "NYJ", 30, 10, 90),  # blowout: excluded however many plays
        (3, "KC", "LV", 17, 14, 45),  # close but KC already picked
        (4, "SF", "LA", 24, 27, 45),  # close, ties game 5 on plays, lower id wins
        (5, "MIA", "NE", 10, 13, 45),
        (6, "GB", "CHI", 20, 20, 40),  # close, but the cap is reached first
    ]
    picked = W.pick_games(_games_con(games), n=3, max_margin=3)
    assert picked["game_id"].to_list() == [1, 4, 5]
    teams = picked["home"].to_list() + picked["away"].to_list()
    assert len(teams) == len(set(teams))


# --- web.game_json: the feed is in game order, not play_id order


def test_game_feed_follows_order_sequence():
    base = {c: None for c in W.FEED_COLS} | {"game_date": "2023-09-10", "stadium": "X", "roof": "dome"}
    rows = [
        base | {"play_id": 10, "order_sequence": 1, "play_type": "pass", "total_home_score": 0},
        base | {"play_id": 30, "order_sequence": 2, "play_type": "field_goal", "total_home_score": 3},
        base | {"play_id": 20, "order_sequence": 3, "play_type": "no_play", "total_home_score": 3},
        base | {"play_id": 40, "order_sequence": 4, "play_type": None, "total_home_score": 3},  # end of quarter
    ]
    pbp = pl.DataFrame(rows, infer_schema_length=None)
    meta = {"game_id": 9, "wk": 1, "home": "KC", "away": "DET", "home_score": 3, "away_score": 0}
    g = W.game_json(meta, pbp, {(9, 30): {"play_id": 30}})
    assert [r["play_id"] for r in g["feed"]] == [10, 30, 20]
    assert [r["tracked"] for r in g["feed"]] == [False, True, False]
    assert list(g["plays"]) == ["30"]


def test_clean_drops_nan_and_rounds():
    assert W._clean(float("nan")) is None
    assert W._clean(1.234567) == 1.2346
    assert W._clean("x") == "x"


# --- what is published (Big Data Bowl data is for non-commercial use; frames are capped by rule)


def _load(name):
    with open(f"{WEB}/{name}") as fh:
        return json.load(fh)


def test_published_games_follow_the_rule():
    index = _load("games/index.json")
    assert len(index) <= W.GAMES
    teams = [t for g in index for t in (g["home"], g["away"])]
    assert len(teams) == len(set(teams))
    for g in index:
        assert abs(g["home_score"] - g["away_score"]) <= W.MAX_MARGIN
    import glob

    files = [f for f in glob.glob(f"{WEB}/games/*.json") if not f.endswith("index.json")]
    assert len(files) == len(index)


def test_published_frames_are_capped():
    index = _load("games/index.json")
    game_plays = sum(g["tracked_plays"] for g in index)
    highlights = _load("highlights.json")
    assert len(highlights) <= 60
    assert game_plays + len(highlights) <= 300
    cols = _load("plays.json")  # per-play numbers only, no positions
    assert not {"x", "y", "xy", "players"} & set(cols)


def test_published_live_arrays_match_flights():
    for h in _load("highlights.json"):
        n_air = h["n_frames"] - h["n_pre"]
        assert len(h["live"]["cp"]) == n_air + 1  # the throw plus each frame in the air
        assert all(p is None or 0 <= p <= 1 for p in h["live"]["cp"])
        assert all(len(p["xy"]) == 2 * h["n_frames"] for p in h["players"])
        assert not math.isnan(h["land"][0])
