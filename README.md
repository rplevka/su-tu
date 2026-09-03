# su-tu

*su tu* - Moravian Czech dialect for *jsem tu* / *I am here*.

Czech sibling to [hory.app](https://hory.app) for collecting river confluences (*soutoky*) and springs (*prameny*) - geocaching for valleys. Extensible to churches, caves, lookouts, etc. Go to the point (30–50 m), log with GPS, collect it.

Hobby project for ~10 users. Two friends, vibe coding.

## Stack

- **Backend:** Postgres 16 + PostGIS, Python/FastAPI (lean monolith)
- **Frontend:** React (Vite) web + React Native (Expo) mobile, `pnpm` monorepo
- **Maps:** OpenStreetMap vector tiles (PMTiles), MapLibre GL
- **Infra:** Docker Compose, Oracle Always Free VM target (portable)

See [`docs/design.md`](docs/design.md) - single source of truth for architecture, domain, and constraints.

## Quick Start (Docker-first)

```bash
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
# api: http://localhost:8000/docs
# web: http://localhost:5173
```

Escape hatch (local HMR against docker infra):

```bash
pnpm install --frozen-lockfile   # respects 7-day minimumReleaseAge
uv sync --frozen
pnpm dev          # web
uv run fastapi dev # api
```

Supply-chain: `minimumReleaseAge: 10080` (7 days) for npm + Python deps per design §8.6. No package younger than 7d installs, even transitively.

## Project Structure

```
apps/api      # FastAPI, alembic, ETL CLI
apps/web      # Vite React
apps/mobile   # Expo RN
packages/shared # Zod schemas, api client, geo utils
infra/        # docker-compose, tiles, caddy
docs/design.md
```

## Docs

- Design: [`docs/design.md`](docs/design.md)
- Agent guide: [`AGENTS.md`](AGENTS.md)

## Roadmap

Small isolated sessions per `docs/design.md §19` - schema → auth → POI APIs → map → mobile → admin. Each session references its section and updates the decision log if it diverges.

## Status

Draft v0.1 - design complete, no implementation yet.
