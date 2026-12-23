"""
Project data from inside an OpenScale notebook.

    penguins = openscale.dataset("penguins")      # the whole dataset, as a DataFrame
    openscale.datasets()                          # what this project has
    openscale.sql("SELECT species, avg(mass_g) FROM penguins GROUP BY 1")
    openscale.save(summary, "penguin_summary")    # a DataFrame back as a dataset

The notebook editor imports this module as `openscale` and calls
`configure()` in every new kernel, with the project and a short-lived token
of the person using the notebook (a pipeline's code step does the same, as
the person who saved the pipeline). Every read and write goes through the control-plane
as that person, so the project's roles apply; the kernel never gets lake or
database credentials.

A notebook opened in JupyterLab itself has nobody to call `configure()`. It
then takes the project from the folder it is in (projects/<project>/) and the
sign-in the editor last left with `remember()`.

Only the standard library is needed to talk HTTP; pandas and pyarrow are
imported when a DataFrame is built.
"""

from __future__ import annotations

import io
import json
import os
import time
import uuid
import urllib.error
import urllib.parse
import urllib.request
import warnings
from pathlib import Path
from typing import Any

__all__ = ["OpenScaleError", "configure", "dataset", "datasets", "remember", "save", "sql"]

_config: dict[str, Any] = {
    "url": os.environ.get("OPENSCALE_API_URL", "http://control-plane:8080"),
    "token": None,
    "project": None,
    "poll_seconds": 1.0,
}


# In the notebook server's own home, not the notebooks folder: never in backups.
_REMEMBERED = Path.home() / ".openscale" / "notebook.json"


class OpenScaleError(Exception):
    """A read the control-plane refused or couldn't do, said plainly."""


def configure(project: str | None, token: str | None, url: str | None = None) -> None:
    """Set the project and token (the notebook editor does this)."""
    _config["project"] = project
    _config["token"] = token
    if url:
        _config["url"] = url.rstrip("/")


def remember() -> None:
    """Leave this kernel's token for kernels started outside the editor (the
    notebook editor does this). Everyone who reaches the notebook server is an
    instance admin and shares its one Linux user, so this opens nothing new;
    those kernels act as whoever last used the editor, until the token ends
    (12 hours)."""
    _REMEMBERED.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp = _REMEMBERED.with_name(f"{uuid.uuid4().hex}.tmp")
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
        json.dump({"token": _config["token"]}, f)
    os.replace(tmp, _REMEMBERED)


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


def save(df, name: str, layer: str | None = None, wait: bool = True, timeout: float = 1800) -> dict:
    """Write the DataFrame `df` to the dataset `name`: a new uploaded dataset,
    or the same uploaded dataset with its data replaced. Datasets that come
    from a URL or a job aren't overwritten. With `wait` (the default) it
    returns once the dataset is ingested and ready to query."""
    import pandas as pd
    import pyarrow as pa
    import pyarrow.parquet as pq

    if not isinstance(df, pd.DataFrame):
        raise OpenScaleError(f"save() takes a pandas DataFrame, not {type(df).__name__}")
    buf = io.BytesIO()
    pq.write_table(pa.Table.from_pandas(df, preserve_index=False), buf)
    file = (f"{name}.parquet", buf.getvalue())

    existing = _dataset_or_none(name)
    if existing is None:
        fields = [("name", name)] + ([("layer", layer)] if layer else [])
        _request("datasets", form=(fields, file))
    else:
        kind = (existing.get("source") or {}).get("kind")
        if kind == "url":
            raise OpenScaleError(f"dataset {name!r} is downloaded from a URL; save to a new name instead")
        if kind == "derived":
            raise OpenScaleError(f"dataset {name!r} is written by a job; save to a new name instead")
        _request(f"datasets/{_quote(name)}/files", form=([("replace", "true")], file))

    if not wait:
        return _dataset_or_none(name) or {"name": name}
    deadline = time.monotonic() + timeout
    while True:
        ds = _dataset_or_none(name) or {}
        if ds.get("status") == "ready":
            return ds
        if ds.get("status") == "failed":
            raise OpenScaleError(f"dataset {name!r} failed to load: {ds.get('error') or 'no reason given'}")
        if time.monotonic() > deadline:
            raise OpenScaleError(f"dataset {name!r} still isn't ready after {timeout:.0f}s; it may finish later")
        time.sleep(_config["poll_seconds"])


