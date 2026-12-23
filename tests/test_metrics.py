"""Metric geometry on hand-built plays where the right answer is known."""

from __future__ import annotations

import math

import duckdb
import polars as pl
import pytest

from airspace import metrics as M

GAME = 2023090700


def build(direction="right", defender_at_arrival=(62.0, 24.0), n_in=12, n_out=8, los=40, with_con=False):
    """Passer at x=35, receiver running to (60, 20), one defender. Positions given in the offense's frame
    and converted to raw coordinates for a left-moving play."""

    def raw(x, y):
        return (120 - x, 53.3 - y) if direction == "left" else (x, y)

    def row(nfl_id, name, side, role, f, x, y, s=6.0, predict=False):
        rx, ry = raw(x, y)
        blx, bly = raw(65.0, 20.0)
        return {
            "game_id": GAME, "play_id": 1, "player_to_predict": predict, "nfl_id": nfl_id, "frame_id": f,
            "play_direction": direction,
            "absolute_yardline_number": (120 - los) if direction == "left" else los,
            "player_name": name, "player_position": "QB" if role == "Passer" else "WR",
            "player_side": side, "player_role": role, "x": rx, "y": ry, "s": s, "a": 1.0, "dir": 0.0, "o": 0.0,
            "num_frames_output": n_out, "ball_land_x": blx, "ball_land_y": bly, "week": 1,
        }  # fmt: skip

    inp = []
    for f in range(1, n_in + 1):
        inp.append(row(1, "Passer", "Offense", "Passer", f, 35.0, 26.0))
        inp.append(row(2, "Target", "Offense", "Targeted Receiver", f, 50.0 + f * 10 / n_in, 20.0, s=8.0, predict=True))
        inp.append(row(3, "Defender", "Defense", "Defensive Coverage", f, 50.0 + f * 10 / n_in, 23.0, predict=True))
        inp.append(row(4, "Far", "Defense", "Defensive Coverage", f, 80.0, 45.0))
    out = []
    for f in range(1, n_out + 1):
        t = f / n_out
        tx, ty = raw(60.0 + 5 * t, 20.0)
        dx, dy = raw(60.0 + (defender_at_arrival[0] - 60.0) * t, 23.0 + (defender_at_arrival[1] - 23.0) * t)
        out.append({"game_id": GAME, "play_id": 1, "nfl_id": 2, "frame_id": f, "x": tx, "y": ty, "week": 1})
        out.append({"game_id": GAME, "play_id": 1, "nfl_id": 3, "frame_id": f, "x": dx, "y": dy, "week": 1})
    con = duckdb.connect()
    inp_df, out_df = pl.DataFrame(inp), pl.DataFrame(out)  # noqa: F841
    pbp_df = pl.DataFrame(  # noqa: F841
        [{"old_game_id": str(GAME), "play_id": 1.0, "posteam": "KC", "defteam": "DET", "down": 1, "ydstogo": 10,
          "qtr": 1, "yardline_100": 60, "complete_pass": 1, "interception": 0, "yards_gained": 25, "epa": 1.2,
          "cp": 0.6, "cpoe": 40.0, "pass_location": "left", "desc": "pass"}]
    )  # fmt: skip
    part_df = pl.DataFrame(  # noqa: F841
        [{"old_game_id": str(GAME), "play_id": 1.0, "defense_man_zone_type": "MAN_COVERAGE",
          "defense_coverage_type": "COVER_1", "was_pressure": False, "route": "GO", "offense_formation": "SHOTGUN",
          "number_of_pass_rushers": 4, "time_to_throw": 1.0}]
    )  # fmt: skip
    con.sql("create table inp as select * from inp_df")
    con.sql("create table outp as select * from out_df")
    con.sql("create table pbp as select * from pbp_df")
    con.sql("create table part as select * from part_df")
    pp = M.player_play(con).pl()
    plays = M.plays(con, con.from_arrow(pp.to_arrow()), 0.2).pl()
    if with_con:
        return con, plays
    return pp, plays.row(0, named=True)


@pytest.mark.parametrize("direction", ["right", "left"])
def test_separation_and_air_metrics(direction):
    pp, p = build(direction)
    assert p["separation_at_throw"] == pytest.approx(3.0)  # defender 3 yards beside the receiver
    assert p["separation_at_arrival"] == pytest.approx(math.hypot(65 - 62, 20 - 24))  # 5.0
    assert p["air_time"] == pytest.approx(0.8)
    assert p["closing_speed"] == pytest.approx((3.0 - 5.0) / 0.8)
    assert p["air_yards"] == pytest.approx(65.0 - 40.0)
    assert p["throw_distance"] == pytest.approx(math.hypot(65 - 35, 20 - 26))
    assert p["land_dist_to_sideline"] == pytest.approx(20.0)
    assert p["time_to_throw"] == pytest.approx(12 / 10 - 0.2)
    assert p["nearest_defender_name"] == "Defender"
    assert p["tight_window"] is False
    assert p["offense"] == "KC" and p["man_zone"] == "man"


def test_flip_gives_identical_numbers():
    _, right = build("right")
    _, left = build("left")
    for k in ("separation_at_throw", "separation_at_arrival", "closing_speed", "air_yards", "throw_distance"):
        assert right[k] == pytest.approx(left[k])


def test_closing_speed_only_on_contested_throws():
    _, p = build(defender_at_arrival=(62.0, 45.0))  # defender peels 25 yards away
    assert p["separation_at_arrival"] > M.MAX_CONTESTED
    assert p["closing_speed"] is None


def test_tight_window():
    _, p = build(defender_at_arrival=(65.0, 20.5))
    assert p["separation_at_arrival"] == pytest.approx(0.5)
    assert p["closing_speed"] == pytest.approx((3.0 - 0.5) / 0.8)


def test_player_play_rows():
    pp, _ = build()
    assert pp.height == 4
    far = pp.filter(pl.col("player_name") == "Far").row(0, named=True)
    assert far["dist_to_target_at_arrival"] is None  # not tracked in the air
    assert far["nearest_at_throw"] is False
    assert pp.filter(pl.col("nearest_at_arrival"))["player_name"].to_list() == ["Defender"]
