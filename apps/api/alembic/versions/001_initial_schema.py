# ruff: noqa: E501
"""Initial schema per §14 DDL Sketch - single pois table + PostGIS.

Revision ID: 001_initial_schema
Revises:
Create Date: 2026-09-01

Extensibility: new category = data row, not migration (§5.2).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from geoalchemy2 import Geography
from sqlalchemy.dialects.postgresql import ARRAY, JSONB

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "001_initial_schema"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Extensions - must be first for geography/GIN trigram
    op.execute("CREATE EXTENSION IF NOT EXISTS postgis")
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")

    # Categories: taxonomy, data-driven (§5, §14)
    op.create_table(
        "categories",
        sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
        sa.Column("slug", sa.Text, nullable=False, unique=True),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("name_en", sa.Text, nullable=True),
        sa.Column("icon", sa.Text, nullable=False),
        sa.Column("color", sa.Text, nullable=False),
        sa.Column(
            "sort_order", sa.Integer, nullable=False, server_default=sa.text("0")
        ),
        sa.Column(
            "config", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column(
            "is_enabled", sa.Boolean, nullable=False, server_default=sa.text("true")
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint("slug ~ '^[a-z0-9-]+$'", name="categories_slug_check"),
    )

    # POIs - single table for all categories (§14)
    op.create_table(
        "pois",
        sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
        sa.Column(
            "category_id", sa.Integer, sa.ForeignKey("categories.id"), nullable=False
        ),
        sa.Column("slug", sa.Text, nullable=True, unique=True),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("alt_names", ARRAY(sa.Text), nullable=True),
        sa.Column("description", sa.Text, nullable=True),
        sa.Column(
            "geom",
            Geography(geometry_type="POINT", srid=4326, spatial_index=False),
            nullable=False,
        ),
        sa.Column("accuracy_m", sa.Float, nullable=True),
        sa.Column("source", sa.Text, nullable=False),
        sa.Column("source_id", sa.Text, nullable=True),
        sa.Column("source_version", sa.Text, nullable=True),
        sa.Column("confidence", sa.Text, nullable=False),
        sa.Column(
            "status",
            sa.Text,
            nullable=False,
            server_default=sa.text("'published'"),
        ),
        sa.Column(
            "metadata", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint(
            "confidence IN ('high','medium','low')", name="pois_confidence_check"
        ),
        sa.CheckConstraint(
            "status IN ('published','hidden','pending')", name="pois_status_check"
        ),
    )
    op.create_index(
        "ix_pois_geom", "pois", ["geom"], unique=False, postgresql_using="gist"
    )
    op.create_index(
        "ix_pois_category_id_published",
        "pois",
        ["category_id"],
        unique=False,
        postgresql_where=sa.text("status='published'"),
    )
    op.create_index(
        "ix_pois_metadata", "pois", ["metadata"], unique=False, postgresql_using="gin"
    )
    op.create_index(
        "ix_pois_alt_names", "pois", ["alt_names"], unique=False, postgresql_using="gin"
    )

    # Staging - ingestion candidates before publish (§6.4)
    op.create_table(
        "staging_pois",
        sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
        sa.Column("category_slug", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column(
            "geom",
            Geography(geometry_type="POINT", srid=4326, spatial_index=False),
            nullable=False,
        ),
        sa.Column("source", sa.Text, nullable=False),
        sa.Column("source_id", sa.Text, nullable=True),
        sa.Column("confidence", sa.Text, nullable=False),
        sa.Column(
            "metadata", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column(
            "status",
            sa.Text,
            nullable=False,
            server_default=sa.text("'pending'"),
        ),
        sa.Column("reason", sa.Text, nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint(
            "status IN ('pending','approved','rejected')",
            name="staging_pois_status_check",
        ),
    )
    op.create_index(
        "ix_staging_pois_geom",
        "staging_pois",
        ["geom"],
        unique=False,
        postgresql_using="gist",
    )

    # Users (§12, §14)
    op.create_table(
        "users",
        sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
        sa.Column("email", sa.Text, nullable=False, unique=True),
        sa.Column("display_name", sa.Text, nullable=False),
        sa.Column("password_hash", sa.Text, nullable=True),
        sa.Column("provider", sa.Text, nullable=True),
        sa.Column("provider_sub", sa.Text, nullable=True),
        sa.Column(
            "role", sa.Text, nullable=False, server_default=sa.text("'user'")
        ),
        sa.Column(
            "is_active", sa.Boolean, nullable=False, server_default=sa.text("true")
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("role IN ('user','admin')", name="users_role_check"),
    )
    op.create_index(
        "ix_users_provider_provider_sub",
        "users",
        ["provider", "provider_sub"],
        unique=True,
        postgresql_where=sa.text("provider_sub IS NOT NULL"),
    )

    # Refresh tokens (§12)
    op.create_table(
        "refresh_tokens",
        sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
        sa.Column(
            "user_id",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("jti", sa.Text, nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )

    # Visits - immutable log (§11, §14)
    op.create_table(
        "visits",
        sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
        sa.Column(
            "user_id",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "poi_id",
            sa.Integer,
            sa.ForeignKey("pois.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("client_uuid", sa.Text, nullable=True, unique=True),
        sa.Column(
            "visited_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "fix_geom",
            Geography(geometry_type="POINT", srid=4326, spatial_index=False),
            nullable=True,
        ),
        sa.Column("fix_accuracy_m", sa.Float, nullable=True),
        sa.Column("fix_timestamp", sa.DateTime(timezone=True), nullable=True),
        sa.Column("distance_m", sa.Float, nullable=True),
        sa.Column(
            "is_verified", sa.Boolean, nullable=False, server_default=sa.text("true")
        ),
        sa.Column("validation_code", sa.Text, nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("user_id", "poi_id", name="uq_visits_user_poi"),
    )
    op.create_index("ix_visits_user_id", "visits", ["user_id"], unique=False)
    op.create_index("ix_visits_poi_id", "visits", ["poi_id"], unique=False)
    op.create_index(
        "ix_visits_fix_geom", "visits", ["fix_geom"], unique=False, postgresql_using="gist"
    )

    # Seed categories - soutok + pramen with full config per §5.3
    # §5.2 extensibility: new category = data row, not migration - these two bootstrap the taxonomy.
    op.execute(
        sa.text(
            """
            INSERT INTO categories (slug, name, name_en, icon, color, sort_order, config, is_enabled)
            VALUES
            ('soutok', 'Soutok', 'Confluence', 'confluence', '#1e40af', 1,
             '{
               "default_radius_m": 50,
               "max_accuracy_m": 50,
               "max_age_seconds": 300,
               "requires_proof": null,
               "clustering": true,
               "icon": "confluence",
               "color": "#1e40af",
               "metadata_schema": {
                 "type": "object",
                 "properties": {
                   "river_a": {"type": "string"},
                   "river_b": {"type": "string"},
                   "strahler_order": {"type": "integer"}
                 },
                 "required": ["river_a", "river_b"]
               }
             }'::jsonb, true),
            ('pramen', 'Pramen', 'Spring', 'droplet', '#0e7490', 2,
             '{
               "default_radius_m": 30,
               "max_accuracy_m": 50,
               "max_age_seconds": 300,
               "requires_proof": null,
               "clustering": true,
               "icon": "droplet",
               "color": "#0e7490",
               "metadata_schema": {
                 "type": "object",
                 "properties": {
                   "elevation_m": {"type": "integer"},
                   "permanence": {"type": "string", "enum": ["perennial", "seasonal", "intermittent"]},
                   "spring_type": {"type": "string"}
                 }
               }
             }'::jsonb, true)
            """
        )
    )

    # Seed 5 sample POIs (2 soutok + 3 pramen) - realistic CZ coords, status=published, confidence
    op.execute(
        sa.text(
            """
            INSERT INTO pois (category_id, slug, name, alt_names, description, geom, accuracy_m, source, source_id, source_version, confidence, status, metadata)
            VALUES
            (
              (SELECT id FROM categories WHERE slug='soutok'),
              'soutok-vltava-berounka',
              'Soutok Vltavy a Berounky',
              ARRAY['Soutok Vltavy s Berounkou'],
              'Soutok Vltavy a Berounky u Lahovic, Praha - významná pražská soutoková lokalita.',
              ST_GeogFromText('SRID=4326;POINT(14.40139 49.99528)'),
              NULL, 'dibavod', 'dibavod:soutok:vltava-berounka', NULL, 'high', 'published',
              '{"river_a": "Vltava", "river_b": "Berounka", "strahler_order": 5}'::jsonb
            ),
            (
              (SELECT id FROM categories WHERE slug='soutok'),
              'soutok-labe-vltava',
              'Soutok Labe a Vltavy',
              ARRAY['Mělnický soutok'],
              'Soutok Labe a Vltavy u Mělníka - největší český soutok.',
              ST_GeogFromText('SRID=4326;POINT(14.4745 50.3489)'),
              NULL, 'dibavod', 'dibavod:soutok:labe-vltava', NULL, 'high', 'published',
              '{"river_a": "Labe", "river_b": "Vltava", "strahler_order": 7}'::jsonb
            ),
            (
              (SELECT id FROM categories WHERE slug='pramen'),
              'pramen-labe',
              'Pramen Labe',
              ARRAY['Pramen Labe'],
              'Pramen Labe na Labské louce v Krkonoších.',
              ST_GeogFromText('SRID=4326;POINT(15.5381 50.7743)'),
              NULL, 'osm', 'osm:node:pramen-labe', NULL, 'high', 'published',
              '{"elevation_m": 1384, "permanence": "perennial", "spring_type": "mountain"}'::jsonb
            ),
            (
              (SELECT id FROM categories WHERE slug='pramen'),
              'pramen-vltava',
              'Pramen Vltavy',
              ARRAY['Pramen Teplé Vltavy'],
              'Pramen Teplé Vltavy u Černé hory na Šumavě.',
              ST_GeogFromText('SRID=4326;POINT(13.5613 48.9746)'),
              NULL, 'osm', 'osm:node:pramen-vltava', NULL, 'high', 'published',
              '{"elevation_m": 1172, "permanence": "perennial", "spring_type": "peat_bog"}'::jsonb
            ),
            (
              (SELECT id FROM categories WHERE slug='pramen'),
              'pramen-moravy',
              'Pramen Moravy',
              ARRAY['Pramen řeky Moravy'],
              'Pramen Moravy pod Králickým Sněžníkem.',
              ST_GeogFromText('SRID=4326;POINT(16.845 50.2056)'),
              NULL, 'osm', 'osm:node:pramen-moravy', NULL, 'medium', 'published',
              '{"elevation_m": 1380, "permanence": "perennial", "spring_type": "mountain"}'::jsonb
            )
            """
        )
    )


def downgrade() -> None:
    op.drop_index("ix_visits_fix_geom", table_name="visits", postgresql_using="gist")
    op.drop_index("ix_visits_poi_id", table_name="visits")
    op.drop_index("ix_visits_user_id", table_name="visits")
    op.drop_table("visits")

    op.drop_table("refresh_tokens")

    op.drop_index("ix_users_provider_provider_sub", table_name="users", postgresql_where=sa.text("provider_sub IS NOT NULL"))
    op.drop_table("users")

    op.drop_index("ix_staging_pois_geom", table_name="staging_pois", postgresql_using="gist")
    op.drop_table("staging_pois")

    op.drop_index("ix_pois_alt_names", table_name="pois", postgresql_using="gin")
    op.drop_index("ix_pois_metadata", table_name="pois", postgresql_using="gin")
    op.drop_index("ix_pois_category_id_published", table_name="pois", postgresql_where=sa.text("status='published'"))
    op.drop_index("ix_pois_geom", table_name="pois", postgresql_using="gist")
    op.drop_table("pois")

    op.drop_table("categories")

    # Extensions are not dropped to avoid breaking other DBs; leave postgis/pg_trgm
