"""dataset_refresh job: download a URL dataset's source again and re-ingest
it, so the pipeline steps after it read fresh data. A failed download
leaves the dataset as it was; only a good download is ingested."""

import requests

import db
from datasets.fetch_core import fetch_to_raw
from datasets.steps import GateError, refresh_url
from jobs.dataset_fetch import MAX_FETCH_BYTES, _s3_open
from jobs.dataset_ingest import ingest_into_dataset
from jobs.outcome import format_exception
from registry import JobCancelled, JobContext, JobFailed, Param, job


@job(
    "dataset_refresh",
    "Refresh dataset",
    "Download a URL dataset's source again and re-ingest it, so later steps read fresh data.",
    params_schema=[Param("dataset", "dataset", "Dataset", required=True, description="A dataset loaded from a URL.")],
    stage="Ingest",
    order=90,
)
def dataset_refresh(ctx: JobContext) -> None:
    project_id = ctx.project_id or ctx.params["project_id"]
    name = ctx.params["dataset"]

    conn = db.get_connection()
    try:
        row = db.get_dataset(conn, project_id, name)
    finally:
        conn.close()
    try:
        url = refresh_url(row, name)
    except GateError as exc:
        raise JobFailed(str(exc)) from exc

    ctx.log(f"downloading {name} again from {url}")
    try:
        with requests.Session() as session:
            result = fetch_to_raw(session, _s3_open(), url, project_id, row["id"], MAX_FETCH_BYTES, ctx.log)
    except JobCancelled:
        raise
    except Exception as exc:
        raise JobFailed(f"the download failed, so {name} keeps its current data: {format_exception(exc)}") from exc
    ctx.log(f"downloaded {result.bytes_written} bytes in {result.seconds:.1f}s")

    ctx.params["dataset_id"] = row["id"]
    ctx.params["dataset_name"] = name
    ingest_into_dataset(ctx)
