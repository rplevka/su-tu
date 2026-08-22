"""SQLAlchemy database models."""

from __future__ import annotations

from sqlalchemy import (
    BigInteger,
    Column,
    Float,
    Integer,
    String,
    Text,
    create_engine,
)
from sqlalchemy.orm import DeclarativeBase, Session


class Base(DeclarativeBase):
    pass


class Confluence(Base):
    """A point where two or more watercourses (rivers/streams) meet.

    Attributes
    ----------
    id:
        Primary key (OSM node ID).
    name:
        Optional name of the confluence point from OSM tags.
    lat:
        Latitude in decimal degrees (WGS-84).
    lon:
        Longitude in decimal degrees (WGS-84).
    osm_way_ids:
        Comma-separated OSM way IDs of the watercourses that converge here.
        Stored as text for broad DB compatibility; callers should split on ','.
    river_names:
        Comma-separated names of the rivers/streams (may be empty).
    stream_widths_m:
        Comma-separated approximate widths in metres for each watercourse
        (same order as *osm_way_ids*).  Used for size-based filtering.
    score:
        Numeric score for ranking/prioritisation.  Scoring algorithm is TBD;
        defaults to 0.
    """

    __tablename__ = "confluences"

    id = Column(BigInteger, primary_key=True, comment="OSM node ID")
    name = Column(String(255), nullable=True, comment="Confluence name from OSM")
    lat = Column(Float, nullable=False, comment="Latitude (WGS-84)")
    lon = Column(Float, nullable=False, comment="Longitude (WGS-84)")
    # Watercourse relations
    osm_way_ids = Column(
        Text,
        nullable=False,
        default="",
        comment="Comma-separated OSM way IDs of joining watercourses",
    )
    river_names = Column(
        Text,
        nullable=False,
        default="",
        comment="Comma-separated names of joining watercourses",
    )
    # Size info kept for filtering (widths in metres, same order as way IDs)
    stream_widths_m = Column(
        Text,
        nullable=False,
        default="",
        comment="Comma-separated approximate widths (m) of joining watercourses",
    )
    # Score – algorithm TBD; kept as float for flexibility
    score = Column(
        Float,
        nullable=False,
        default=0.0,
        comment="Ranking score (algorithm TBD)",
    )

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<Confluence id={self.id} name={self.name!r} "
            f"lat={self.lat} lon={self.lon}>"
        )


def get_engine(database_url: str):
    """Return a SQLAlchemy engine for *database_url*."""
    return create_engine(database_url, future=True)


def init_db(engine) -> None:
    """Create all tables if they do not exist."""
    Base.metadata.create_all(engine)
