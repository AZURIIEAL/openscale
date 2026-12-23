"""Chosen column types: applied when raw files are read, so text that type
inference mangled comes back as it was written."""

import datetime

import pytest

duckdb = pytest.importorskip("duckdb")

from openscale.ingest import convert_to_parquet  # noqa: E402


@pytest.fixture
def ingest(tmp_path):
    con = duckdb.connect()

    def run(files, types=None):
        paths = []
        for name, text in files.items():
            (tmp_path / name).write_text(text)
            paths.append((tmp_path / name).as_posix())
        out = (tmp_path / "part.parquet").as_posix()
        result = convert_to_parquet(con, paths, out, types)
        rows = con.execute(f"SELECT * FROM read_parquet('{out}')").fetchall()
        return result, {c["name"]: c["type"] for c in result.columns}, rows

    return run


def test_text_is_kept_exactly_as_written(ingest):
    csv = {"a.csv": "code,n\n1.50,1\n2.00,2\n"}
    _, types, rows = ingest(csv)
    assert types["code"] == "DOUBLE" and rows[0][0] == 1.5

    result, types, rows = ingest(csv, {"code": "VARCHAR"})
    assert types == {"code": "VARCHAR", "n": "BIGINT"}
    assert [r[0] for r in rows] == ["1.50", "2.00"]
    assert result.misfits == {}


def test_leading_zeros_survive_inference(ingest):
    # DuckDB's own doing since 2.0; a regression would corrupt postcodes.
    _, types, rows = ingest({"a.csv": "zip\n00501\n10001\n"})
    assert types["zip"] == "VARCHAR" and rows[0][0] == "00501"


def test_values_that_do_not_fit_become_null_and_are_counted(ingest):
    result, types, rows = ingest({"a.csv": "amount\n10\nn/a\n\n2.5\n"}, {"amount": "BIGINT"})
    assert types == {"amount": "BIGINT"}
    assert sorted(r[0] for r in rows if r[0] is not None) == [10]
    # 2.5 isn't rounded to a number nobody wrote; an empty cell was empty before.
    assert result.misfits == {"amount": 2}


@pytest.mark.parametrize("text, to, want", [
    ("1.5", "DOUBLE", 1.5),
    ("7", "DOUBLE", 7.0),
    ("true", "BOOLEAN", True),
    ("0", "BOOLEAN", False),
    ("2024-03-01", "TIMESTAMP", datetime.datetime(2024, 3, 1)),
    ("2024-03-01 10:30:00", "DATE", datetime.date(2024, 3, 1)),
    ("9007199254740993", "BIGINT", 9007199254740993),
    ("2024-03-01", "BIGINT", None),
])
def test_conversions(ingest, text, to, want):
    _, types, rows = ingest({"a.csv": f"v,w\n{text},x\n"}, {"v": to})
    assert types["v"] == to
    assert rows[0][0] == want


def test_a_file_without_the_column_is_fine(ingest):
    _, types, rows = ingest({"a.csv": "zip\n00501\n", "b.csv": "other\n1\n"}, {"zip": "VARCHAR", "gone": "DATE"})
    assert types == {"zip": "VARCHAR", "other": "BIGINT"}
    assert ("00501", None) in rows and (None, 1) in rows


def test_files_that_were_guessed_differently_agree(ingest):
    _, types, rows = ingest({"a.csv": "zip\n00501\n", "b.csv": "zip\nAB1\n"}, {"zip": "VARCHAR"})
    assert sorted(r[0] for r in rows) == ["00501", "AB1"]


def test_json_and_awkward_names(ingest):
    _, types, rows = ingest({"a.jsonl": '{"it\'s \\"x\\"": 5}\n'}, {'it\'s "x"': "VARCHAR"})
    assert list(types.values()) == ["VARCHAR"] and rows == [("5",)]
    _, types, _ = ingest({"b.csv": 'it\'s a zip\n007\n'}, {"it's a zip": "VARCHAR"})
    assert types == {"it's a zip": "VARCHAR"}


def test_an_unknown_type_never_reaches_sql(ingest):
    with pytest.raises(ValueError, match="type"):
        ingest({"a.csv": "a\n1\n"}, {"a": "INT); DROP TABLE x; --"})


@pytest.mark.parametrize(
    "to, good",
    [("DOUBLE", "1.5"), ("BIGINT", "7"), ("BOOLEAN", "true"), ("DATE", "2025-01-31"), ("TIMESTAMP", "2025-01-31 10:00:00")],
)
@pytest.mark.parametrize("filename, sep", [("a.csv", ","), ("a.tsv", "\t")])
def test_one_stray_value_never_fails_the_whole_file(ingest, filename, sep, to, good):
    # DuckDB pushes a lone TRY_CAST down into its CSV reader, which then
    # refuses the file instead of giving NULL.
    lines = [sep.join(["id", "value"])] + [sep.join([str(i), "n/a" if i % 50 == 0 else good]) for i in range(1, 201)]
    result, types, _ = ingest({filename: "\n".join(lines) + "\n"}, {"value": to})
    assert types["value"] == to
    assert result.row_count == 200
    assert result.misfits == {"value": 4}
