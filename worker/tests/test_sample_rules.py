"""The NYC Taxi sample's quality rules (samples/nyc_taxi/project.json) run
through the shared rule engine. They replace the legacy Silver job's rules,
so these cases keep the sample honest: a clean month passes, and each tier
catches the rows it was written for."""

import json
from pathlib import Path

import pandas as pd
import pytest

duckdb = pytest.importorskip("duckdb")

from openscale.rules import apply_rules, parse_rules  # noqa: E402

from tests.conftest import make_trips  # noqa: E402

SAMPLE = Path(__file__).resolve().parents[2] / "samples" / "nyc_taxi" / "project.json"


def sample_rules():
    bundle = json.loads(SAMPLE.read_text(encoding="utf-8"))
    trips = next(d for d in bundle["datasets"] if d["name"] == "trips")
    return parse_rules(trips["rules"])


@pytest.fixture
def run(tmp_path):
    def _run(df: pd.DataFrame):
        src = tmp_path / "bronze.parquet"
        df.assign(rid=range(len(df))).to_parquet(src, index=False)
        con = duckdb.connect()
        result = apply_rules(
            con,
            sample_rules(),
            f"read_parquet('{src}')",
            str(tmp_path / "clean.parquet"),
            lambda r: str(tmp_path / f"q_{r.id}.parquet"),
        )
        clean = con.execute(f"SELECT * FROM read_parquet('{tmp_path / 'clean.parquet'}')").df().set_index("rid")
        removed = {
            r.id: sorted(
                int(x[0])
                for x in con.execute(f"SELECT rid FROM read_parquet('{tmp_path / f'q_{r.id}.parquet'}')").fetchall()
            )
            for r in result.rules
            if r.assigned
        }
        con.close()
        return clean, removed

    return _run


def test_sample_has_the_ten_silver_rules():
    ids = [r.id for r in sample_rules() if r.id.startswith("SLV-")]
    assert sorted(ids) == sorted(f"SLV-{n:03d}" for n in range(1, 11))


def test_clean_month_is_fully_accepted(run):
    clean, removed = run(make_trips(year=2025, month=1))
    assert len(clean) == 10
    assert removed == {}


def test_each_tier_catches_its_rows(run):
    df = make_trips(year=2025, month=1)
    df.loc[1, "trip_distance"] = -1.0  # reject SLV-004
    df.loc[2, "trip_distance"] = 250.0  # quarantine SLV-010
    df.loc[3, "fare_amount"] = -5.0  # quarantine SLV-006
    df.loc[4, "tpep_pickup_datetime"] = pd.Timestamp("2024-12-31 23:50")  # flag SLV-008
    clean, removed = run(df)

    assert removed["SLV-004"] == [1]
    assert removed["SLV-010"] == [2]
    assert removed["SLV-006"] == [3]
    assert 4 in clean.index
    assert bool(clean.loc[4, "flag_pickup_year_mismatch"]) is True
    assert bool(clean.loc[0, "flag_pickup_year_mismatch"]) is False
