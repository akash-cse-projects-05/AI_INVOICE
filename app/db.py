"""MongoDB Atlas / PyMongo connection management, indexes, and ObjectId helpers."""

from __future__ import annotations

from datetime import datetime, timezone
import logging
from typing import Optional

from bson import ObjectId
from fastapi import HTTPException, status
from pymongo import ASCENDING, DESCENDING, MongoClient
from pymongo.collection import Collection
from pymongo.database import Database
from pymongo.errors import PyMongoError

from app.config import Settings

logger = logging.getLogger(__name__)


def utc_now() -> datetime:
    """Return the current UTC datetime (timezone-aware)."""
    return datetime.now(timezone.utc)


def parse_object_id(invoice_id: str) -> ObjectId:
    """Validate and parse a MongoDB ObjectId string, raising HTTP 400 if invalid."""
    if not ObjectId.is_valid(invoice_id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid invoice ID format",
        )
    return ObjectId(invoice_id)


def ensure_indexes(collection: Collection) -> None:
    """Create required MongoDB indexes for duplicates, sorting, and concurrency."""
    collection.create_index([("file_hash", ASCENDING)], name="idx_file_hash")
    collection.create_index(
        [("normalized_vendor", ASCENDING), ("normalized_invoice_number", ASCENDING)],
        name="idx_norm_vendor_invoice",
    )
    collection.create_index(
        [("status", ASCENDING), ("created_at", DESCENDING)],
        name="idx_status_created_at",
    )
    # Prevent duplicate approved invoices atomically at the database level.
    collection.create_index(
        [("normalized_vendor", ASCENDING), ("normalized_invoice_number", ASCENDING)],
        name="uniq_approved_vendor_invoice",
        unique=True,
        partialFilterExpression={
            "status": "approved",
            "normalized_vendor": {"$type": "string"},
            "normalized_invoice_number": {"$type": "string"},
        },
    )

    collection.create_index(
        [("file_hash", ASCENDING)], name="uniq_approved_file_hash",
        unique=True,
        partialFilterExpression={"status": "approved", "file_hash": {"$type": "string"}},
    )


class DatabaseManager:
    """Holds the PyMongo client and database reference."""

    def __init__(self) -> None:
        self.client: Optional[MongoClient] = None
        self.db: Optional[Database] = None

    def connect(self, settings: Settings) -> None:
        """Initialize MongoClient and ensure indexes exist."""
        if self.client is not None:
            return
        self.client = MongoClient(
            settings.mongodb_uri,
            serverSelectionTimeoutMS=5000,
            tz_aware=True,
        )
        self.db = self.client[settings.mongodb_db_name]
        # Fail startup if safety indexes cannot be created. Approval depends on them.
        try:
            ensure_indexes(self.invoices)
        except PyMongoError:
            self.close()
            raise
        logger.info("MongoDB connected and indexes ensured")

    def close(self) -> None:
        """Close the MongoClient connection."""
        if self.client is not None:
            self.client.close()
            self.client = None
            self.db = None

    @property
    def invoices(self) -> Collection:
        if self.db is None:
            raise RuntimeError("Database is not initialized")
        return self.db["invoices"]

    def ping(self) -> bool:
        """Check whether MongoDB is reachable."""
        if self.client is None:
            return False
        try:
            self.client.admin.command("ping")
            return True
        except PyMongoError:
            return False


db_manager = DatabaseManager()
