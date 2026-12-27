"""The API process also serves the compiled site. Uses a small stand-in build."""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.database import session as session_module
from app.main import create_app
from app.web import PAGES, serve_frontend

FRONTEND = Path(__file__).resolve().parents[2] / "frontend"


@pytest.fixture()
def site(tmp_path, monkeypatch):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>NETZERO SITE</html>", encoding="utf-8")
    (dist / "assets" / "index-abc123.js").write_text("export const a = 1;" * 200, encoding="utf-8")
    (dist / "assets" / "index-abc123.css").write_text("body{}", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("PRIVATE", encoding="utf-8")
    (dist / ".env").write_text("GROQ_API_KEY=PRIVATE", encoding="utf-8")
    monkeypatch.setenv("FRONTEND_DIST", str(dist))
    from app.config import get_settings

    get_settings.cache_clear()
    yield TestClient(create_app())  # Not entered, so startup never opens the local database.
    monkeypatch.undo()
    get_settings.cache_clear()


def test_every_page_opens_directly(site):
    for page in PAGES:
        res = site.get(page)
        assert res.status_code == 200 and "NETZERO SITE" in res.text, page
        assert res.headers["content-type"].startswith("text/html")
        assert res.headers["cache-control"] == "no-cache"
    assert site.head("/agent").status_code == 200
    assert site.get("/agent/").status_code == 200


def test_page_list_matches_the_react_router():
    routes = re.findall(r'<Route path="(/[^"]*)"', (FRONTEND / "src" / "App.tsx").read_text(encoding="utf-8"))
    assert set(routes) == PAGES


def test_assets_have_correct_types_and_long_caching(site):
    js, css = site.get("/assets/index-abc123.js"), site.get("/assets/index-abc123.css")
    assert js.headers["content-type"].startswith("text/javascript") and css.headers["content-type"].startswith("text/css")
    assert "immutable" in js.headers["cache-control"] and js.headers["content-encoding"] == "gzip"
    assert js.headers["x-content-type-options"] == "nosniff"
    missing = site.get("/assets/index-old.js")
    assert missing.status_code == 404 and missing.json() and "immutable" not in missing.headers["cache-control"]


def test_unknown_api_routes_stay_json(site):
    for path in ("/api", "/api/nope", "/api/nope/deeper"):
        res = site.get(path)
        assert res.status_code == 404 and res.json() == {"detail": "Not Found"}
        assert res.headers["cache-control"] == "no-store"
    assert site.post("/api/nope").status_code == 404
    assert site.delete("/api/health").status_code == 405
    assert site.post("/network").status_code == 404


def test_unknown_pages_are_404_but_show_the_site(site):
    res = site.get("/no-such-page")
    assert res.status_code == 404 and "NETZERO SITE" in res.text


@pytest.mark.parametrize("path", [
    "/.env", "/backend/.env", "/data/netzero.db", "/netzero.db", "/index.html.bak", "/secret.txt",
    "/assets/../../secret.txt", "/assets/..%2f..%2fsecret.txt", "/assets/%2e%2e/%2e%2e/secret.txt",
    "/assets/..%5c..%5csecret.txt", "/assets/../.env", "/assets/%2e%2e/.env", "/..%2f..%2fsecret.txt", "/%2e%2e/secret.txt",
])
def test_no_other_file_can_be_read(site, path):
    res = site.get(path)
    assert res.status_code == 404 and "PRIVATE" not in res.text


def test_without_a_build_only_the_api_exists(tmp_path):
    app = FastAPI()
    serve_frontend(app, tmp_path / "missing")
    assert TestClient(app).get("/network").json() == {"detail": "Not Found"}


def test_sqlite_folder_is_created(tmp_path):
    session_module._ensure_sqlite_folder(f"sqlite:///{(tmp_path / 'new' / 'deep' / 'a.db').as_posix()}")
    assert (tmp_path / "new" / "deep").is_dir()
    session_module._ensure_sqlite_folder("sqlite:///:memory:")
