"""POI router placeholder — implement in §13/§19 Phase 1 session."""

from fastapi import APIRouter

router = APIRouter()

# TODO: GET /categories, /pois?bbox=, /pois/{id}, /pois/near per §13.1
# Use geography(Point,4326) + GIST + ST_DWithin (§14). Redis cache 5m (§10).
