from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import BIGINT, JSON, Boolean, DateTime, Float, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class Point(Base):
    __tablename__ = "points"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    latitude: Mapped[float] = mapped_column(Float, index=True, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, index=True, nullable=False)
    source: Mapped[str] = mapped_column(String(20), default="custom", nullable=False)
    osm_id: Mapped[int | None] = mapped_column(BIGINT, index=True, nullable=True)
    category_id: Mapped[str] = mapped_column(ForeignKey("categories.id", ondelete="RESTRICT"), nullable=False)
    tags: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_run_id: Mapped[str | None] = mapped_column(ForeignKey("ingestion_runs.id", ondelete="SET NULL"), nullable=True)
    last_seen_run_id: Mapped[str | None] = mapped_column(ForeignKey("ingestion_runs.id", ondelete="SET NULL"), nullable=True)
    query_version: Mapped[str | None] = mapped_column(String(20), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    category = relationship("Category", back_populates="points")
    creator = relationship("User", back_populates="points")
    visits = relationship("Visit", back_populates="point", cascade="all, delete-orphan")
    created_run = relationship("IngestionRun", foreign_keys=[created_run_id], back_populates="created_points")
    last_seen_run = relationship("IngestionRun", foreign_keys=[last_seen_run_id], back_populates="last_seen_points")

    @property
    def category_slug(self) -> str | None:
        return self.category.slug if self.category else None
