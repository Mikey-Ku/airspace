"""One DuckDB connection with views over the raw data.

The first call converts the Big Data Bowl CSVs to a local Parquet cache in data/cache/
(gitignored, about 10x faster to query). Views:

    inp   tracking from the snap to the throw (one row per player per frame)
    outp  tracking while the ball is in the air (targeted receiver and nearby defenders)
    pbp   nflverse 2023 play-by-play
    part  nflverse 2023 participation (coverage labels, time to throw, pressure)
"""

from __future__ import annotations

from pathlib import Path

import duckdb

from . import paths as P

CACHE = P.REPO / "data" / "cache"
CSV_OPTS = "header=true, quote='\"', escape='\"', filename=true"


def _cache(con: duckdb.DuckDBPyConnection, name: str, glob: str) -> Path:
    out = CACHE / f"{name}.parquet"
    if not out.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        con.sql(
            f"""
            copy (
              select * exclude (filename),
                     regexp_extract(filename, 'w(\\d+)', 1)::int as week
              from read_csv('{glob}', {CSV_OPTS})
            ) to '{out}' (format parquet, compression zstd)
            """
        )
    return out


def connect() -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    con.sql(f"create view inp as select * from parquet_scan('{_cache(con, 'input', P.INPUT_GLOB)}')")
    con.sql(f"create view outp as select * from parquet_scan('{_cache(con, 'output', P.OUTPUT_GLOB)}')")
    con.sql(f"create view pbp as select * from parquet_scan('{P.PBP}')")
    con.sql(f"create view part as select * from parquet_scan('{P.PARTICIPATION}')")
    return con
