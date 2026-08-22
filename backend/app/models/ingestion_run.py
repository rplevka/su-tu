from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, DateTime, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class IngestionRun(Base):
    __tablename__ = "ingestion_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    source_name: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    query_version: Mapped[str] = mapped_column(String(20), nullable=False)
    query_params: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    total_fetched: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    imported_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    updated_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    deprecated_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    finished_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    created_points = relationship("Point", foreign_keys="Point.created_run_id", back_populates="created_run", lazy="selectin")
    last_seen_points = relationship("Point", foreign_keys="Point.last_seen_run_id", back_populates="last_seen_run", lazy="selectin")
    coverages = relationship("IngestionCoverage", back_populates="ingestion_run", cascade="all, delete-orphan", lazy="selectin")
