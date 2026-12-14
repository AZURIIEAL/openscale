"""Redis connection for live job control (live_control.py), using the
same REDIS_ADDR env var as redis_client.py."""

import os

import redis

REDIS_ADDR = os.environ.get("REDIS_ADDR", "localhost:6379")


def get_redis_client() -> "redis.Redis":
    host, _, port = REDIS_ADDR.partition(":")
    return redis.Redis(host=host, port=int(port or 6379), decode_responses=True)
