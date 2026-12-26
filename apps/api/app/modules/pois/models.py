"""POI domain models - single table + category taxonomy (§5, §14 DDL)."""

from datetime import datetime
from typing import Any

import sqlalchemy as sa
from geoalchemy2 import Geography
from geoalchemy2.elements import WKBElement
from sqlalchemy import CheckConstraint, Index, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base


class Category(Base):
    """Taxonomy entry - data-driven per §5.2. Adding a category is a DB row, not migration."""

    __tablename__ = "categories"
    __table_args__ = (
        CheckConstraint("slug ~ '^[a-z0-9-]+$'", name="categories_slug_check"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True, autoincrement=True)
    slug: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    name_en: Mapped[str | None] = mapped_column(Text, nullable=True)
    icon: Mapped[str] = mapped_column(Text, nullable=False)
    color: Mapped[str] = mapped_column(Text, nullable=False)
    sort_order: Mapped[int] = mapped_column(
        sa.Integer, nullable=False, server_default=sa.text("0"), default=0
    )
    config: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=sa.text("'{}'::jsonb"), default=dict
    )
    is_enabled: Mapped[bool] = mapped_column(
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

    pois: Mapped[list["Poi"]] = relationship(back_populates="category")


class Poi(Base):
    """Single POI table for all categories - no per-type tables (§14)."""

    __tablename__ = "pois"
    __table_args__ = (
        CheckConstraint(
            "confidence IN ('high','medium','low')", name="pois_confidence_check"
        ),
        CheckConstraint(
            "status IN ('published','hidden','pending')", name="pois_status_check"
        ),
        Index("ix_pois_geom", "geom", postgresql_using="gist"),
        Index(
            "ix_pois_category_id_published",
            "category_id",
            postgresql_where=sa.text("status='published'"),
        ),
        Index("ix_pois_metadata", "metadata", postgresql_using="gin"),
        Index("ix_pois_alt_names", "alt_names", postgresql_using="gin"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True, autoincrement=True)
    category_id: Mapped[int] = mapped_column(
        sa.Integer, sa.ForeignKey("categories.id"), nullable=False
    )
    slug: Mapped[str | None] = mapped_column(Text, unique=True, nullable=True)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    alt_names: Mapped[list[str] | None] = mapped_column(ARRAY(Text), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    geom: Mapped[WKBElement] = mapped_column(
        Geography(geometry_type="POINT", srid=4326, spatial_index=False),
        nullable=False,
    )
    accuracy_m: Mapped[float | None] = mapped_column(sa.Float, nullable=True)
    source: Mapped[str] = mapped_column(Text, nullable=False)
    source_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_version: Mapped[str | None] = mapped_column(Text, nullable=True)
    confidence: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=sa.text("'published'"), default="published"
    )
    metadata_: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb"), default=dict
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

    category: Mapped["Category"] = relationship(back_populates="pois")


class PoiRelation(Base):
    """Generic directed relation between POIs, e.g. confluence -> river spring (§14)."""

    __tablename__ = "poi_relations"
    __table_args__ = (
        CheckConstraint("from_poi_id <> to_poi_id", name="poi_relations_distinct_check"),
        UniqueConstraint(
            "from_poi_id",
            "to_poi_id",
            "relation_type",
            name="uq_poi_relations_edge",
        ),
        Index("ix_poi_relations_from_type", "from_poi_id", "relation_type"),
        Index("ix_poi_relations_to", "to_poi_id"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True, autoincrement=True)
    from_poi_id: Mapped[int] = mapped_column(
        sa.Integer, sa.ForeignKey("pois.id", ondelete="CASCADE"), nullable=False
    )
    to_poi_id: Mapped[int] = mapped_column(
        sa.Integer, sa.ForeignKey("pois.id", ondelete="CASCADE"), nullable=False
    )
    relation_type: Mapped[str] = mapped_column(Text, nullable=False)
    metadata_: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb"), default=dict
    )
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )


class StagingPoi(Base):
    """Ingestion candidates before publish (§6.4, §14)."""

    __tablename__ = "staging_pois"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending','approved','rejected')",
            name="staging_pois_status_check",
        ),
        Index("ix_staging_pois_geom", "geom", postgresql_using="gist"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True, autoincrement=True)
    category_slug: Mapped[str] = mapped_column(Text, nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    geom: Mapped[WKBElement] = mapped_column(
        Geography(geometry_type="POINT", srid=4326, spatial_index=False),
        nullable=False,
    )
    source: Mapped[str] = mapped_column(Text, nullable=False)
    source_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_version: Mapped[str | None] = mapped_column(Text, nullable=True)
    confidence: Mapped[str] = mapped_column(Text, nullable=False)
    metadata_: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb"), default=dict
    )
    status: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=sa.text("'pending'"), default="pending"
    )
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )
