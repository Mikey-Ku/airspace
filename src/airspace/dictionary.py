"""The data dictionary: one line per column of every published table.

A test fails if a published table gains a column that has no entry here, so the dictionary cannot
fall behind the data.
"""

from __future__ import annotations

from pathlib import Path

import polars as pl

COLUMNS: dict[str, str] = {
    # keys and people
    "game_id": "Game id (YYYYMMDDNN), as in the Big Data Bowl and nflverse",
    "play_id": "Play id within the game",
    "nfl_id": "Player id in the Big Data Bowl data",
    "week": "2023 regular-season week (1 to 18)",
    "player_name": "Player name as tracked",
    "player_position": "Position as tracked",
    "position": "Most common tracked position for the player",
    "player_side": "Offense or Defense",
    "player_role": "Passer, Targeted Receiver, Other Route Runner or Defensive Coverage",
    "player_to_predict": "True if the player is also tracked while the ball is in the air",
    "team": "Team abbreviation (most common one for a player)",
    "offense": "Offense team abbreviation (nflverse)",
    "defense": "Defense team abbreviation (nflverse)",
    "passer_id": "nfl_id of the tracked passer",
    "passer_name": "Name of the tracked passer",
    "target_id": "nfl_id of the targeted receiver",
    "target_name": "Name of the targeted receiver",
    "target_position": "Position of the targeted receiver",
    "nearest_defender_id": "nfl_id of the defender closest to the receiver when the ball arrives",
    "nearest_defender_name": "Name of that defender",
    "nearest_defender_position": "Position of that defender",
    # geometry (yards, offense moving toward +x)
    "x_at_throw": "Player x at the throw, yards, offense moving toward +x (goal lines at 10 and 110)",
    "y_at_throw": "Player y at the throw, yards (0 to 53.3)",
    "x_at_arrival": "Player x when the ball arrives (only players tracked in the air)",
    "y_at_arrival": "Player y when the ball arrives",
    "qb_x": "Passer x at the throw",
    "qb_y": "Passer y at the throw",
    "speed_at_throw": "Speed at the throw, yd/s (receiver rollup: average over targets without a speed glitch)",
    "max_speed": "Top speed from the snap to the throw, yd/s",
    "target_speed_at_throw": "Targeted receiver's speed at the throw, yd/s",
    "dist_to_target_at_throw": "Distance to the targeted receiver at the throw, yards",
    "dist_to_target_at_arrival": "Distance to the targeted receiver when the ball arrives, yards",
    "nearest_at_throw": "True for the defender closest to the targeted receiver at the throw",
    "nearest_at_arrival": "True for the defender closest to the targeted receiver when the ball arrives",
    "line_of_scrimmage": "Line of scrimmage x, yards",
    # metrics
    "separation_at_throw": "Yards from the targeted receiver to the nearest defender at the throw",
    "separation_at_arrival": "Yards from the targeted receiver to the nearest defender when the ball arrives. Missing when no defender is tracked in the air (8% of plays, mostly wide-open screens)",
    "closing_speed": "How fast the nearest defender closed on the receiver while the ball was in the air, yd/s: (separation at throw - separation at arrival) / air time. Contested throws only: ball lands in bounds and the defender ends within 15 yards",
    "time_to_throw": "Snap to release, seconds: tracking frames / 10 minus a 0.20 s offset measured against nflverse (docs/MODEL.md)",
    "air_time": "Seconds the ball is in the air",
    "air_yards": "Yards past the line of scrimmage where the ball lands (negative behind the line)",
    "throw_distance": "Straight-line yards from the passer at the throw to the landing spot",
    "land_dist_to_sideline": "Yards from the landing spot to the nearer sideline",
    "lands_in_bounds": "True if the landing spot is on the field",
    "land_x": "Landing spot x, yards, offense moving toward +x",
    "land_y": "Landing spot y, yards (0 to 53.3)",
    "tight_window": "True if separation at the throw is under 1 yard",
    "defenders_tracked": "Defenders tracked on the play",
    "defenders_within_2yd": "Defenders within 2 yards of the receiver when the ball arrives",
    "warnings": "Quality warnings on the play (docs/QUALITY.md); empty when clean",
    # outcomes and context (nflverse)
    "complete": "True if the pass was complete",
    "interception": "True if the pass was intercepted",
    "yards_gained": "Yards gained on the play (nflverse)",
    "epa": "Expected points added (nflverse)",
    "nflverse_cp": "nflverse completion probability (play-by-play model, no tracking)",
    "nflverse_cpoe": "nflverse completion over expected: percentage points on a play (plays.csv); season tables give the average as a fraction like cpoe (0.05 is 5 points)",
    "down": "Down",
    "ydstogo": "Yards to go",
    "qtr": "Quarter",
    "yardline_100": "Yards from the opponent's end zone",
    "pass_location": "left, middle or right (nflverse)",
    "description": "Play description (nflverse)",
    "man_zone": "man or zone, charted coverage family (nflverse participation)",
    "coverage": "Charted coverage type, for example COVER_3_ZONE (nflverse participation)",
    "pressure": "True if the passer was pressured (charted, nflverse participation)",
    "route": "Route of the targeted receiver (charted, nflverse participation)",
    "formation": "Offensive formation (nflverse participation)",
    "pass_rushers": "Number of pass rushers (nflverse participation)",
    "nflverse_time_to_throw": "Published time to throw for the play (nflverse participation), used only to check ours",
    # models
    "cp_at_throw": "Completion probability from tracking at the throw, predicted on held-out weeks",
    "cp_at_arrival": "Completion probability from tracking at arrival, predicted on held-out weeks",
    "cpoe_at_throw": "Completion over expected at the throw: complete (1 or 0) minus cp_at_throw",
    "cpoe_at_arrival": "Catch over expected at arrival: complete (1 or 0) minus cp_at_arrival",
    "model": "Model name",
    "plays": "Number of plays",
    "auc": "Area under the ROC curve (higher is better; n/a for the constant baseline)",
    "brier": "Brier score (mean squared error of the probability; lower is better)",
    "log_loss": "Log loss (lower is better)",
    "bin": "Probability bin (0 = 0-10%, 9 = 90-100%)",
    "predicted": "Average predicted completion probability in the bin",
    "actual": "Actual completion rate in the bin",
    # rollups
    "dropbacks": "Tracked pass attempts (sacks and scrambles are not in the data)",
    "targets": "Times targeted",
    "targets_with_arrival_defender": "Targets with a defender tracked when the ball arrived",
    "times_nearest_at_arrival": "Times this defender was closest to the receiver when the ball arrived",
    "contested_throws": "Contested throws with a closing speed",
    "tight_window_rate": "Share of throws into a window under 1 yard at the throw",
    "tight_window_share": "Share of targets with under 1 yard of separation at the throw",
    "completion_rate": "Completion rate",
    "expected_completion_rate": "Average completion probability at the throw",
    "catch_rate": "Catch rate on targets",
    "expected_catch_rate": "Average completion probability at arrival",
    "completion_allowed": "Completion rate when this defender was nearest",
    "expected_completion_allowed": "Average completion probability at arrival when this defender was nearest",
    "cpoe": "Average completion over expected at the throw",
    "catch_over_expected": "Average catch over expected at arrival",
    "catch_over_expected_allowed": "Average catch over expected at arrival, when this defender was nearest (negative is good for the defender)",
    "separation_allowed": "Average separation at arrival when this defender was nearest",
    "separation_allowed_at_throw": "Average separation at the throw allowed by the defense",
    "separation_allowed_at_arrival": "Average separation at arrival allowed by the defense",
    "man_rate": "Share of plays in man coverage",
    "man_rate_faced": "Share of plays against man coverage",
}