def _dataset_or_none(name: str) -> dict | None:
    try:
        return _get_json(f"datasets/{_quote(name)}", missing="missing")
    except OpenScaleError as e:
        if str(e) == "missing":
            return None
        raise


# ---- HTTP ----


def _connection() -> tuple[str, str]:
    """The project and token to use: what was configured, else the notebook's
    own folder and the remembered sign-in, read each time as it is replaced."""
    if _config["project"] and _config["token"]:
        return _config["project"], _config["token"]
    # Jupyter sets this to the notebook's path when it starts a kernel.
    folders = os.environ.get("JPY_SESSION_NAME", "").replace("\\", "/").split("/")[:-1]
    if "projects" not in folders[:-1]:
        raise OpenScaleError(
            "this notebook isn't in a project. Move it into projects/<project>/, or call openscale.configure(project, token)."
        )
    try:
        token = json.loads(_REMEMBERED.read_text())["token"]
    except (OSError, ValueError, KeyError):
        token = None
    if not token:
        raise OpenScaleError("nobody is signed in on this notebook server. Open any notebook in OpenScale once, then run this again.")
    return folders[folders.index("projects") + 1], token


def _project() -> str:
    return _connection()[0]


def _quote(part: str) -> str:
    return urllib.parse.quote(part, safe="")


def _get(path: str, missing: str | None = None) -> bytes:
    return _request(path, missing=missing)


def _get_json(path: str, missing: str | None = None) -> Any:
    return json.loads(_get(path, missing=missing))


def _multipart(fields: list[tuple[str, str]], file: tuple[str, bytes]) -> tuple[bytes, str]:
    """A multipart body: the fields first (the server reads them before the
    file), then the file part."""
    boundary = uuid.uuid4().hex
    out = io.BytesIO()
    for key, value in fields:
        out.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode())
    filename, payload = file
    out.write(
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        "Content-Type: application/vnd.apache.parquet\r\n\r\n".encode()
    )
    out.write(payload)
    out.write(f"\r\n--{boundary}--\r\n".encode())
    return out.getvalue(), f"multipart/form-data; boundary={boundary}"


def _request(
    path: str,
    body: Any = None,
    missing: str | None = None,
    form: tuple[list[tuple[str, str]], tuple[str, bytes]] | None = None,
) -> bytes:
    project, token = _connection()
    url = f"{_config['url']}/api/projects/{_quote(project)}/{path}"
    content_type = None
    data = None
    if form is not None:
        data, content_type = _multipart(*form)
    elif body is not None:
        data, content_type = json.dumps(body).encode(), "application/json"
    req = urllib.request.Request(url, data=data, method="POST" if data else "GET")
    req.add_header("Authorization", f"Bearer {token}")
    if content_type:
        req.add_header("Content-Type", content_type)
    try:
        with urllib.request.urlopen(req, timeout=300) as resp:
            return resp.read()
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace").strip()
        if e.code == 401:
            raise OpenScaleError(
                "the notebook's sign-in has expired. In OpenScale, restart the kernel from the toolbar; "
                "in JupyterLab, open any notebook in OpenScale once, then run this again."
            ) from None
        if e.code == 404 and missing:
            raise OpenScaleError(missing) from None
        raise OpenScaleError(detail or f"{e.code} {e.reason}") from None
    except urllib.error.URLError as e:
        raise OpenScaleError(f"can't reach OpenScale at {_config['url']} ({e.reason})") from None
