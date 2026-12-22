"""The queue loop, driven with in-memory sources: no Redis or Postgres."""

import threading

import pytest

import consumer


class Transient(Exception):
    pass


class FakeSource:
    def __init__(self, messages, stop):
        self.messages, self.stop, self.acked = list(messages), stop, []

    def read(self):
        if not self.messages:
            self.stop.set()
            return []
        item = self.messages.pop(0)
        if isinstance(item, Exception):
            raise item
        return [item]

    def ack(self, message_id):
        self.acked.append(message_id)


def drain(messages, handle, backlog=()):
    stop = threading.Event()
    source = FakeSource(messages, stop)
    consumer.consume(source, consumer.Backlog(backlog), handle, transient=(Transient,), stop=stop, sleep=lambda _: None)
    return source


def test_messages_are_handled_then_acked():
    seen = []
    source = drain([("1", {"a": 1}), ("2", {"a": 2})], seen.append)
    assert seen == [{"a": 1}, {"a": 2}]
    assert source.acked == ["1", "2"]


def test_what_a_dead_worker_left_behind_goes_first():
    seen = []
    source = drain([("9", "new")], seen.append, backlog=[("1", "old"), ("2", "older")])
    assert seen == ["old", "older", "new"]
    assert source.acked == ["1", "2", "9"]


def test_a_database_outage_retries_the_message_instead_of_losing_it():
    attempts = []

    def handle(fields):
        attempts.append(fields)
        if len(attempts) < 3:
            raise Transient("postgres is down")

    source = drain([("1", "job")], handle)
    assert attempts == ["job"] * 3
    assert source.acked == ["1"]


def test_a_bad_message_is_dropped_and_the_loop_goes_on():
    def handle(fields):
        if fields == "bad":
            raise KeyError("payload")
        seen.append(fields)

    seen = []
    source = drain([("1", "bad"), ("2", "good")], handle)
    assert seen == ["good"]
    assert source.acked == ["1", "2"]


def test_a_queue_outage_is_waited_out():
    seen = []
    drain([Transient("redis is down"), ("1", "job")], seen.append)
    assert seen == ["job"]


def test_a_long_job_does_not_hold_up_the_next():
    stop, release, second_ran = threading.Event(), threading.Event(), threading.Event()
    lock, messages = threading.Lock(), [("1", "long"), ("2", "short")]

    class Shared:
        def read(self):
            with lock:
                if messages:
                    return [messages.pop(0)]
            stop.wait(0.01)
            return []

        def ack(self, _id):
            pass

    def handle(fields):
        if fields == "long":
            assert release.wait(5)
        else:
            second_ran.set()

    threads = consumer.start(2, lambda _i: Shared(), consumer.Backlog(), handle, transient=(), stop=stop)
    assert second_ran.wait(5), "the short job waited for the long one"
    release.set()
    stop.set()
    for t in threads:
        t.join(5)
        assert not t.is_alive()


@pytest.mark.parametrize("raw, want", [(None, 2), ("", 2), ("4", 4), ("0", 1), ("-3", 1), ("many", 2)])
def test_concurrency_setting(raw, want):
    assert consumer.concurrency(raw) == want
