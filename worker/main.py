"""
Job-queue worker: reads job requests from the Redis Stream
openscale:jobs:requests (consumer group openscale-workers), a few at a time
(WORKER_CONCURRENCY, consumer.py), runs each one in its own child process (runner.py), writes status to Postgres (the system of
record), and publishes live status/log events to the openscale:jobs:events
Pub/Sub channel for the Go control-plane's WebSocket hub to relay to the
frontend.

Job types come from the registry (registry.py): every @job in worker/jobs/
is discovered at startup and published to control_plane.job_definitions,
which is the catalog the control-plane and frontend read.
"""

import json
import os
import signal
import socket
import sys
import threading
import time
from datetime import datetime, timezone

import psycopg2
import redis

import consumer
import db
import redis_client
import registry
import runner
from jobs.outcome import STATUS_FAILED, format_exception

STREAM = "openscale:jobs:requests"
GROUP = "openscale-workers"

# The control-plane creates job_definitions in its migrations; on a fresh
# stack the worker can start first, so publishing retries until it exists.
PUBLISH_RETRY_SECONDS = 2.0

# Postgres or Redis being away; anything else is a real error.
TRANSIENT = (psycopg2.OperationalError, psycopg2.InterfaceError, redis.ConnectionError, redis.TimeoutError)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def publish_catalog() -> None:
    entries = registry.catalog()
    while True:
        conn = None
        try:
            conn = db.get_connection()
            db.publish_job_definitions(conn, entries)
            print(f"published {len(entries)} job types: {', '.join(e['type'] for e in entries)}", flush=True)
            return
        except psycopg2.errors.UndefinedTable:
            print("job_definitions does not exist yet (control-plane migrations pending); retrying", flush=True)
        except psycopg2.OperationalError as exc:
            print(f"postgres unavailable ({exc}); retrying", flush=True)
        finally:
            if conn is not None:
                conn.close()
        time.sleep(PUBLISH_RETRY_SECONDS)


def publish(r, event: dict) -> None:
    """Live events are a convenience: losing one must not fail the job."""
    try:
        redis_client.publish_event(r, {**event, "at": now_iso()})
    except redis.RedisError as exc:
        print(f"could not publish a live event: {exc}", flush=True)


def cancel_requested(r, job_id: str) -> bool:
    try:
        return redis_client.is_cancel_requested(r, job_id)
    except redis.RedisError:
        return False  # asked again in half a second


def record(job_id: str, outcome: runner.ChildOutcome) -> str | None:
    """Stores how a run ended, waiting out a database outage: the work is
    done, and a run left at `running` would never finish. A connection of its
    own, since the job may have taken hours."""
    while True:
        try:
            conn = db.get_connection()
            try:
                return db.mark_terminal(
                    conn,
                    job_id,
                    outcome.status,
                    0 if outcome.status == "succeeded" else 1,
                    outcome.error,
                    "\n".join(outcome.log_lines),
                    outcome.rows,
                    outcome.metrics,
                )
            finally:
                conn.close()
        except TRANSIENT as exc:
            print(f"could not record run {job_id}: {exc}; retrying", flush=True)
            time.sleep(consumer.RETRY_SECONDS)


def handle_message(r, fields: dict) -> None:
    payload = json.loads(fields["payload"])
    job_id = payload["job_id"]
    job_type = payload["job_type"]
    params = payload.get("params", {})

    conn = db.get_connection()
    try:
        definition = registry.REGISTRY.get(job_type)
        if definition is None:
            db.mark_terminal(conn, job_id, STATUS_FAILED, None, f"unknown job_type: {job_type}", "")
            return
        if not db.mark_running(conn, job_id):
            return  # already cancelled before we got to it -- skip silently
    finally:
        conn.close()

    # From here on the run is ours: nothing below may raise a TRANSIENT
    # error, or the message would be retried and skipped as already running.
    publish(r, {"job_id": job_id, "type": "status", "status": "running"})
    request = {
        "type": job_type,
        "module": definition.module,
        "job_id": job_id,
        "project_id": params.get("project_id"),
        "params": params,
    }
    try:
        outcome = runner.run_in_child(
            request,
            lambda line: publish(r, {"job_id": job_id, "type": "log", "line": line}),
            lambda: cancel_requested(r, job_id),
        )
    except Exception as exc:  # the child could not even be started
        error = f"could not start the job process: {format_exception(exc)}"
        outcome = runner.ChildOutcome(status=STATUS_FAILED, error=error, log_lines=[error])

    stored = record(job_id, outcome)
    publish(r, {"job_id": job_id, "type": "status", "status": stored or outcome.status})
    try:
        redis_client.clear_control(r, job_id)
    except redis.RedisError:
        pass  # it expires on its own


def main() -> None:
    registry.load_all_jobs()
    publish_catalog()

    conn = db.get_connection()
    try:
        orphaned = db.fail_orphaned_runs(conn, list(registry.REGISTRY))
    finally:
        conn.close()
    if orphaned:
        print(f"marked {orphaned} interrupted run(s) failed", flush=True)

    r = redis_client.get_client()
    redis_client.ensure_consumer_group(r, STREAM, GROUP)
    host = socket.gethostname()
    # Runs a previous worker took off the queue but never started; the ones
    # it did start were just failed above, and mark_running skips those.
    unfinished = redis_client.claim_unfinished(r, STREAM, GROUP, host)
    if unfinished:
        print(f"took over {len(unfinished)} unfinished message(s)", flush=True)

    # As the container's PID 1, Python ignores SIGTERM unless told otherwise,
    # and every `docker compose stop` waited out its 10 s grace period.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))

    n = consumer.concurrency(os.environ.get("WORKER_CONCURRENCY"))
    threads = consumer.start(
        n,
        lambda i: redis_client.QueueSource(STREAM, GROUP, f"{host}-{i}"),
        consumer.Backlog(unfinished),
        lambda fields: handle_message(r, fields),
        transient=TRANSIENT,
        stop=threading.Event(),
    )
    print(f"worker started, consumer={host}, {n} job(s) at a time", flush=True)

    while all(t.is_alive() for t in threads):
        threads[0].join(timeout=5)
    # Threads only end by crashing; let the container restart cleanly.
    sys.exit("a consumer thread died")


if __name__ == "__main__":
    main()
