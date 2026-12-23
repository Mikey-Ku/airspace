"""Each quality check against a small synthetic play: silent on a clean play, and it flags the
fault planted for it. Runs in CI without the raw data."""

from __future__ import annotations

import duckdb
import polars as pl
import pytest

from airspace import quality

GAME = 2023090700


def _player(play_id, nfl_id, name, side, role, frames, x0=50.0, y0=20.0, speed=5.0, accel=1.0, predict=False):
    return [
        dict(
            game_id=GAME,
            play_id=play_id,
            player_to_predict=predict,
            nfl_id=nfl_id,
            frame_id=f,
            play_direction="right",
            absolute_yardline_number=40,
            player_name=name,
            player_position="QB" if role == "Passer" else "WR",
            player_side=side,
            player_role=role,
            x=x0 + 0.5 * f,
            y=y0,
            s=speed,
            a=accel,
            dir=90.0,
            o=90.0,
            num_frames_output=3,
            ball_land_x=70.0,
            ball_land_y=25.0,
            week=1,
        )
        for f in frames
    ]


def clean_play(play_id=1):
    rows = []
    rows += _player(play_id, 1, "Patrick Mahomes", "Offense", "Passer", range(1, 6))
    rows += _player(play_id, 2, "Travis Kelce", "Offense", "Targeted Receiver", range(1, 6), predict=True)
    rows += _player(play_id, 3, "Kam Curl", "Defense", "Defensive Coverage", range(1, 6), predict=True)
    out = [
        dict(game_id=GAME, play_id=play_id, nfl_id=n, frame_id=f, x=60.0 + 0.5 * f, y=22.0, week=1)
        for n in (2, 3)
        for f in (1, 2, 3)
    ]
    pbp = dict(
        old_game_id=str(GAME),
        play_id=float(play_id),
        pass_attempt=1,
        sack=0,
        qb_scramble=0,
        play_type="pass",
        season_type="REG",
        passer_player_name="P.Mahomes",
        receiver_player_name="T.Kelce",
    )
    part = dict(
        old_game_id=str(GAME),
        play_id=float(play_id),
        offense_names="Patrick Mahomes;Travis Kelce",
        defense_names="Kamren Curl",
    )
    return rows, out, pbp, part


def connect(rows, out, pbp, part):
    con = duckdb.connect()
    for name, data in [("inp", rows), ("outp", out), ("pbp", pbp), ("part", part)]:
        df = pl.DataFrame(data)  # noqa: F841 (read by DuckDB through the local variable)
        con.sql(f"create table {name} as select * from df")
    return con


def flags_for(rows, out, pbp, part):
    return quality.run(connect(rows, out, pbp, part))


def checks(flags):
    return set(flags["check"].to_list())


def test_clean_play_has_no_flags():
    rows, out, pbp, part = clean_play()
    assert flags_for(rows, out, [pbp], [part]).height == 0


def test_duplicate_frame():
    rows, out, pbp, part = clean_play()
    rows.append(dict(rows[0]))
    assert "duplicate_frames" in checks(flags_for(rows, out, [pbp], [part]))


def test_air_frames_restarting_at_one_are_not_duplicates():
    rows, out, pbp, part = clean_play()
    assert "duplicate_frames" not in checks(flags_for(rows, out, [pbp], [part]))


def test_missing_frame():
    rows, out, pbp, part = clean_play()
    rows = [r for r in rows if not (r["nfl_id"] == 3 and r["frame_id"] == 3)]
    assert "missing_frames" in checks(flags_for(rows, out, [pbp], [part]))


def test_player_drops_out():
    rows, out, pbp, part = clean_play()
    rows = [r for r in rows if not (r["nfl_id"] == 3 and r["frame_id"] == 5)]
    found = checks(flags_for(rows, out, [pbp], [part]))
    assert "players_drop_out" in found
    assert "missing_frames" not in found


@pytest.mark.parametrize(
    "field,value,check",
    [
        ("s", 12.5, "impossible_speed"),
        ("a", 13.0, "impossible_acceleration"),
        ("y", 60.0, "off_field"),
    ],
)
def test_physical_limits(field, value, check):
    rows, out, pbp, part = clean_play()
    rows[0][field] = value
    assert check in checks(flags_for(rows, out, [pbp], [part]))


def test_speed_implied_by_air_positions():
    rows, out, pbp, part = clean_play()
    out[1]["x"] = out[0]["x"] + 2.0  # 2 yards in 0.1 s = 20 yd/s
    assert "impossible_speed" in checks(flags_for(rows, out, [pbp], [part]))


def test_ball_lands_off_field_is_info_only():
    rows, out, pbp, part = clean_play()
    for r in rows:
        r["ball_land_y"] = -2.0
    flags = flags_for(rows, out, [pbp], [part])
    assert checks(flags) == {"ball_lands_off_field"}
    assert quality.dropped_plays(flags).height == 0


@pytest.mark.parametrize(
    "role,check",
    [
        ("Passer", "missing_passer"),
        ("Targeted Receiver", "missing_target"),
        ("Defensive Coverage", "missing_defense"),
    ],
)
def test_missing_roles_drop_the_play(role, check):
    rows, out, pbp, part = clean_play()
    rows = [r for r in rows if r["player_role"] != role]
    flags = flags_for(rows, out, [pbp], [part])
    assert check in checks(flags)
    assert quality.dropped_plays(flags).height == 1


def test_inconsistent_play_fields():
    rows, out, pbp, part = clean_play()
    rows[0]["play_direction"] = "left"
    assert "inconsistent_play_fields" in checks(flags_for(rows, out, [pbp], [part]))


def test_air_frames_mismatch():
    rows, out, pbp, part = clean_play()
    out = [o for o in out if o["frame_id"] < 3]
    assert "air_frames_mismatch" in checks(flags_for(rows, out, [pbp], [part]))


def test_sack_is_not_a_pass():
    rows, out, pbp, part = clean_play()
    pbp["sack"] = 1
    assert "not_a_pass_in_pbp" in checks(flags_for(rows, out, [pbp], [part]))


def test_trick_play_passer_mismatch():
    rows, out, pbp, part = clean_play()
    pbp["passer_player_name"] = "K.Allen"
    assert "passer_name_mismatch" in checks(flags_for(rows, out, [pbp], [part]))


def test_receiver_nickname_with_same_surname_is_fine():
    rows, out, pbp, part = clean_play()
    pbp["receiver_player_name"] = "N.Kelce"  # nickname, different initial, same surname
    assert "target_name_mismatch" not in checks(flags_for(rows, out, [pbp], [part]))


def test_player_missing_from_participation():
    rows, out, pbp, part = clean_play()
    part["defense_names"] = "Someone Else"
    assert "player_not_on_field_per_nflverse" in checks(flags_for(rows, out, [pbp], [part]))


@pytest.mark.parametrize("listed", ["Kamren Curl", "Kam Curl Jr.", "Joe Curl-Smith"])
def test_participation_name_variants_match(listed):
    rows, out, pbp, part = clean_play()
    part["defense_names"] = listed
    assert "player_not_on_field_per_nflverse" not in checks(flags_for(rows, out, [pbp], [part]))


def test_game_coverage_low():
    rows, out, pbp, part = clean_play()
    extra = [dict(pbp, play_id=float(i)) for i in range(2, 6)]  # nflverse has 5 passes, tracking has 1
    assert "game_coverage_low" in checks(flags_for(rows, out, [pbp, *extra], [part]))
