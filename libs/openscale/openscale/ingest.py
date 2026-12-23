"""Raw files -> Parquet, schema, row count and profile. Used by the worker's
dataset_ingest job; profile() is also what the query engine serves live."""

from dataclasses import dataclass, field
from typing import Any

import duckdb

from .readers import is_csv, is_supported, reader_sql

# What a column can be read as instead of its inferred type. Mirrors
# control-plane/internal/datasets.ColumnTypes.
COLUMN_TYPES = ("VARCHAR", "BIGINT", "DOUBLE", "BOOLEAN", "DATE", "TIMESTAMP")


@dataclass
class IngestResult:
    columns: list[dict[str, str]]
    row_count: int
    files: list[str] = field(default_factory=list)
    # Column -> how many values didn't fit its chosen type (now NULL).
    misfits: dict[str, int] = field(default_factory=dict)


def list_raw_files(con: duckdb.DuckDBPyConnection, raw_glob: str) -> list[str]:
    rows = con.execute("SELECT file FROM glob(?) ORDER BY file", [raw_glob]).fetchall()
    return [r[0] for r in rows if is_supported(r[0])]


def files_size_bytes(con: duckdb.DuckDBPyConnection, pattern: str) -> int:
    """Total on-disk bytes of every file matching pattern (0 if none).
    glob() only returns file names, so this uses read_blob(), which only
    stats the files when `content` isn't selected."""
    return int(con.execute("SELECT COALESCE(SUM(size), 0) FROM read_blob(?)", [pattern]).fetchone()[0])


def _ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _as_type(column: str, to: str) -> str:
    """column converted to one of COLUMN_TYPES, NULL where it doesn't fit.
    Goes through text, so every pair of types is defined."""
    text = f"CAST({_ident(column)} AS VARCHAR)"
    if to == "VARCHAR":
        return text
    if to == "BIGINT":
        # A plain cast rounds 2.5 to a value nobody wrote; call it a misfit.
        return f"CASE WHEN TRY_CAST({text} AS DOUBLE) = TRY_CAST({text} AS BIGINT) THEN TRY_CAST({text} AS BIGINT) END"
    if to == "DATE":
        return f"TRY_CAST(TRY_CAST({text} AS TIMESTAMP) AS DATE)"
    # Never a bare TRY_CAST: DuckDB moves one into its CSV reader as the
    # column's type, and one stray value then fails the whole file.
    return f"CASE WHEN {text} IS NOT NULL THEN TRY_CAST({text} AS {to}) END"


@dataclass
class _File:
    source: str  # the reader expression, text columns applied
    types: dict[str, str]  # the chosen types this file has columns for


def _plan_file(con: duckdb.DuckDBPyConnection, path: str, column_types: dict[str, str]) -> _File:
    columns = con.execute(f"DESCRIBE SELECT * FROM {reader_sql(path)}").fetchall()
    types = {name: column_types[name] for name, *_ in columns if name in column_types}
    # Read as text at the source: once inference has made 1.50 a number,
    # converting it back gives 1.5.
    text = [name for name, to in types.items() if to == "VARCHAR"] if is_csv(path) else []
    return _File(reader_sql(path, text), types)


def _select(f: _File) -> str:
    if not f.types:
        return f"SELECT * FROM {f.source}"
    replaced = ", ".join(f"{_as_type(name, to)} AS {_ident(name)}" for name, to in f.types.items())
    return f"SELECT * REPLACE ({replaced}) FROM {f.source}"


def _count_misfits(con: duckdb.DuckDBPyConnection, files: list[_File]) -> dict[str, int]:
    out: dict[str, int] = {}
    for f in files:
        names = [name for name, to in f.types.items() if to != "VARCHAR"]
        if not names:
            continue
        counts = ", ".join(
            f"count(*) FILTER ({_ident(n)} IS NOT NULL AND ({_as_type(n, f.types[n])}) IS NULL)" for n in names
        )
        for name, count in zip(names, con.execute(f"SELECT {counts} FROM {f.source}").fetchone()):
            if count:
                out[name] = out.get(name, 0) + int(count)
    return out


def convert_to_parquet(
    con: duckdb.DuckDBPyConnection, raw_files: list[str], data_part: str, column_types: dict[str, str] | None = None
) -> IngestResult:
    """Reads every raw file, writes one Parquet file, and returns the columns
    and row count. Types are inferred except for column_types (name -> one of
    COLUMN_TYPES), which someone chose. Schemas are lined up by name (UNION
    ALL BY NAME), so a later file with an extra column widens the dataset;
    where a file lacks a column it reads as NULL. DuckDB streams the
    conversion, so a file larger than memory still converts."""
    column_types = column_types or {}
    for name, to in column_types.items():
        if to not in COLUMN_TYPES:
            raise ValueError(f"column {name!r}: type must be one of {', '.join(COLUMN_TYPES)}, not {to!r}")
    if not raw_files:
        raise ValueError("no raw files to read")
    files = [_plan_file(con, p, column_types) for p in sorted(raw_files)]
    result = write_parquet(con, "\nUNION ALL BY NAME\n".join(_select(f) for f in files), data_part)
    result.files = list(raw_files)
    result.misfits = _count_misfits(con, files)
    return result


def write_parquet(con: duckdb.DuckDBPyConnection, select_sql: str, out_path: str) -> IngestResult:
    """Streams one SELECT into a Parquet file and reads back its columns and
    row count. Shared by ingest and by the jobs that write derived datasets
    (validate, sql_transform)."""
    con.execute(f"COPY ({select_sql}) TO '{out_path}' (FORMAT PARQUET, COMPRESSION ZSTD)")
    return describe_parquet(con, out_path)


def describe_parquet(con: duckdb.DuckDBPyConnection, pattern: str) -> IngestResult:
    """Columns and row count of the Parquet file(s) matching pattern."""
    columns = [
        {"name": name, "type": typ}
        for name, typ, *_ in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{pattern}')").fetchall()
    ]
    row_count = con.execute(f"SELECT COUNT(*) FROM read_parquet('{pattern}')").fetchone()[0]
    return IngestResult(columns=columns, row_count=int(row_count))


def _jsonable(v: Any) -> Any:
    if v is None or isinstance(v, (bool, int, float, str)):
        return v
    return str(v)


def profile(con: duckdb.DuckDBPyConnection, source_sql: str) -> dict[str, Any]:
    """Per-column stats from SUMMARIZE, in the shape the control-plane's
    queryengine.Profile expects. source_sql is a table/view name or a
    read_parquet(...) expression."""
    rows = con.execute(f"SUMMARIZE SELECT * FROM {source_sql}").fetchall()
    names = [d[0] for d in con.description]
    out = []
    total = 0
    for row in rows:
        r = dict(zip(names, row))
        count = int(r.get("count") or 0)
        total = max(total, count)
        null_pct = r.get("null_percentage")
        null_share = float(null_pct) / 100.0 if null_pct is not None else 0.0
        approx = r.get("approx_unique")
        mean = r.get("avg")
        out.append(
            {
                "name": r["column_name"],
                "type": r["column_type"],
                "nullCount": int(round(count * null_share)),
                "nullShare": round(null_share, 6),
                "distinct": int(approx) if approx is not None else None,
                "min": _jsonable(r.get("min")),
                "max": _jsonable(r.get("max")),
                "mean": float(mean) if mean not in (None, "") and _is_number(mean) else None,
            }
        )
    return {"rowCount": total, "columns": out}


def _is_number(v: Any) -> bool:
    try:
        float(v)
        return True
    except (TypeError, ValueError):
        return False
