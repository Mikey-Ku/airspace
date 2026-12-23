"""Builds the JSON the game center reads (web/public/data).

Published tracking is limited by rule, because the Big Data Bowl data is for non-commercial use:
    highlights   frames only for the plays in data/plays/published_plays.csv (scripts/export_plays.py),
                 at most MAX_PUBLISHED_PLAYS plays (checked in tests/test_derived.py)
    full games   the GAMES closest games (final margin <= MAX_MARGIN) with the most tracked pass plays,
                 no team repeated, published as nflverse play-by-play only: a game's tracked plays carry
                 frames only if they are also highlights
Everything else published is aggregate (season tables) or comes from nflverse play-by-play.
"""

from __future__ import annotations

import math

import duckdb
import polars as pl

GAMES = 3
MAX_MARGIN = 3
MAX_PUBLISHED_PLAYS = 40

FEED_COLS = [
    "play_id", "qtr", "time", "down", "ydstogo", "yrdln", "posteam", "defteam", "play_type", "desc",
    "yards_gained", "epa", "home_wp", "total_home_score", "total_away_score", "passer_player_name",
    "receiver_player_name", "rusher_player_name", "pass_attempt", "complete_pass", "interception", "sack",
    "rush_attempt", "touchdown", "passing_yards", "receiving_yards", "rushing_yards", "qb_scramble", "penalty",
]  # fmt: skip

SUMMARY_COLS = [
    "passer_name", "target_name", "nearest_defender_name", "time_to_throw", "separation_at_throw",
    "separation_at_arrival", "closing_speed", "air_yards", "air_time", "cp_at_throw", "cp_at_arrival", "complete",
    "interception", "man_zone", "coverage", "pressure", "route", "formation", "pass_rushers", "tight_window",
]  # fmt: skip


def pick_games(con: duckdb.DuckDBPyConnection, n: int = GAMES, max_margin: int = MAX_MARGIN) -> pl.DataFrame:
    """The rule for which full games are published. Deterministic: ties break on game_id."""
    close = con.sql(f"""
        with t as (select game_id, count(distinct play_id) as tracked from inp group by 1),
             g as (select cast(old_game_id as bigint) as game_id, any_value(home_team) as home,
                          any_value(away_team) as away, any_value("week") as wk,
                          max(total_home_score) as home_score, max(total_away_score) as away_score
                   from pbp group by 1)
        select g.*, t.tracked from g join t using (game_id)
        where abs(home_score - away_score) <= {max_margin}
        order by tracked desc, game_id
    """).pl()
    picked, teams = [], set()
    for r in close.iter_rows(named=True):
        if r["home"] in teams or r["away"] in teams:
            continue
        picked.append(r)
        teams |= {r["home"], r["away"]}
        if len(picked) == n:
            break
    return pl.DataFrame(picked)


def _clean(v):
    if isinstance(v, float):
        return None if math.isnan(v) else round(v, 4)
    return v


def _records(df: pl.DataFrame) -> list[dict]:
    return [{k: _clean(v) for k, v in r.items()} for r in df.iter_rows(named=True)]


def play_frames(con: duckdb.DuckDBPyConnection, keys: pl.DataFrame) -> pl.DataFrame:
    """Normalised positions for the given plays, before the throw and in the air, one row per player per frame.
    frame counts from 1 at the snap; the throw is frame n_pre."""
    con.register("keys_df", keys.select("game_id", "play_id"))
    return con.sql("""
        with n as (select game_id, play_id, max(frame_id) as n_pre from inp group by all)
        select i.game_id, i.play_id, i.nfl_id, i.frame_id as frame, i.xn as x, i.yn as y, false as air
        from inp_n i join keys_df using (game_id, play_id)
        union all
        select o.game_id, o.play_id, o.nfl_id, n.n_pre + o.frame_id, o.xn, o.yn, true
        from out_n o join keys_df using (game_id, play_id) join n using (game_id, play_id)
    """).pl()


def play_json(
    plays: pl.DataFrame, frames: pl.DataFrame, roster: pl.DataFrame, live: pl.DataFrame
) -> dict[tuple[int, int], dict]:
    """One compact object per play: roster, per-player flat [x, y, x, y, ...] arrays (null where not tracked),
    the live probability series from the throw to arrival, and the play's summary numbers."""
    out = {}
    for key, fr in frames.group_by(["game_id", "play_id"], maintain_order=True):
        key = (int(key[0]), int(key[1]))
        p = plays.filter((pl.col("game_id") == key[0]) & (pl.col("play_id") == key[1])).row(0, named=True)
        r = roster.filter((pl.col("game_id") == key[0]) & (pl.col("play_id") == key[1]))
        n_frames = int(fr["frame"].max())
        n_pre = int(fr.filter(~pl.col("air"))["frame"].max())
        players = []
        for pr in r.sort("player_side", "player_role", "nfl_id").iter_rows(named=True):
            s = fr.filter(pl.col("nfl_id") == pr["nfl_id"]).sort("frame")
            xy: list[float | None] = [None] * (2 * n_frames)
            for f, x, y in s.select("frame", "x", "y").iter_rows():
                xy[2 * (f - 1)] = round(x, 2)
                xy[2 * (f - 1) + 1] = round(y, 2)
            players.append(
                {
                    "id": pr["nfl_id"],
                    "name": pr["player_name"],
                    "pos": pr["player_position"],
                    "side": "off" if pr["player_side"] == "Offense" else "def",
                    "role": pr["player_role"],
                    "xy": xy,
                }
            )
        lv = live.filter((pl.col("game_id") == key[0]) & (pl.col("play_id") == key[1])).sort("frame")
        out[key] = {
            "game_id": key[0],
            "play_id": key[1],
            "week": p["week"],
            "offense": p["offense"],
            "defense": p["defense"],
            "down": p["down"],
            "ydstogo": p["ydstogo"],
            "los": p["line_of_scrimmage"],
            "land": [round(p["land_x"], 2), round(p["land_y"], 2)],
            "n_frames": n_frames,
            "n_pre": n_pre,
            "players": players,
            "live": {
                "cp": [_clean(v) for v in lv["cp_live"].to_list()],
                "sep": [_clean(v) for v in lv["sep_now"].to_list()],
            },
            "summary": {c: _clean(p[c]) for c in SUMMARY_COLS},
            "description": p["description"],
        }
    return out


def game_json(meta: dict, pbp_game: pl.DataFrame, tracked: dict[tuple[int, int], dict]) -> dict:
    feed = (
        pbp_game.filter(pl.col("play_type").is_not_null())
        .sort("order_sequence")  # play_id is not always chronological (an iced-kick timeout can follow the kick)
        .select(FEED_COLS)
        .with_columns(pl.col("play_id").cast(pl.Int64))
    )
    rows = _records(feed)
    gid = int(meta["game_id"])
    for r in rows:
        r["tracked"] = (gid, r["play_id"]) in tracked
    return {
        "meta": {
            "game_id": gid,
            "week": meta["wk"],
            "home": meta["home"],
            "away": meta["away"],
            "home_score": meta["home_score"],
            "away_score": meta["away_score"],
            "date": pbp_game["game_date"][0],
            "stadium": pbp_game["stadium"][0],
            "roof": pbp_game["roof"][0],
        },
        "feed": rows,
        "plays": {str(k[1]): v for k, v in tracked.items() if k[0] == gid},
    }


def season_json(tables: dict[str, pl.DataFrame]) -> dict[str, list[dict]]:
    return {name: _records(df) for name, df in tables.items()}
