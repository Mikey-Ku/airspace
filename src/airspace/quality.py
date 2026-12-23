"""Step 2: checks a stats team would run before publishing a number.

Each check is one SQL query over the views from `airspace.db` (inp, outp, pbp, part) that returns
the rows it flags as (game_id, play_id, nfl_id, detail). nfl_id is NULL for play-level checks.

Severity:
    error  the play is dropped from the cleaned tables
    warn   the play is kept, but the flag is stored so a metric can exclude it
    info   context only (for example a play nflverse has that the tracking does not)

Thresholds come from physics, not from the data's own tails: the fastest NFL ball carriers are
timed near 22 mph (10.8 yd/s), so 12 yd/s (24.5 mph) is impossible for a person, and elite
sprinters peak near 10 yd/s^2, so 12 yd/s^2 is treated as a tracking glitch.
"""

from __future__ import annotations

from dataclasses import dataclass

import duckdb
import polars as pl

MAX_SPEED = 12.0  # yd/s, about 24.5 mph
MAX_ACCEL = 12.0  # yd/s^2
FIELD_X = (0.0, 120.0)
FIELD_Y = (0.0, 53.3)
OFF_FIELD_MARGIN = 3.0  # yards past the boundary before a position counts as impossible
MIN_COVERAGE_SHARE = 0.5  # a game where tracking has under half of nflverse's pass attempts


@dataclass(frozen=True)
class Check:
    name: str
    severity: str  # error | warn | info
    level: str  # frame | player-play | play | game
    description: str
    sql: str


# Small helper for name matching: lower case, no punctuation, no Jr./Sr./II/III/IV/V.
NORMALIZE_NAME = """
create or replace macro norm_name(n) as
  trim(regexp_replace(
    regexp_replace(replace(lower(n), '-', ' '), '[^a-z ]', '', 'g'),
    ' (jr|sr|ii|iii|iv|v)$', ''));
create or replace macro last_name(n) as split_part(norm_name(n), ' ', -1);
create or replace macro short_name(n) as left(norm_name(n), 1) || '.' || last_name(n);
"""

CHECKS: list[Check] = [
    Check(
        "duplicate_frames",
        "error",
        "frame",
        "The same player appears twice in the same frame.",
        """
        select game_id, play_id, nfl_id, 'frame ' || frame_id || ' x' || count(*) as detail
        from inp group by game_id, play_id, nfl_id, frame_id having count(*) > 1
        union all
        select game_id, play_id, nfl_id, 'air frame ' || frame_id || ' x' || count(*)
        from outp group by game_id, play_id, nfl_id, frame_id having count(*) > 1
        """,
    ),
    Check(
        "missing_frames",
        "error",
        "player-play",
        "A player's frames have a gap, or do not start at frame 1.",
        """
        select game_id, play_id, nfl_id,
               'frames ' || min(frame_id) || '-' || max(frame_id) || ', ' || count(*) || ' rows' as detail
        from inp group by all
        having max(frame_id) - min(frame_id) + 1 <> count(*) or min(frame_id) <> 1
        union all
        select game_id, play_id, nfl_id,
               'air frames ' || min(frame_id) || '-' || max(frame_id) || ', ' || count(*) || ' rows'
        from outp group by all
        having max(frame_id) - min(frame_id) + 1 <> count(*) or min(frame_id) <> 1
        """,
    ),
    Check(
        "players_drop_out",
        "warn",
        "player-play",
        "A player stops being tracked before the throw while others continue.",
        """
        with last as (select game_id, play_id, max(frame_id) as f from inp group by all)
        select i.game_id, i.play_id, i.nfl_id, 'last frame ' || max(i.frame_id) || ' of ' || any_value(l.f)
        from inp i join last l using (game_id, play_id)
        group by i.game_id, i.play_id, i.nfl_id having max(i.frame_id) < any_value(l.f)
        """,
    ),
    Check(
        "impossible_speed",
        "warn",
        "frame",
        f"Tracked speed above {MAX_SPEED} yd/s (input `s`, or speed implied by positions in the air).",
        f"""
        select game_id, play_id, nfl_id, 'frame ' || frame_id || ': ' || round(s, 2) || ' yd/s' as detail
        from inp where s > {MAX_SPEED}
        union all
        select game_id, play_id, nfl_id, 'air frame ' || frame_id || ': ' || round(v, 2) || ' yd/s'
        from (
          select *, sqrt(power(x - lag(x) over w, 2) + power(y - lag(y) over w, 2)) * 10 as v
          from outp window w as (partition by game_id, play_id, nfl_id order by frame_id)
        ) where v > {MAX_SPEED}
        """,
    ),
    Check(
        "impossible_acceleration",
        "warn",
        "frame",
        f"Tracked acceleration above {MAX_ACCEL} yd/s^2.",
        f"""
        select game_id, play_id, nfl_id, 'frame ' || frame_id || ': ' || round(a, 2) || ' yd/s^2' as detail
        from inp where a > {MAX_ACCEL}
        """,
    ),
    Check(
        "off_field",
        "warn",
        "frame",
        f"A player more than {OFF_FIELD_MARGIN} yards outside the field.",
        f"""
        select game_id, play_id, nfl_id, 'frame ' || frame_id || ' at (' || round(x, 1) || ', ' || round(y, 1) || ')'
        from (select game_id, play_id, nfl_id, frame_id, x, y from inp
              union all select game_id, play_id, nfl_id, frame_id, x, y from outp)
        where x < {FIELD_X[0] - OFF_FIELD_MARGIN} or x > {FIELD_X[1] + OFF_FIELD_MARGIN}
           or y < {FIELD_Y[0] - OFF_FIELD_MARGIN} or y > {FIELD_Y[1] + OFF_FIELD_MARGIN}
        """,
    ),
    Check(
        "ball_lands_off_field",
        "info",
        "play",
        "The ball's landing spot is outside the field (usually a throwaway).",
        f"""
        select distinct game_id, play_id, null::bigint as nfl_id,
               'lands at (' || round(ball_land_x, 1) || ', ' || round(ball_land_y, 1) || ')'
        from inp
        where ball_land_x < {FIELD_X[0]} or ball_land_x > {FIELD_X[1]}
           or ball_land_y < {FIELD_Y[0]} or ball_land_y > {FIELD_Y[1]}
        """,
    ),
    Check(
        "missing_passer",
        "error",
        "play",
        "No player has the Passer role.",
        """
        select game_id, play_id, null::bigint, 'no passer' from inp group by all
        having count(*) filter (where player_role = 'Passer') = 0
        """,
    ),
    Check(
        "missing_target",
        "error",
        "play",
        "No player has the Targeted Receiver role, or more than one does.",
        """
        select game_id, play_id, null::bigint,
               count(distinct nfl_id) filter (where player_role = 'Targeted Receiver') || ' targets'
        from inp group by all
        having count(distinct nfl_id) filter (where player_role = 'Targeted Receiver') <> 1
        """,
    ),
    Check(
        "missing_defense",
        "error",
        "play",
        "No defender is tracked, so separation cannot be measured.",
        """
        select game_id, play_id, null::bigint, 'no defenders' from inp group by all
        having count(*) filter (where player_side = 'Defense') = 0
        """,
    ),
    Check(
        "inconsistent_play_fields",
        "error",
        "play",
        "Direction, line of scrimmage, landing spot or air frames change within one play.",
        """
        select game_id, play_id, null::bigint, 'values change within the play' from inp group by all
        having count(distinct play_direction) > 1 or count(distinct absolute_yardline_number) > 1
            or count(distinct ball_land_x) > 1 or count(distinct num_frames_output) > 1
        """,
    ),
    Check(
        "air_frames_mismatch",
        "error",
        "play",
        "num_frames_output disagrees with the frames actually in the output file.",
        """
        with i as (select distinct game_id, play_id, num_frames_output as n from inp),
             o as (select game_id, play_id, max(frame_id) as f from outp group by all)
        select i.game_id, i.play_id, null::bigint, 'says ' || i.n || ', has ' || coalesce(o.f, 0)
        from i left join o using (game_id, play_id) where o.f is distinct from i.n
        """,
    ),
    Check(
        "not_a_pass_in_pbp",
        "error",
        "play",
        "nflverse does not list this play as a pass attempt (missing, a sack, or a run).",
        """
        with t as (select distinct game_id, play_id from inp)
        select t.game_id, t.play_id, null::bigint,
               coalesce(p.play_type, 'missing from play-by-play')
        from t left join pbp p on p.old_game_id::bigint = t.game_id and p.play_id::bigint = t.play_id
        where p.play_id is null or coalesce(p.pass_attempt, 0) <> 1 or coalesce(p.sack, 0) = 1
        """,
    ),
    Check(
        "passer_name_mismatch",
        "warn",
        "play",
        "The tracked passer is not the player nflverse credits with the throw (last names differ).",
        """
        with q as (select distinct game_id, play_id, player_name from inp where player_role = 'Passer')
        select q.game_id, q.play_id, null::bigint, q.player_name || ' vs ' || coalesce(p.passer_player_name, 'none')
        from q join pbp p on p.old_game_id::bigint = q.game_id and p.play_id::bigint = q.play_id
        where p.passer_player_name is not null and
              last_name(q.player_name) <> last_name(regexp_replace(p.passer_player_name, '^[A-Za-z]+\\.', ''))
        """,
    ),
    Check(
        "target_name_mismatch",
        "warn",
        "play",
        "The tracked targeted receiver is not the receiver nflverse names (last names differ).",
        """
        with q as (select distinct game_id, play_id, player_name from inp where player_role = 'Targeted Receiver')
        select q.game_id, q.play_id, null::bigint, q.player_name || ' vs ' || coalesce(p.receiver_player_name, 'none')
        from q join pbp p on p.old_game_id::bigint = q.game_id and p.play_id::bigint = q.play_id
        where p.receiver_player_name is not null and
              last_name(q.player_name) <> last_name(regexp_replace(p.receiver_player_name, '^[A-Za-z]+\\.', ''))
        """,
    ),
    Check(
        "player_not_on_field_per_nflverse",
        "warn",
        "player-play",
        "A tracked player is not in nflverse's list of the 22 players on that play (matched on first initial and last name, then any part of the surname, so Kam/Kamren Curl, Sauce/Ahmad Gardner and Tryon/Tryon-Shoyinka agree).",
        """
        with q as (select distinct game_id, play_id, nfl_id, player_name, player_side from inp),
             p as (select old_game_id::bigint as game_id, play_id::bigint as play_id,
                          list_transform(string_split(offense_names, ';'), lambda n: short_name(n)) as off,
                          list_transform(string_split(defense_names, ';'), lambda n: short_name(n)) as def,
                          flatten(list_transform(string_split(offense_names, ';'), lambda n: string_split(norm_name(n), ' ')[2:])) as off_last,
                          flatten(list_transform(string_split(defense_names, ';'), lambda n: string_split(norm_name(n), ' ')[2:])) as def_last
                   from part)
        select q.game_id, q.play_id, q.nfl_id, q.player_name || ' (' || q.player_side || ')'
        from q join p using (game_id, play_id)
        where p.off is not null and p.def is not null and
              not list_contains(case when q.player_side = 'Offense' then p.off else p.def end,
                                short_name(q.player_name))
          and not list_has_any(case when q.player_side = 'Offense' then p.off_last else p.def_last end,
                               string_split(norm_name(q.player_name), ' ')[2:])
        """,
    ),
    Check(
        "game_coverage_low",
        "info",
        "game",
        f"Tracking has under {MIN_COVERAGE_SHARE:.0%} of the pass attempts nflverse lists for a game.",
        f"""
        with t as (select game_id, count(distinct play_id) as tracked from inp group by all),
             p as (select old_game_id::bigint as game_id,
                          count(*) filter (where pass_attempt = 1 and sack = 0 and coalesce(qb_scramble, 0) = 0) as passes
                   from pbp where season_type = 'REG' group by all)
        select t.game_id, null::bigint, null::bigint, t.tracked || ' of ' || p.passes || ' pass attempts'
        from t join p using (game_id) where t.tracked < {MIN_COVERAGE_SHARE} * p.passes
        """,
    ),
]


