"""
Project data from inside an OpenScale notebook.

    penguins = openscale.dataset("penguins")      # the whole dataset, as a DataFrame
    openscale.datasets()                          # what this project has
    openscale.sql("SELECT species, avg(mass_g) FROM penguins GROUP BY 1")

The notebook editor imports this module as `openscale` and calls
`configure()` in every new kernel, with the project and a short-lived token
of the person using the notebook. Every read goes through the control-plane
as that person, so the project's roles apply; the kernel never gets lake or
database credentials.

Only the standard library is needed to talk HTTP; pandas and pyarrow are
imported when a DataFrame is built.
"""

from __future__ import annotations

import io
import json
import os
import urllib.error
import urllib.parse
import urllib.request
import warnings
from typing import Any

__all__ = ["OpenScaleError", "configure", "dataset", "datasets", "sql"]

_config: dict[str, Any] = {
    "url": os.environ.get("OPENSCALE_API_URL", "http://control-plane:8080"),
    "token": None,
    "project": None,
}


class OpenScaleError(Exception):
    """A read the control-plane refused or couldn't do, said plainly."""


def configure(project: str | None, token: str | None, url: str | None = None) -> None:
    """Set the project and token (the notebook editor does this)."""
    _config["project"] = project
    _config["token"] = token
    if url:
        _config["url"] = url.rstrip("/")


def dataset(name: str, columns: list[str] | None = None):
    """The whole dataset `name` as a pandas DataFrame (optionally only `columns`)."""
    import pyarrow as pa
    import pyarrow.parquet as pq

    base = f"datasets/{_quote(name)}/files"
    parts = _get_json(base, missing=f"no dataset named {name!r} in {_project()}")
    tables = [pq.read_table(io.BytesIO(_get(f"{base}/{_quote(p['name'])}")), columns=columns) for p in parts]
    if not tables:
        raise OpenScaleError(f"dataset {name!r} has no data files yet")
    try:
        combined = pa.concat_tables(tables, promote_options="default")
    except TypeError:  # pyarrow < 14
        combined = pa.concat_tables(tables, promote=True)
    return combined.to_pandas()


def datasets():
    """The project's datasets: name, status, rows, layer and columns."""
    import pandas as pd

    rows = [
        {
            "name": d["name"],
            "status": d.get("status"),
            "rows": d.get("rowCount"),
            "layer": d.get("layer"),
            "columns": ", ".join(c["name"] for c in d.get("columns") or []),
        }
        for d in _get_json("datasets")
    ]
    return pd.DataFrame(rows, columns=["name", "status", "rows", "layer", "columns"])


def sql(query: str):
    """Run read-only SQL over the project's datasets (each is a table by its
    name) and return the result as a DataFrame. Results are capped like the
    SQL editor's; use dataset() for a whole table."""
    import pandas as pd

    result = json.loads(_request("query", body={"sql": query}))
    if result.get("error"):
        raise OpenScaleError(result["error"])
    # The project query route names columns as plain strings; tolerate
    # {"name": ...} objects too, which other query results use.
    names = [c["name"] if isinstance(c, dict) else c for c in result.get("columns") or []]
    df = pd.DataFrame(result.get("rows") or [], columns=names)
    if result.get("truncated"):
        warnings.warn(
            f"only the first {len(df)} rows came back; aggregate in SQL, or use openscale.dataset() for a whole table",
            stacklevel=2,
        )
    return df


# ---- HTTP ----


def _project() -> str:
    if not _config["project"] or not _config["token"]:
        raise OpenScaleError(
            "this kernel isn't connected to a project. Open the notebook in the OpenScale notebook editor, "
            "which sets this up when the kernel starts."
        )
    return _config["project"]


def _quote(part: str) -> str:
    return urllib.parse.quote(part, safe="")


def _get(path: str, missing: str | None = None) -> bytes:
    return _request(path, missing=missing)


def _get_json(path: str, missing: str | None = None) -> Any:
    return json.loads(_get(path, missing=missing))


def _request(path: str, body: Any = None, missing: str | None = None) -> bytes:
    project = _project()
    url = f"{_config['url']}/api/projects/{_quote(project)}/{path}"
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method="POST" if data else "GET")
    req.add_header("Authorization", f"Bearer {_config['token']}")
    if data:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=300) as resp:
            return resp.read()
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace").strip()
        if e.code == 401:
            raise OpenScaleError(
                "the notebook's sign-in has expired. Restart the kernel from the toolbar to get a fresh one."
            ) from None
        if e.code == 404 and missing:
            raise OpenScaleError(missing) from None
        raise OpenScaleError(detail or f"{e.code} {e.reason}") from None
    except urllib.error.URLError as e:
        raise OpenScaleError(f"can't reach OpenScale at {_config['url']} ({e.reason})") from None
