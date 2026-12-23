"""FastAPI application entrypoint."""

from __future__ import annotations

from contextlib import asynccontextmanager
import logging
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.db import db_manager
from app.routers.health import router as health_router
from app.routers.invoices import router as invoices_router


def _configure_logging(level: str) -> None:
    logging.basicConfig(
        level=getattr(logging, level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Initialize upload directory and MongoDB connection without downloading model weights."""
    settings = get_settings()
    _configure_logging(settings.log_level)
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
    db_manager.connect(settings)
    try:
        yield
    finally:
        db_manager.close()


def create_app() -> FastAPI:
    """Create and configure the FastAPI application instance."""
    settings = get_settings()

    application = FastAPI(
        title="AI Invoice Processing API",
        version="1.0.0",
        description="FastAPI backend for AI-assisted invoice extraction, deterministic validation, duplicate detection, and clerk review.",
        lifespan=lifespan,
    )

    # Support wildcard subdomains like https://*.lovable.app via regex when present
    exact_origins = [o for o in settings.cors_origin_list if "*" not in o]
    wildcard_patterns = [
        "^" + o.replace(".", r"\.").replace("*", "[^/]+") + "$"
        for o in settings.cors_origin_list
        if "*" in o
    ]
    allow_origin_regex = "|".join(wildcard_patterns) if wildcard_patterns else None

    application.add_middleware(
        CORSMiddleware,
        allow_origins=exact_origins,
        allow_origin_regex=allow_origin_regex,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    application.include_router(health_router)
    application.include_router(invoices_router)

    return application


app = create_app()
