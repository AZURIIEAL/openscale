"""quality_gate job: check a condition over a dataset and fail, stopping
the pipeline before the steps after it, when it doesn't hold. The
condition is SQL over the whole dataset, e.g. count(*) >= 1000 or
max(pickup_at) >= current_date - 1; other datasets can be read in
subqueries, and the run's parameters with getvariable('name')."""

import os

import db
from datasets.steps import GateError, gate_query, gate_verdict
from jobs.outcome import format_exception
from openscale import paths
from openscale.duck import DatasetView, attach_views, connect, lockdown
from openscale.rules import InvalidRule, set_variables
from openscale.sqlguard import RejectedSQL, check_single_select
from registry import JobContext, JobFailed, Param, job

MEMORY_LIMIT = os.environ.get("DUCKDB_MEMORY_LIMIT", "2GB")


@job(
    "quality_gate",
    "Quality gate",
    "Stop the pipeline unless a condition over a dataset holds.",
    params_schema=[
        Param("dataset", "dataset", "Dataset", required=True),
        Param(
            "condition",
            "text",
            "Condition",
            required=True,
            description="SQL that is true when the data is good, over the whole dataset: "
            "count(*) >= 1000, avg(fare) > 0, max(day) >= current_date - 1.",
        ),
        Param("message", "string", "Message", description="Shown as the run's error when the gate stops it."),
    ],
    stage="Quality",
    order=105,
)
def quality_gate(ctx: JobContext) -> None:
    project_id = ctx.project_id or ctx.params["project_id"]
    name = ctx.params["dataset"]
    condition = ctx.params["condition"]

    conn = db.get_connection()
    try:
        datasets = db.list_ready_datasets(conn, project_id)
    finally:
        conn.close()
    if name not in {d["name"] for d in datasets}:
        raise JobFailed(f"no ready dataset named {name!r} in this project")

    try:
        sql = gate_query(name, condition)
        con = connect(project_id=project_id, memory_limit=MEMORY_LIMIT)
        attach_views(con, [DatasetView(d["name"], paths.data_glob(project_id, d["id"])) for d in datasets])
        set_variables(con, ctx.variables)
        lockdown(con, project_id)
        check_single_select(con, sql)
        passed = gate_verdict(con.execute(sql).fetchall())
    except (GateError, RejectedSQL, InvalidRule) as exc:
        raise JobFailed(str(exc)) from exc
    except Exception as exc:  # unknown column, type errors
        raise JobFailed(f"the condition couldn't be checked: {format_exception(exc)}") from exc

    if not passed:
        raise JobFailed(ctx.params.get("message") or f"quality gate on {name} failed: {condition.strip()}")
    ctx.log(f"quality gate on {name} passed: {condition.strip()}")
