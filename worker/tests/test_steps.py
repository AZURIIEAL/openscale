"""Pure parts of the refresh and quality gate pipeline steps."""

import pytest

from datasets.steps import GateError, gate_query, gate_verdict, refresh_url


def test_refresh_takes_a_url_datasets_source():
    row = {"name": "trips", "status": "ready", "source": {"kind": "url", "url": "https://example.com/t.csv"}}
    assert refresh_url(row, "trips") == "https://example.com/t.csv"


@pytest.mark.parametrize(
    "row, says",
    [
        (None, "no dataset named 'trips'"),
        ({"name": "trips", "source": {"kind": "upload", "filename": "t.csv"}}, "was uploaded"),
        ({"name": "trips", "source": {"kind": "derived", "job": "sql_transform"}}, "made by a pipeline step"),
        ({"name": "trips", "source": {"kind": "url"}}, "has no source URL"),
    ],
)
def test_refresh_explains_what_it_cant_refresh(row, says):
    with pytest.raises(GateError, match=says):
        refresh_url(row, "trips")


def test_gate_query_reads_the_dataset_by_name():
    assert gate_query("trips", " count(*) >= 10 ") == 'SELECT (count(*) >= 10) AS passed FROM "trips"'


def test_gate_query_refuses_an_empty_condition():
    with pytest.raises(GateError, match="condition"):
        gate_query("trips", "  ")


@pytest.mark.parametrize(
    "rows, passed",
    [([(True,)], True), ([(False,)], False), ([(None,)], False)],
)
def test_gate_verdict(rows, passed):
    assert gate_verdict(rows) is passed


@pytest.mark.parametrize("rows", [[], [(True,), (True,)], [(1,)], [("yes",)]])
def test_gate_verdict_wants_one_true_or_false(rows):
    with pytest.raises(GateError, match="true or false"):
        gate_verdict(rows)
