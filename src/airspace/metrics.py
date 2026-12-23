"""Step 4: per-play and per-player-play metrics, in SQL.

Coordinates are flipped so the offense always moves toward +x (x 0-120 with goal lines at 10 and
110, y 0-53.3). The last input frame is the throw; the last output frame is when the ball arrives.

Metric definitions (also in docs/DATA_DICTIONARY.md):
    separation_at_throw     yards from the targeted receiver to the nearest defender at the throw
    separation_at_arrival   the same when the ball arrives (only defenders tracked in the air)
    closing_speed           (separation_at_throw - separation_at_arrival) / air_time, yd/s;
                            positive means the defense closed the gap while the ball was in the air.
                            Only on contested throws: ball lands in bounds and the nearest defender
                            ends within MAX_CONTESTED yards (otherwise it measures a defender peeling
                            off, not closing)
    time_to_throw           snap to release in seconds: input frames / 10 minus an offset measured
                            against nflverse's published time to throw (see TTT_OFFSET)
    tight_window            separation_at_throw under 1 yard
    air_yards               landing spot minus line of scrimmage, yards downfield
    air_time                frames in the air / 10, seconds
"""

from __future__ import annotations

import duckdb

HZ = 10.0
FIELD_LENGTH = 120.0
FIELD_WIDTH = 53.3
TIGHT_WINDOW = 1.0  # yards
MAX_CONTESTED = 15.0  # yards: closing speed only when the nearest defender ends within this of the receiver


def create_views(con: duckdb.DuckDBPyConnection) -> None:
    """Normalised tracking views: inp_n (snap to throw) and out_n (ball in the air)."""
    con.sql(f"""
        create or replace view inp_n as
        select *,
          case when play_direction = 'left' then {FIELD_LENGTH} - x else x end as xn,
          case when play_direction = 'left' then {FIELD_WIDTH} - y else y end as yn,
          case when play_direction = 'left' then {FIELD_LENGTH} - absolute_yardline_number
               else absolute_yardline_number end::double as los,
          case when play_direction = 'left' then {FIELD_LENGTH} - ball_land_x else ball_land_x end as blx,
          case when play_direction = 'left' then {FIELD_WIDTH} - ball_land_y else ball_land_y end as bly
        from inp
    """)
    con.sql("""
        create or replace view roster_play as
        select distinct game_id, play_id, nfl_id, player_name, player_position, player_side, player_role,
               play_direction
        from inp
    """)
    con.sql(f"""
        create or replace view out_n as
        select o.*, r.player_name, r.player_position, r.player_side, r.player_role,
          case when r.play_direction = 'left' then {FIELD_LENGTH} - o.x else o.x end as xn,
          case when r.play_direction = 'left' then {FIELD_WIDTH} - o.y else o.y end as yn
        from outp o join roster_play r using (game_id, play_id, nfl_id)
    """)


def player_play(con: duckdb.DuckDBPyConnection) -> duckdb.DuckDBPyRelation:
    """One row per tracked player per play: where they were relative to the targeted receiver."""
    create_views(con)
    return con.sql("""
        with throw_f as (select game_id, play_id, max(frame_id) as f from inp group by all),
             arrive_f as (select game_id, play_id, max(frame_id) as f from outp group by all),
             at_throw as (
               select i.* from inp_n i join throw_f t using (game_id, play_id) where i.frame_id = t.f),
             at_arrival as (
               select o.* from out_n o join arrive_f a using (game_id, play_id) where o.frame_id = a.f),
             tgt_throw as (select game_id, play_id, xn as tx, yn as ty from at_throw
                           where player_role = 'Targeted Receiver'),
             tgt_arr as (select game_id, play_id, xn as tx, yn as ty from at_arrival
                         where player_role = 'Targeted Receiver'),
             peak as (select game_id, play_id, nfl_id, max(s) as max_speed from inp group by all),
             base as (
               select t.game_id, t.play_id, t.nfl_id, t.player_name, t.player_position, t.player_side,
                      t.player_role, t.player_to_predict, t.week,
                      t.xn as x_at_throw, t.yn as y_at_throw, t.s as speed_at_throw, p.max_speed,
                      sqrt(power(t.xn - g.tx, 2) + power(t.yn - g.ty, 2)) as dist_to_target_at_throw,
                      a.xn as x_at_arrival, a.yn as y_at_arrival,
                      sqrt(power(a.xn - ga.tx, 2) + power(a.yn - ga.ty, 2)) as dist_to_target_at_arrival
               from at_throw t
               join tgt_throw g using (game_id, play_id)
               join peak p using (game_id, play_id, nfl_id)
               left join at_arrival a using (game_id, play_id, nfl_id)
               left join tgt_arr ga using (game_id, play_id)
             )
        select *,
          player_side = 'Defense' and dist_to_target_at_throw =
            min(dist_to_target_at_throw) filter (where player_side = 'Defense')
              over (partition by game_id, play_id) as nearest_at_throw,
          player_side = 'Defense' and dist_to_target_at_arrival =
            min(dist_to_target_at_arrival) filter (where player_side = 'Defense')
              over (partition by game_id, play_id) as nearest_at_arrival
        from base
    """)


def measure_ttt_offset(con: duckdb.DuckDBPyConnection) -> float:
    """Median of (input frames / 10) minus nflverse's time_to_throw: how far the input runs past release."""
    return con.sql("""
        with t as (select game_id, play_id, max(frame_id) / 10.0 as raw from inp group by all)
        select median(t.raw - q.time_to_throw)
        from t join part q on q.old_game_id::bigint = t.game_id and q.play_id::bigint = t.play_id
        where q.time_to_throw is not null
    """).fetchall()[0][0]


def plays(con: duckdb.DuckDBPyConnection, pp: duckdb.DuckDBPyRelation, ttt_offset: float) -> duckdb.DuckDBPyRelation:
    """One row per play: geometry from player_play, context and outcome from nflverse."""
    con.register("pp", pp)
    return con.sql(f"""
        with g as (
          select game_id, play_id,
                 any_value(week) as week,
                 any_value(nfl_id) filter (where player_role = 'Passer') as passer_id,
                 any_value(player_name) filter (where player_role = 'Passer') as passer_name,
                 any_value(nfl_id) filter (where player_role = 'Targeted Receiver') as target_id,
                 any_value(player_name) filter (where player_role = 'Targeted Receiver') as target_name,
                 any_value(player_position) filter (where player_role = 'Targeted Receiver') as target_position,
                 any_value(speed_at_throw) filter (where player_role = 'Targeted Receiver') as target_speed_at_throw,
                 min(dist_to_target_at_throw) filter (where player_side = 'Defense') as separation_at_throw,
                 min(dist_to_target_at_arrival) filter (where player_side = 'Defense') as separation_at_arrival,
                 any_value(nfl_id) filter (where nearest_at_arrival) as nearest_defender_id,
                 any_value(player_name) filter (where nearest_at_arrival) as nearest_defender_name,
                 any_value(player_position) filter (where nearest_at_arrival) as nearest_defender_position,
                 any_value(x_at_throw) filter (where player_role = 'Passer') as qb_x,
                 any_value(y_at_throw) filter (where player_role = 'Passer') as qb_y,
                 count(*) filter (where player_side = 'Defense') as defenders_tracked,
                 count(*) filter (where player_side = 'Defense' and dist_to_target_at_arrival <= 2) as defenders_within_2yd
          from pp group by all
        ),
        f as (select game_id, play_id, max(frame_id) as n_in, any_value(num_frames_output) as n_out,
                     any_value(los) as los, any_value(blx) as blx, any_value(bly) as bly
              from inp_n group by all)
        select g.*,
          f.n_in / {HZ} - {ttt_offset} as time_to_throw,
          f.n_out / {HZ} as air_time,
          f.blx - f.los as air_yards,
          f.blx as land_x, f.bly as land_y,
          sqrt(power(f.blx - g.qb_x, 2) + power(f.bly - g.qb_y, 2)) as throw_distance,
          least(f.bly, {FIELD_WIDTH} - f.bly) as land_dist_to_sideline,
          f.blx between 0 and {FIELD_LENGTH} and f.bly between 0 and {FIELD_WIDTH} as lands_in_bounds,
          f.los as line_of_scrimmage,
          case when g.separation_at_arrival <= {MAX_CONTESTED}
                    and f.blx between 0 and {FIELD_LENGTH} and f.bly between 0 and {FIELD_WIDTH}
               then (g.separation_at_throw - g.separation_at_arrival) / (f.n_out / {HZ}) end as closing_speed,
          g.separation_at_throw < {TIGHT_WINDOW} as tight_window,
          p.posteam as offense, p.defteam as defense, p.down, p.ydstogo, p.qtr, p.yardline_100,
          p.complete_pass = 1 as complete, p.interception = 1 as interception,
          p.yards_gained, p.epa, p.cp as nflverse_cp, p.cpoe as nflverse_cpoe,
          p.pass_location, p."desc" as description,
          case q.defense_man_zone_type when 'MAN_COVERAGE' then 'man' when 'ZONE_COVERAGE' then 'zone' end as man_zone,
          nullif(q.defense_coverage_type, '') as coverage,
          q.was_pressure as pressure, nullif(q.route, '') as route, q.offense_formation as formation,
          q.number_of_pass_rushers as pass_rushers,
          q.time_to_throw as nflverse_time_to_throw
        from g join f using (game_id, play_id)
        left join pbp p on p.old_game_id::bigint = g.game_id and p.play_id::bigint = g.play_id
        left join part q on q.old_game_id::bigint = g.game_id and q.play_id::bigint = g.play_id
    """)