SUFFIXES = {"_low": "lower end of the 95% interval for", "_high": "upper end of the 95% interval for"}


def describe(column: str) -> str | None:
    if column in COLUMNS:
        return COLUMNS[column]
    for suffix, text in SUFFIXES.items():
        if column.endswith(suffix) and column[: -len(suffix)] in COLUMNS:
            return f"{text.capitalize()} {column[: -len(suffix)]}"
    return None


def undocumented(tables: dict[str, pl.DataFrame]) -> list[str]:
    return sorted({c for df in tables.values() for c in df.columns if describe(c) is None})


def write(path: Path, tables: dict[str, pl.DataFrame]) -> None:
    missing = undocumented(tables)
    if missing:
        raise ValueError(f"columns missing from the data dictionary: {missing}")
    lines = [
        "# Data dictionary",
        "",
        "Every table in `data/derived/`. Generated by `scripts/build_tables.py` from `src/airspace/dictionary.py`.",
        "Units are yards, seconds and yards per second. Coordinates are flipped so the offense moves toward +x.",
        "",
    ]
    for name, df in tables.items():
        ext = "parquet" if name == "player_play" else "csv"
        lines += [f"## {name}.{ext} ({df.height:,} rows)", "", "| Column | Meaning |", "|---|---|"]
        lines += [f"| `{c}` | {describe(c)} |" for c in df.columns]
        lines.append("")
    path.write_text("\n".join(lines))
