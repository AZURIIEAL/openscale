"""Maps a raw file to the DuckDB table function that reads it. Mirrors
control-plane/internal/datasets.SupportedExtensions."""

from typing import Iterable

SUPPORTED_SUFFIXES = (
    ".csv", ".tsv", ".parquet", ".json", ".jsonl", ".ndjson",
    ".csv.gz", ".tsv.gz", ".json.gz",
)


class UnsupportedFile(ValueError):
    pass


def is_supported(path: str) -> bool:
    return path.lower().endswith(SUPPORTED_SUFFIXES)


def is_csv(path: str) -> bool:
    return path.lower().endswith((".csv", ".tsv", ".csv.gz", ".tsv.gz"))


def _sql_str(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def reader_sql(path: str, text_columns: Iterable[str] = ()) -> str:
    """A DuckDB expression that reads one raw file with the right function
    and options. gzip is handled by DuckDB from the .gz suffix.
    text_columns are CSV columns to read exactly as written, without type
    inference; each must exist in the file."""
    lower = path.lower()
    p = _sql_str(path)
    text = ", ".join(f"{_sql_str(c)}: 'VARCHAR'" for c in text_columns)
    types = f", types={{{text}}}" if text else ""
    if lower.endswith((".parquet",)):
        return f"read_parquet({p})"
    if lower.endswith((".tsv", ".tsv.gz")):
        return f"read_csv({p}, delim='\\t', header=true, auto_detect=true, sample_size=-1{types})"
    if lower.endswith((".csv", ".csv.gz")):
        return f"read_csv({p}, header=true, auto_detect=true, sample_size=-1{types})"
    if lower.endswith((".json", ".jsonl", ".ndjson", ".json.gz")):
        return f"read_json_auto({p})"
    raise UnsupportedFile(f"cannot read {path!r}: supported types are {', '.join(SUPPORTED_SUFFIXES)}")
