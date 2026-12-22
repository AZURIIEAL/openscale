"""The worker's queue loop: several threads, each taking one job at a time.

Threads are enough because a job runs in its own child process (runner.py);
a thread here only waits for it. No Redis or Postgres in this module:
main.py passes in the queue, the handler and which errors mean "try again".
"""

import threading
import time
import traceback
from collections import deque
from typing import Callable, Iterable, Protocol

DEFAULT_CONCURRENCY = 2
RETRY_SECONDS = 2.0


class Source(Protocol):
    def read(self) -> list[tuple[str, dict]]:
        """Waits a little for new messages; [] when none came."""

    def ack(self, message_id: str) -> None: ...


class Backlog:
    """Messages a previous worker took but never finished, shared by the
    threads and handled before anything new."""

    def __init__(self, messages: Iterable[tuple[str, dict]] = ()):
        self._messages = deque(messages)

    def take(self) -> tuple[str, dict] | None:
        try:
            return self._messages.popleft()
        except IndexError:
            return None


def concurrency(raw: str | None) -> int:
    """How many jobs run at once, from WORKER_CONCURRENCY."""
    try:
        return max(1, int(raw or DEFAULT_CONCURRENCY))
    except ValueError:
        return DEFAULT_CONCURRENCY


def consume(
    source: Source,
    backlog: Backlog,
    handle: Callable[[dict], None],
    *,
    transient: tuple[type[BaseException], ...],
    stop: threading.Event,
    sleep: Callable[[float], None] = time.sleep,
) -> None:
    """Handles messages until stop is set. `transient` errors (the database
    or the queue is away) are waited out with the message still in hand; any
    other error means the message itself is bad, so it is logged and
    dropped rather than handed out again forever."""

    def retrying(what: str, fn: Callable):
        while True:
            try:
                return fn()
            except transient as exc:
                print(f"{what}: {exc}; retrying", flush=True)
                if stop.is_set():
                    raise
                sleep(RETRY_SECONDS)

    def process(message_id: str, fields: dict) -> None:
        try:
            retrying("job", lambda: handle(fields))
        except transient:
            raise  # stopping: leave it unacked for the next worker
        except Exception:
            print(f"dropping message {message_id}:", flush=True)
            traceback.print_exc()
        retrying("ack", lambda: source.ack(message_id))

    while not stop.is_set():
        left = backlog.take()
        if left is not None:
            process(*left)
            continue
        for message_id, fields in retrying("queue", source.read):
            process(message_id, fields)


def start(
    n: int,
    make_source: Callable[[int], Source],
    backlog: Backlog,
    handle: Callable[[dict], None],
    *,
    transient: tuple[type[BaseException], ...],
    stop: threading.Event,
) -> list[threading.Thread]:
    threads = [
        threading.Thread(
            target=consume,
            args=(make_source(i), backlog, handle),
            kwargs={"transient": transient, "stop": stop},
            name=f"consumer-{i}",
            daemon=True,
        )
        for i in range(n)
    ]
    for t in threads:
        t.start()
    return threads
