"""Streams a URL into a dataset's raw/ folder. Pure of job plumbing: takes
a requests session and an fsspec-style open function, so it is testable
with a fake HTTP response and a local directory."""

import shutil
import tempfile
import time
from contextlib import contextmanager
from dataclasses import dataclass
from urllib.parse import urljoin

from openscale import paths
from openscale.url_check import DisallowedURL, check_url, is_disallowed_ip

CHUNK = 8 * 1024 * 1024
MAX_REDIRECTS = 5
REDIRECT_STATUSES = {301, 302, 303, 307, 308}


def guarded_session():
    """A requests session that refuses to talk to a private address, checked
    on the connected socket before anything is sent. check_url() alone can be
    fooled: DNS may answer it with a public address and the connection a
    moment later with a private one. Through an outbound proxy (HTTPS_PROXY)
    the proxy makes the connection, so the socket check doesn't apply."""
    import requests
    from requests.adapters import HTTPAdapter
    from urllib3.connection import HTTPConnection, HTTPSConnection
    from urllib3.connectionpool import HTTPConnectionPool, HTTPSConnectionPool

    class Guard:
        def _new_conn(self):
            sock = super()._new_conn()
            ip = sock.getpeername()[0]
            if is_disallowed_ip(ip):
                sock.close()
                raise DisallowedURL(f"{self.host} connected to a private or local address ({ip})")
            return sock

    class GuardedHTTP(Guard, HTTPConnection):
        pass

    class GuardedHTTPS(Guard, HTTPSConnection):
        pass

    class HTTPPool(HTTPConnectionPool):
        ConnectionCls = GuardedHTTP

    class HTTPSPool(HTTPSConnectionPool):
        ConnectionCls = GuardedHTTPS

    class GuardedAdapter(HTTPAdapter):
        def init_poolmanager(self, *args, **kwargs):
            super().init_poolmanager(*args, **kwargs)
            self.poolmanager.pool_classes_by_scheme = {"http": HTTPPool, "https": HTTPSPool}

    session = requests.Session()
    session.mount("http://", GuardedAdapter())
    session.mount("https://", GuardedAdapter())
    return session


@contextmanager
def _open_checked(session, url: str, resolver):
    """GETs url, following redirects by hand so that every hop, not only the
    address the person typed, is checked before it is requested."""
    for _ in range(MAX_REDIRECTS + 1):
        check_url(url, resolver) if resolver else check_url(url)
        with session.get(url, stream=True, timeout=(10, 60), allow_redirects=False) as resp:
            location = resp.headers.get("Location")
            if resp.status_code in REDIRECT_STATUSES and location:
                url = urljoin(url, location)
                continue
            yield resp
            return
    raise ValueError(f"too many redirects (more than {MAX_REDIRECTS})")


@dataclass
class FetchResult:
    key: str
    bytes_written: int
    seconds: float


def pick_filename(url: str, content_type: str | None) -> str:
    """The last path segment when it has a supported extension, else a name
    derived from the Content-Type. Mirrors datasets.FilenameFromURL on the
    Go side, plus the content-type fallback only the fetcher can apply."""
    from urllib.parse import urlparse

    from openscale.readers import is_supported

    name = urlparse(url).path.rsplit("/", 1)[-1]
    if name and is_supported(name):
        return name
    ct = (content_type or "").split(";")[0].strip().lower()
    ext = {
        "text/csv": ".csv",
        "application/csv": ".csv",
        "text/tab-separated-values": ".tsv",
        "application/json": ".json",
        "application/x-ndjson": ".jsonl",
        "application/jsonl": ".jsonl",
        "application/vnd.apache.parquet": ".parquet",
        "application/octet-stream": ".parquet",
    }.get(ct)
    if ext is None:
        raise ValueError(f"cannot tell the file type of {url!r} (Content-Type {content_type!r}); give the URL a .csv/.parquet/.json extension")
    base = name or "download"
    return base + ext


def fetch_to_raw(session, open_fn, url: str, project_id: str, dataset_id: str, max_bytes: int, log, resolver=None) -> FetchResult:
    """Downloads url to raw/<filename> in CHUNK-sized pieces, refusing
    private addresses (redirects included) and anything over max_bytes. `open_fn(key, 'wb')`
    returns a writable file-like (fsspec's s3 open in production)."""
    started = time.monotonic()
    with _open_checked(session, url, resolver) as resp:
        resp.raise_for_status()
        length = resp.headers.get("Content-Length")
        if length and int(length) > max_bytes:
            raise ValueError(f"file is {int(length)} bytes, over the {max_bytes} byte limit")
        filename = pick_filename(url, resp.headers.get("Content-Type"))
        key = paths.raw_prefix(project_id, dataset_id) + filename
        log(f"downloading {url} -> {key}")
        written = 0
        # To local disk first: leaving a lake file's with-block completes the
        # upload even on an exception, so a download that broke off would have
        # replaced a refreshed dataset's good file with half of a new one.
        with tempfile.TemporaryFile() as spool:
            for chunk in resp.iter_content(chunk_size=CHUNK):
                if not chunk:
                    continue
                written += len(chunk)
                if written > max_bytes:
                    raise ValueError(f"download exceeded the {max_bytes} byte limit")
                spool.write(chunk)
                if written % (64 * 1024 * 1024) < CHUNK:
                    log(f"  {written // (1024 * 1024)} MiB")
            spool.seek(0)
            with open_fn(key, "wb") as out:
                shutil.copyfileobj(spool, out, CHUNK)
    return FetchResult(key=key, bytes_written=written, seconds=time.monotonic() - started)
