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


# ---- save() ----


class FakeLake(FakeControlPlane):
    """Datasets save() writes to: `fresh` doesn't exist yet, `mine` is an
    upload, `feed` comes from a URL, `clean` is written by a job."""

    datasets = {}
    uploads = []
    ingest = ("ready", None)

    def do_GET(self):
        if not self.authorised():
            return
        name = self.path.rsplit("/", 1)[1]
        ds = FakeLake.datasets.get(name)
        if ds is None:
            return self.reply(404, b"dataset not found", "text/plain")
        # Ingest finishes on the second look.
        ds["looks"] = ds.get("looks", 0) + 1
        status = ds["final"] if ds["looks"] > 1 and ds["status"] == "pending" else ds["status"]
        self.reply(200, {"name": name, "status": status, "rowCount": 2, "error": ds.get("error"),
                         "source": {"kind": ds["kind"]}})

    def do_POST(self):
        if not self.authorised():
            return
        import email.parser
        import email.policy

        raw = self.rfile.read(int(self.headers["Content-Length"]))
        msg = email.parser.BytesParser(policy=email.policy.default).parsebytes(
            b"Content-Type: " + self.headers["Content-Type"].encode() + b"\r\n\r\n" + raw)
        parts = [(p.get_param("name", header="content-disposition"), p.get_filename(), p.get_payload(decode=True))
                 for p in msg.iter_parts()]
        FakeLake.uploads.append((self.path, parts))
        file_part = parts[-1]
        assert file_part[0] == "file", "fields must come before the file"
        table = pq.read_table(io.BytesIO(file_part[2]))
        name = self.path.rsplit("/", 2)[1] if self.path.endswith("/files") else dict((p[0], p[2]) for p in parts)["name"].decode()
        final, error = FakeLake.ingest
        FakeLake.datasets[name] = {"kind": "upload", "status": "pending", "final": final, "error": error,
                                   "rows": table.num_rows}
        self.reply(202, {"name": name, "status": "pending"})


@pytest.fixture()
def lake():
    FakeLake.datasets = {
        "mine": {"kind": "upload", "status": "ready"},
        "feed": {"kind": "url", "status": "ready"},
        "clean": {"kind": "derived", "status": "ready"},
    }
    FakeLake.uploads = []
    FakeLake.ingest = ("ready", None)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), FakeLake)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    notebook.configure(project="sales", token=TOKEN, url=f"http://127.0.0.1:{srv.server_port}")
    notebook._config["poll_seconds"] = 0
    yield srv
    srv.shutdown()
    notebook.configure(project=None, token=None)


FRAME = pd.DataFrame({"region": ["us", "eu"], "total": [10, 20]})


def test_save_makes_a_new_dataset_and_waits_for_it(lake):
    saved = notebook.save(FRAME, "fresh")
    path, parts = FakeLake.uploads[0]
    assert path == "/api/projects/sales/datasets"
    assert [(n, f) for n, f, _ in parts] == [("name", None), ("file", "fresh.parquet")]
    assert FakeLake.datasets["fresh"]["rows"] == 2
    assert saved["status"] == "ready"


def test_save_replaces_an_uploaded_dataset(lake):
    notebook.save(FRAME, "mine")
    path, parts = FakeLake.uploads[0]
    assert path == "/api/projects/sales/datasets/mine/files"
    assert [(n, v) for n, _, v in parts[:-1]] == [("replace", b"true")]


@pytest.mark.parametrize("name, says", [("feed", "downloaded from a URL"), ("clean", "written by a job")])
def test_save_wont_overwrite_datasets_it_doesnt_own(lake, name, says):
    with pytest.raises(notebook.OpenScaleError, match=says):
        notebook.save(FRAME, name)
    assert FakeLake.uploads == []


def test_save_reports_a_failed_ingest(lake):
    FakeLake.ingest = ("failed", "bad column")
    with pytest.raises(notebook.OpenScaleError, match="bad column"):
        notebook.save(FRAME, "mine")


def test_save_needs_a_dataframe(lake):
    with pytest.raises(notebook.OpenScaleError, match="DataFrame"):
        notebook.save([1, 2], "fresh")
