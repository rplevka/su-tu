from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import CheckConstraint, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class Visit(Base):
    __tablename__ = "visits"
    __table_args__ = (
        CheckConstraint("accessibility_rating >= 1 AND accessibility_rating <= 5", name="ck_visits_accessibility_rating"),
        CheckConstraint("popularity_rating >= 1 AND popularity_rating <= 5", name="ck_visits_popularity_rating"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    point_id: Mapped[str] = mapped_column(ForeignKey("points.id", ondelete="CASCADE"), nullable=False)
    visited_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    accessibility_rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    popularity_rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    transport_mode: Mapped[str | None] = mapped_column(String(20), nullable=True)
    weather: Mapped[str | None] = mapped_column(String(100), nullable=True)
    distance_from_point: Mapped[float | None] = mapped_column(Float, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    user = relationship("User", back_populates="visits")
    point = relationship("Point", back_populates="visits")
    photos = relationship("Photo", back_populates="visit", cascade="all, delete-orphan")
