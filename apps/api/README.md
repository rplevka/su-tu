# su-tu API

FastAPI + Postgres/PostGIS + SQLAlchemy 2.0 + asyncpg lean monolith (§7, §8).

## Structure (§7.3)

```
app/
  core/       # config, db, redis, errors (RFC 7807)
  modules/
    auth/     # register/login/jwt/refresh - local only v1 (§12)
    pois/     # categories, pois, staging, bbox query (§5, §14)
    visits/   # validation strategies, idempotency (§11)
    users/    # profile, stats, GDPR export/delete
    ingestion/# ETL, staging diff, admin publish (§6)
    health/   # liveness probe
  main.py     # FastAPI app factory
etl/          # ingestion CLI entrypoint (same repo, separate process)
alembic/      # migrations - DDL per §14
tests/        # pytest + httpx + testcontainers
```

Each module has its own router, service, schemas, and tests. Communicate via Python imports, not HTTP.

## Dev

```bash
# Docker (recommended, §18.1)
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
# -> http://localhost:8000/docs

# Escape hatch (local)
uv sync --frozen
uv run uvicorn app.main:app --reload
uv run alembic upgrade head
pytest
```

## Supply chain (§8.6)

`uv.lock` is committed. CI fails if `uv sync --frozen` would mutate it or if any version is <7 days old.
