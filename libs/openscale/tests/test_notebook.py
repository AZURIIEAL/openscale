"""openscale.notebook against a fake control-plane over real HTTP."""

import io
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

pd = pytest.importorskip("pandas")
pa = pytest.importorskip("pyarrow")
import pyarrow.parquet as pq  # noqa: E402

from openscale import notebook  # noqa: E402

TOKEN = "osk_test"


def parquet_bytes(df):
    buf = io.BytesIO()
    pq.write_table(pa.Table.from_pandas(df, preserve_index=False), buf)
    return buf.getvalue()


PARTS = {
    "part-00000.parquet": parquet_bytes(pd.DataFrame({"species": ["Adelie", "Gentoo"], "mass_g": [3700, 5076]})),
    "part-00001.parquet": parquet_bytes(pd.DataFrame({"species": ["Chinstrap"], "mass_g": [3733]})),
}


class FakeControlPlane(BaseHTTPRequestHandler):
    requests = []

    def log_message(self, *args):
        pass

    def reply(self, status, body, content_type="application/json"):
        raw = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def authorised(self):
        FakeControlPlane.requests.append((self.command, self.path, self.headers.get("Authorization")))
        if self.headers.get("Authorization") != f"Bearer {TOKEN}":
            self.reply(401, b"not signed in", "text/plain")
            return False
        return True

    def do_GET(self):
        if not self.authorised():
            return
        base = "/api/projects/sales/datasets"
        if self.path == base:
            return self.reply(200, [
                {"name": "penguins", "status": "ready", "rowCount": 3, "layer": "bronze",
                 "columns": [{"name": "species", "type": "VARCHAR"}, {"name": "mass_g", "type": "BIGINT"}]},
                {"name": "later", "status": "pending", "columns": []},
            ])
        if self.path == base + "/penguins/files":
            return self.reply(200, [{"name": n, "sizeBytes": len(b)} for n, b in PARTS.items()])
        if self.path.startswith(base + "/penguins/files/"):
            return self.reply(200, PARTS[self.path.rsplit("/", 1)[1]], "application/vnd.apache.parquet")
        if self.path == base + "/later/files":
            return self.reply(409, b"dataset later is pending, not ready", "text/plain")
        self.reply(404, b"dataset not found", "text/plain")

    def do_POST(self):
        if not self.authorised():
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if body["sql"].startswith("bad"):
            return self.reply(200, {"error": "Parser Error: syntax error at or near \"bad\""})
        # The real shape: /api/projects/{p}/query names its columns as plain strings.
        self.reply(200, {"columns": ["n", "s"],
                         "rows": [[1, "a"], [2, "b"]], "rowCount": 2, "truncated": body["sql"].endswith("big")})


@pytest.fixture()
def server():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), FakeControlPlane)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    notebook.configure(project="sales", token=TOKEN, url=f"http://127.0.0.1:{srv.server_port}")
    FakeControlPlane.requests = []
    yield srv
    srv.shutdown()
    notebook.configure(project=None, token=None)


def test_dataset_reads_every_part_into_one_frame(server):
    df = notebook.dataset("penguins")
    assert list(df.columns) == ["species", "mass_g"]
    assert df["species"].tolist() == ["Adelie", "Gentoo", "Chinstrap"]
    assert all(auth == f"Bearer {TOKEN}" for _, _, auth in FakeControlPlane.requests)


def test_dataset_can_pick_columns(server):
    assert list(notebook.dataset("penguins", columns=["mass_g"]).columns) == ["mass_g"]


def test_datasets_lists_the_project(server):
    listing = notebook.datasets()
    assert listing["name"].tolist() == ["penguins", "later"]
    assert listing.loc[0, "rows"] == 3
    assert listing.loc[0, "columns"] == "species, mass_g"


def test_sql_returns_a_frame(server):
    df = notebook.sql("SELECT 1")
    assert df.to_dict("list") == {"n": [1, 2], "s": ["a", "b"]}


def test_sql_warns_when_rows_were_cut(server):
    with pytest.warns(UserWarning, match="first 2 rows"):
        notebook.sql("SELECT * FROM big")


def test_errors_say_what_went_wrong(server):
    with pytest.raises(notebook.OpenScaleError, match="syntax error"):
        notebook.sql("bad sql")
    with pytest.raises(notebook.OpenScaleError, match="no dataset named 'nope' in sales"):
        notebook.dataset("nope")
    with pytest.raises(notebook.OpenScaleError, match="not ready"):
        notebook.dataset("later")


def test_expired_token_says_how_to_fix_it(server):
    notebook.configure(project="sales", token="osk_old", url=notebook._config["url"])
    with pytest.raises(notebook.OpenScaleError, match="Restart the kernel"):
        notebook.datasets()


def test_unconfigured_kernel_explains_itself():
    notebook.configure(project=None, token=None)
    with pytest.raises(notebook.OpenScaleError, match="OpenScale notebook editor"):
        notebook.dataset("penguins")
