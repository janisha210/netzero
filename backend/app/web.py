"""Serves the compiled React site from the API process, so one service can host both."""

from __future__ import annotations

import mimetypes
from pathlib import Path

from fastapi import FastAPI
from fastapi.exception_handlers import http_exception_handler
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import MutableHeaders
from starlette.exceptions import HTTPException as StarletteHTTPException

# Windows can map .js to text/plain in its registry, which browsers refuse to run as a module.
for _ext, _mime in {".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".woff2": "font/woff2"}.items():
    mimetypes.add_type(_mime, _ext)

# The pages in frontend/src/App.tsx.
PAGES = frozenset({"/", "/network", "/invoices", "/agent", "/approvals", "/settlements", "/simulator", "/audit"})
SERVER_PATHS = ("/api", "/docs", "/redoc", "/openapi.json", "/assets")


class ResponseHeaders:
    """Adds caching rules and basic browser protections to every response."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope["path"]

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "SAMEORIGIN"
                headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
                if path.startswith("/assets/") and message["status"] in (200, 304):
                    # Vite puts a content hash in these names, so a changed file gets a new name.
                    headers["Cache-Control"] = "public, max-age=31536000, immutable"
                elif path == "/api" or path.startswith("/api/"):
                    headers["Cache-Control"] = "no-store"
                else:
                    headers["Cache-Control"] = "no-cache"
            await send(message)

        await self.app(scope, receive, send_with_headers)


def _is_server_path(path: str) -> bool:
    return any(path == p or path.startswith(p + "/") for p in SERVER_PATHS)


def serve_frontend(app: FastAPI, dist: Path) -> None:
    """Serve ``dist`` when it has been built. Without a build the app stays API-only.

    Only two things are ever read from disk: files inside ``dist/assets`` and ``dist/index.html``.
    """
    index = dist / "index.html"
    if not index.is_file():
        return
    if (dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

    @app.exception_handler(StarletteHTTPException)
    async def page_or_error(request, exc: StarletteHTTPException):
        path = request.url.path
        is_page_request = (
            exc.status_code == 404
            and request.method in ("GET", "HEAD")
            and not _is_server_path(path)
            and "." not in path
        )
        if not is_page_request:
            return await http_exception_handler(request, exc)
        # An unknown address still opens the site, which then returns the visitor to the homepage.
        known = (path.rstrip("/") or "/") in PAGES
        return FileResponse(index, status_code=200 if known else 404, media_type="text/html")
