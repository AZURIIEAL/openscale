import pytest

duckdb = pytest.importorskip("duckdb")
pytest.importorskip("openscale")

from datasets import ingest_core  # noqa: E402


def test_ingest_applies_chosen_types_and_reports_what_did_not_fit(tmp_path, monkeypatch):
    raw, data = tmp_path / "raw", tmp_path / "data"
    raw.mkdir()
    data.mkdir()
    (raw / "a.csv").write_text("code,amount\n1.50,10\n2.00,n/a\n")
    monkeypatch.setattr(ingest_core.paths, "raw_glob", lambda *_: (raw / "*").as_posix())
    monkeypatch.setattr(ingest_core.paths, "data_glob", lambda *_: (data / "*.parquet").as_posix())
    monkeypatch.setattr(ingest_core.paths, "data_part", lambda *_: (data / "part-00000.parquet").as_posix())
    logs = []
    out = ingest_core.ingest_dataset(duckdb.connect(), "p", "d", logs.append, {"code": "VARCHAR", "amount": "BIGINT"})
    assert {c["name"]: c["type"] for c in out.result.columns} == {"code": "VARCHAR", "amount": "BIGINT"}
    profile = {c["name"]: c for c in out.profile["columns"]}
    assert profile["amount"]["misfits"] == 1
    assert "misfits" not in profile["code"]
    assert any("amount: 1 value(s) aren't BIGINT" in line for line in logs)
