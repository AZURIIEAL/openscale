"""Jupyter Server extension: sends http://localhost:8888/ (and /lab, /tree) to
where this server really is, /jupyter/, instead of answering 404."""

from tornado.web import RequestHandler


class ToBaseUrl(RequestHandler):
    def initialize(self, base_url):
        self.base_url = base_url

    def get(self, path=""):
        query = f"?{self.request.query}" if self.request.query else ""
        self.redirect(f"{self.base_url}{path or 'lab'}{query}")


def _load_jupyter_server_extension(app):
    base = app.web_app.settings["base_url"]
    if base != "/":
        app.web_app.add_handlers(".*$", [(r"/((?:lab|tree|notebooks)(?:/.*)?)?", ToBaseUrl, {"base_url": base})])
