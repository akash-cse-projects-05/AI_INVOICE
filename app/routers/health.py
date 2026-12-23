"""Health check router."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.config import Settings, get_settings
from app.db import db_manager
from app.models import HealthResponse
from app.services.ai_extractor import ai_extractor

router = APIRouter(tags=["Health"])


@router.get("/health", response_model=HealthResponse)
def health_check(settings: Settings = Depends(get_settings)) -> HealthResponse:
    """Return service, database, model, and storage readiness."""
    db_ok = db_manager.ping()
    upload_ready = settings.upload_dir.exists() and settings.upload_dir.is_dir()
    return HealthResponse(
        status="ok" if db_ok else "degraded",
        database="connected" if db_ok else "disconnected",
        model_id=settings.model_id,
        model_loaded=ai_extractor.is_loaded,
        upload_dir_ready=upload_ready,
    )
