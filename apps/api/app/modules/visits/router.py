"""Visit router placeholder — implement in §11/§19 Phase 1 session."""

from fastapi import APIRouter

router = APIRouter()

# TODO: POST /visits with ValidationStrategy per §8.3 + §11.1
# Idempotent on (user_id, poi_id) + client_uuid (§13.2). Return RFC 7807 on failure.
