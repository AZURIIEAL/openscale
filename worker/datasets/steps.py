"""Pure parts of two pipeline steps: refreshing a URL dataset and the
quality gate. No database or lake here, so they test with plain data."""


class GateError(Exception):
    """The step can't do what it was asked; the message says why, for the
    run's error."""


def refresh_url(row: dict | None, name: str) -> str:
    """The URL to download again for dataset `name` (its row, or None)."""
    if row is None:
        raise GateError(f"no dataset named {name!r} in this project")
    source = row.get("source") or {}
    kind = source.get("kind")
    if kind == "upload":
        raise GateError(f"{name!r} was uploaded, so there is nothing to download again; upload a new file instead")
    if kind == "derived":
        raise GateError(f"{name!r} is made by a pipeline step; re-run that step instead of refreshing it")
    if kind != "url" or not source.get("url"):
        raise GateError(f"{name!r} has no source URL to download again")
    return source["url"]


def gate_query(dataset: str, condition: str) -> str:
    """One SELECT that evaluates condition (aggregates allowed, e.g.
    count(*) >= 1000) over the dataset, as a single true/false."""
    condition = (condition or "").strip()
    if not condition:
        raise GateError("the gate needs a condition, e.g. count(*) > 0")
    quoted = '"' + dataset.replace('"', '""') + '"'
    return f"SELECT ({condition}) AS passed FROM {quoted}"


def gate_verdict(rows: list) -> bool:
    """Whether the gate passed, from its query's rows. NULL (say, an
    average over no rows) counts as not passed."""
    if len(rows) != 1 or len(rows[0]) != 1:
        raise GateError("the condition must give one true or false for the whole dataset; use aggregates like count(*)")
    value = rows[0][0]
    if value is None:
        return False
    if not isinstance(value, bool):
        raise GateError(f"the condition gave {value!r}, not true or false")
    return value
