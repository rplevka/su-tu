"""Visit domain model - immutable log (§14 DDL, §11 validation)."""

from datetime import datetime

import sqlalchemy as sa
from geoalchemy2 import Geography
from geoalchemy2.elements import WKBElement
from sqlalchemy import Index, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class Visit(Base):
    __tablename__ = "visits"
    __table_args__ = (
        UniqueConstraint("user_id", "poi_id", name="uq_visits_user_poi"),
        Index("ix_visits_user_id", "user_id"),
        Index("ix_visits_poi_id", "poi_id"),
        Index("ix_visits_fix_geom", "fix_geom", postgresql_using="gist"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    poi_id: Mapped[int] = mapped_column(
        sa.Integer, sa.ForeignKey("pois.id", ondelete="RESTRICT"), nullable=False
    )
    client_uuid: Mapped[str | None] = mapped_column(Text, unique=True, nullable=True)
    visited_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )
    fix_geom: Mapped[WKBElement | None] = mapped_column(
        Geography(geometry_type="POINT", srid=4326, spatial_index=False), nullable=True
    )
    fix_accuracy_m: Mapped[float | None] = mapped_column(sa.Float, nullable=True)
    fix_timestamp: Mapped[datetime | None] = mapped_column(
        sa.DateTime(timezone=True), nullable=True
    )
    distance_m: Mapped[float | None] = mapped_column(sa.Float, nullable=True)
    is_verified: Mapped[bool] = mapped_column(
        sa.Boolean, nullable=False, server_default=sa.text("true"), default=True
    )
    validation_code: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )
