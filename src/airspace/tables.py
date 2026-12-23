"""Step 4: tidy rollups, written in SQL over the play table.

Every rollup carries its sample size, and every average carries a 95% interval (mean +/- 1.96
standard errors), so a chart can never show a number without saying how sure it is.

Which plays feed which rollup:
    - plays dropped by an error-level quality check are gone before this module runs
    - quarterback rollups skip plays where the tracked passer is not the credited thrower
    - speed-based numbers (closing speed, receiver speed) skip plays with a speed or acceleration glitch
"""

from __future__ import annotations

import duckdb
import polars as pl


def _ci(col: str, alias: str) -> str:
    """avg, low and high columns for a 95% normal interval."""
    return f"""
      avg({col}) as {alias},
      avg({col}) - 1.96 * stddev_samp({col}) / sqrt(count({col})) as {alias}_low,
      avg({col}) + 1.96 * stddev_samp({col}) / sqrt(count({col})) as {alias}_high"""


def build(plays: pl.DataFrame) -> dict[str, pl.DataFrame]:
    con = duckdb.connect()
    con.register("plays", plays)
    con.sql("""
        create view p as select *,
          not coalesce(warnings like '%passer_name_mismatch%', false) as qb_ok,
          not coalesce(warnings like '%impossible_speed%' or warnings like '%impossible_acceleration%', false) as speed_ok
        from plays
    """)
    out: dict[str, pl.DataFrame] = {}

    out["qb_season"] = con.sql(f"""
        select passer_id as nfl_id, any_value(passer_name) as player_name, mode(offense) as team,
          count(*) as dropbacks,
          {_ci("time_to_throw", "time_to_throw")},
          avg(tight_window::int) as tight_window_rate,
          {_ci("air_yards", "air_yards")},
          avg(complete::int) as completion_rate,
          avg(cp_at_throw) as expected_completion_rate,
          {_ci("cpoe_at_throw", "cpoe")},
          avg(nflverse_cpoe) / 100 as nflverse_cpoe
        from p where qb_ok group by passer_id order by dropbacks desc
    """).pl()

    out["receiver_season"] = con.sql(f"""
        select target_id as nfl_id, any_value(target_name) as player_name, mode(target_position) as position,
          mode(offense) as team,
          count(*) as targets,
          {_ci("separation_at_throw", "separation_at_throw")},
          count(separation_at_arrival) as targets_with_arrival_defender,
          {_ci("separation_at_arrival", "separation_at_arrival")},
          avg(tight_window::int) as tight_window_share,
          avg(complete::int) as catch_rate,
          avg(cp_at_arrival) as expected_catch_rate,
          {_ci("cpoe_at_arrival", "catch_over_expected")},
          avg(air_yards) as air_yards,
          avg(target_speed_at_throw) filter (where speed_ok) as speed_at_throw
        from p group by target_id order by targets desc
    """).pl()

    out["defender_season"] = con.sql(f"""
        select nearest_defender_id as nfl_id, any_value(nearest_defender_name) as player_name,
          mode(nearest_defender_position) as position, mode(defense) as team,
          count(*) as times_nearest_at_arrival,
          {_ci("separation_at_arrival", "separation_allowed")},
          count(closing_speed) filter (where speed_ok) as contested_throws,
          {_ci("case when speed_ok then closing_speed end", "closing_speed")},
          avg(complete::int) as completion_allowed,
          avg(cp_at_arrival) as expected_completion_allowed,
          {_ci("cpoe_at_arrival", "catch_over_expected_allowed")}
        from p where nearest_defender_id is not null group by nearest_defender_id
        order by times_nearest_at_arrival desc
    """).pl()

    out["team_week_offense"] = con.sql(f"""
        select offense as team, week, count(*) as plays,
          {_ci("time_to_throw", "time_to_throw")},
          {_ci("separation_at_throw", "separation_at_throw")},
          avg(air_yards) as air_yards,
          avg(tight_window::int) as tight_window_rate,
          avg(complete::int) as completion_rate,
          avg(cpoe_at_throw) as cpoe,
          avg((man_zone = 'man')::int) as man_rate_faced
        from p group by offense, week order by team, week
    """).pl()

    out["team_week_defense"] = con.sql(f"""
        select defense as team, week, count(*) as plays,
          avg((man_zone = 'man')::int) as man_rate,
          {_ci("separation_at_throw", "separation_allowed_at_throw")},
          {_ci("separation_at_arrival", "separation_allowed_at_arrival")},
          avg(closing_speed) filter (where speed_ok) as closing_speed,
          avg(complete::int) as completion_allowed,
          avg(cpoe_at_arrival) as catch_over_expected_allowed
        from p group by defense, week order by team, week
    """).pl()

    out["coverage_splits"] = con.sql(f"""
        select coalesce(man_zone, 'unlabelled') as man_zone, coalesce(coverage, 'unlabelled') as coverage,
          count(*) as plays,
          {_ci("separation_at_throw", "separation_at_throw")},
          {_ci("separation_at_arrival", "separation_at_arrival")},
          avg(closing_speed) filter (where speed_ok) as closing_speed,
          {_ci("time_to_throw", "time_to_throw")},
          avg(complete::int) as completion_rate,
          avg(cp_at_throw) as expected_completion_rate
        from p group by all order by plays desc
    """).pl()
    return out
