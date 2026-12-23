"""Gamification domain models - append-only points ledger (§14 DDL)."""

from datetime import datetime
from typing import Any

import sqlalchemy as sa
from sqlalchemy import CheckConstraint, Index, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class AchievementDefinition(Base):
    """DB-editable presentation and rule metadata for activity/streak badges."""

    __tablename__ = "achievement_definitions"

    key: Mapped[str] = mapped_column(Text, primary_key=True)
    group_key: Mapped[str] = mapped_column(Text, nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    name_en: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    description_en: Mapped[str | None] = mapped_column(Text, nullable=True)
    image_url: Mapped[str] = mapped_column(Text, nullable=False)
    rule_: Mapped[dict[str, Any]] = mapped_column(
        "rule", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb"), default=dict
    )
    sort_order: Mapped[int] = mapped_column(
        sa.Integer, nullable=False, server_default="0", default=0
    )
    is_active: Mapped[bool] = mapped_column(
        sa.Boolean, nullable=False, server_default=sa.text("true"), default=True
    )
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True),
        nullable=False,
        server_default=sa.func.now(),
        onupdate=sa.func.now(),
    )


class PointEvent(Base):
    """Append-only points event. Reversals are negative rows pointing at the original."""

    __tablename__ = "point_events"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('visit','discovery_bonus','revisit','reversal','achievement','adjustment')",
            name="point_events_kind_check",
        ),
        Index("ix_point_events_user_created", "user_id", sa.text("created_at DESC")),
        Index("ix_point_events_poi_created", "poi_id", sa.text("created_at DESC")),
        Index(
            "uq_point_events_visit_kind",
            "visit_id",
            "kind",
            unique=True,
            postgresql_where=sa.text(
                "visit_id IS NOT NULL AND reverses_event_id IS NULL"
            ),
        ),
        Index(
            "uq_point_events_reverses_event_id",
            "reverses_event_id",
            unique=True,
            postgresql_where=sa.text("reverses_event_id IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    poi_id: Mapped[int | None] = mapped_column(
        sa.Integer, sa.ForeignKey("pois.id", ondelete="SET NULL"), nullable=True
    )
    visit_id: Mapped[int | None] = mapped_column(
        sa.Integer, sa.ForeignKey("visits.id", ondelete="SET NULL"), nullable=True
    )
    reverses_event_id: Mapped[int | None] = mapped_column(
        sa.Integer, sa.ForeignKey("point_events.id", ondelete="SET NULL"), nullable=True
    )
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    points: Mapped[int] = mapped_column(sa.Integer, nullable=False)
    metadata_: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb"), default=dict
    )
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )
