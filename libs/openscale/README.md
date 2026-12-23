# openscale (Python library)

The one copy of the lake layout, the DuckDB-over-MinIO connection, the quality
rules and the ingest/profile SQL, shared by the worker, the query engine and
the Jupyter image. Mirrors `control-plane/internal/datasets` for paths.

![The worker uses seven modules, the query engine four, and Jupyter one.](../../docs/diagrams/library.svg)

```
openscale/paths.py       lake bucket + projects/{p}/datasets/{d}/{raw,data}/ builders
openscale/readers.py     file extension -> DuckDB read_* expression
openscale/duck.py        connect(): httpfs + MinIO secret from env; attach_views(); lockdown()
openscale/url_check.py   refuse fetches to private/loopback/link-local addresses
openscale/ingest.py      raw files -> Parquet, schema, row count, profile
openscale/sqlguard.py    "exactly one SELECT" check using DuckDB's own parser
openscale/rules.py       quality rules: check, count and apply them
openscale/notebook.py    openscale.dataset(), sql() and save() inside a notebook
```

## In a notebook

![A notebook reads a dataset through the control-plane as a DataFrame, then saves a result, which the worker ingests like an upload.](../../docs/diagrams/notebook.svg)

`notebook.py` is different from the rest: it never touches the lake. It asks the
control-plane over HTTP as the person using the notebook, so their role applies.

```python
openscale.datasets()                      # what this project has
rides = openscale.dataset("rides_2025_01")
openscale.sql("SELECT pickup_zone, count(*) FROM rides_2025_01 GROUP BY 1")
openscale.save(hours, "by_hour")          # a DataFrame back as a dataset
```

## Install and test

Install in a service image with `pip install /app/libs/openscale`. Tests
that need DuckDB skip when it is not installed (`pytest`).
