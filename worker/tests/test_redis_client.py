import pytest

redis = pytest.importorskip("redis")

import redis_client  # noqa: E402


class FakeRedis:
    def __init__(self, error=None):
        self.error, self.calls = error, []

    def xgroup_create(self, stream, group, id, mkstream):
        self.calls.append((stream, group, id, mkstream))
        if self.error:
            raise redis.ResponseError(self.error)


def test_a_new_group_starts_with_what_is_already_queued():
    # On a fresh install the control-plane can queue jobs before the worker
    # first starts; "$" would skip those for good.
    client = FakeRedis()
    redis_client.ensure_consumer_group(client, "jobs", "workers")
    assert client.calls == [("jobs", "workers", "0", True)]


def test_an_existing_group_is_kept_and_other_errors_surface():
    redis_client.ensure_consumer_group(FakeRedis("BUSYGROUP Consumer Group name already exists"), "jobs", "workers")
    with pytest.raises(redis.ResponseError):
        redis_client.ensure_consumer_group(FakeRedis("WRONGTYPE"), "jobs", "workers")
