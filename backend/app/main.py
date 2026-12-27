"""FastAPI application entrypoint for NETZERO."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from app.api.routes import router
from app.config import get_settings
from app.database.session import SessionLocal, init_db
from app.services.settlement_service import DEFAULT_SESSION_ID, ensure_session
from app.web import ResponseHeaders, serve_frontend


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    if not get_settings().public_demo:  # Public visitors each get their own session instead.
        with SessionLocal() as db:
            ensure_session(db, DEFAULT_SESSION_ID, scenario="scenario_a")
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="NETZERO API",
        description=(
            "Settle more. Transfer less. Autonomous AI-powered multilateral invoice netting "
            "and liquidity coordination sandbox. Synthetic demonstration data only."
        ),
        version="1.0.0",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials="*" not in settings.cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=6)
    app.add_middleware(ResponseHeaders)
    app.include_router(router)
    serve_frontend(app, settings.frontend_dist)
    return app


app = create_app()