def run(con: duckdb.DuckDBPyConnection) -> pl.DataFrame:
    """Run every check. One row per flag: check, severity, level, game_id, play_id, nfl_id, detail."""
    con.sql(NORMALIZE_NAME)
    frames = []
    for c in CHECKS:
        df = con.sql(c.sql).pl()
        df.columns = ["game_id", "play_id", "nfl_id", "detail"]
        frames.append(
            df.with_columns(
                pl.lit(c.name).alias("check"),
                pl.lit(c.severity).alias("severity"),
                pl.lit(c.level).alias("level"),
                pl.col("game_id").cast(pl.Int64),
                pl.col("play_id").cast(pl.Int64),
                pl.col("nfl_id").cast(pl.Int64),
                pl.col("detail").cast(pl.Utf8),
            )
        )
    cols = ["check", "severity", "level", "game_id", "play_id", "nfl_id", "detail"]
    return pl.concat([f.select(cols) for f in frames])


def dropped_plays(flags: pl.DataFrame) -> pl.DataFrame:
    """Plays with at least one error-level flag."""
    return (
        flags.filter((pl.col("severity") == "error") & pl.col("play_id").is_not_null())
        .group_by("game_id", "play_id")
        .agg(pl.col("check").unique().sort().str.join(", ").alias("reasons"))
        .sort("game_id", "play_id")
    )
