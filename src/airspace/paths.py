"""Where the raw data lives. Raw files are never copied into this repo.

Set AIRSPACE_BDB_ROOT and AIRSPACE_NFLVERSE_ROOT to point somewhere else. The defaults are the
copies already on Michael's machine inside the NFL Intelligence project.
"""

from __future__ import annotations

import os
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]

BDB_ROOT = Path(
    os.environ.get(
        "AIRSPACE_BDB_ROOT",
        Path.home() / "Projects/NFL-Intelligence/nfl-big-data-bowl-2026-prediction",
    )
)
NFLVERSE_ROOT = Path(
    os.environ.get(
        "AIRSPACE_NFLVERSE_ROOT",
        Path.home() / "Projects/NFL-Intelligence/data/nflverse",
    )
)

INPUT_GLOB = str(BDB_ROOT / "train" / "input_2023_w*.csv")
OUTPUT_GLOB = str(BDB_ROOT / "train" / "output_2023_w*.csv")
PBP = NFLVERSE_ROOT / "play_by_play_2023.parquet"
PARTICIPATION = NFLVERSE_ROOT / "pbp_participation_2023.parquet"

DERIVED = REPO / "data" / "derived"
PLAYS = REPO / "data" / "plays"
