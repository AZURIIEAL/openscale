# query-engine

DuckDB over the MinIO lake for the SQL editor, dataset previews and
profiles. Internal: no host port, only the control-plane calls it, and
every request carries the project's dataset list, so the service never
needs Postgres and project scoping stays in the control-plane.

![A query passes the control-plane's membership check, then runs in a query engine that is locked first. It can open this project's files. Another project's files, the network and the disk are refused.](../docs/diagrams/sandbox.svg)

```
POST /query    {project_id, sql, datasets:[{name, path}], max_rows, timeout_seconds}
POST /preview  {project_id, dataset:{name, path}, limit}
POST /profile  {project_id, dataset:{name, path}}
POST /rules/test {project_id, dataset:{name, path}, rules, check_only, timeout_seconds}
GET  /healthz
```

`/query` and `/preview` answer `{columns:[{name,type}], rows, rowCount,
truncated, durationMs}`; a query-level failure (bad SQL, timeout) comes
back as `{error}` with HTTP 200 so the editor can show it inline. Non-200
means the service itself is unwell.

`/rules/test` runs a dataset's quality rules with the worker's engine
(`openscale.rules`): `check_only` just binds every condition (the
control-plane's save check), otherwise it counts in one scan and answers
`{rowsIn, rowsOut, rejected, quarantined, rules:[{id, tier, hits, assigned,
flagged}], durationMs}`. A rule that doesn't parse or bind is `{error}`
naming it.

## How a query runs (query_engine/session.py)

1. A fresh in-memory DuckDB connection, `httpfs` loaded, and an S3 secret
   **scoped to `s3://openscale-lake/projects/{project_id}/`** -- reads
   outside the project carry no credentials and fail.
2. One view per dataset over its `data/*.parquet`.
3. Lock-down (`openscale.duck.lockdown`): the session may open files under the
   project's own lake prefix and nothing else (no network address, no local
   file, no other project), and its settings are frozen.
4. The SQL must parse (DuckDB's own parser) to exactly one SELECT.
5. It runs on a worker thread; the request thread `interrupt()`s it at
   the timeout. Rows are fetched up to `max_rows + 1` to set `truncated`.

In compose the service also has its own MinIO user that can only read the lake,
no host port, and a memory limit per query (`DUCKDB_MEMORY_LIMIT`). DuckDB's
version is pinned, because the lock-down depends on how it behaves.

## Run locally

```bash
pip install -r requirements.txt -e ../libs/openscale
MINIO_ENDPOINT=http://localhost:9000 uvicorn app:app --port 8090
pytest
```
