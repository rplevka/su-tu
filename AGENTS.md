# AGENTS.md - su-tu

This file guides AI agents (opencode, etc.) working in this repo.

## Source of Truth

- **Design:** `docs/design.md` - read it before any code. It defines goals, domain, extensibility, and constraints. If your change conflicts with it, update the decision log (§21) rather than drifting silently.
- **Scope:** Czechia-only v1, hobby scale (~10 users), extensible POI taxonomy. Don't add global scale, payments, or heavy social without a design update.

## Working Style

- **Isolated sessions:** Implement one small slice per session (see `docs/design.md §19 Roadmap`). Reference the section you implement (e.g. `§14 DDL`, `§11 validation`).
- **No big bangs:** Don't scaffold the whole monorepo at once. Prefer one `apps/*` or `packages/*` change per session.
- **Ask before drifting:** If the design is ambiguous or wrong, propose an edit to `docs/design.md` (add a Decision Log row) before coding.

## Stack & Conventions

- **Monorepo:** `pnpm` workspaces (`apps/api`, `apps/web`, `apps/mobile`, `packages/shared`). `minimumReleaseAge: 10080` (7 days) per `§8.6`.
- **Backend:** Postgres 16 + PostGIS + FastAPI, SQLAlchemy 2.0 + asyncpg, alembic. One lean monolith, modules under `apps/api/app/modules/{auth,pois,visits,users,ingestion}`. Geography `Point(4326)` + `ST_DWithin`.
- **Frontend:** React Vite + RN Expo. Shared contracts in `packages/shared` (Zod). MapLibre GL.
- **Web + mobile parity:** Any frontend or UX change must be implemented for both web (`apps/web`) and mobile (`apps/mobile`) unless the user explicitly limits it to one client.
- **Auth (v1):** email + password only (Argon2), JWT access 15m + refresh 30d. OAuth is deferred - keep schema fields but don't implement.
- **Infra:** Docker Compose. Dev: `docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build` (see `§18.1`). Target: Oracle Always Free VM.

## Supply Chain (Non-negotiable)

Per `§8.6`: enforce 7-day age gate. CI must fail if `pnpm install --frozen-lockfile` or `uv sync --frozen` would mutate lockfiles, or if any installed version was released <7 days ago. Commit `pnpm-lock.yaml` and `uv.lock`.

## Commands

```bash
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build # dev stack
pnpm install --frozen-lockfile
uv sync --frozen
pnpm test    # if present
pytest       # api
```

## Testing

Per `§17`: `pytest` + `httpx` (api), `vitest`/`playwright` (web), `jest`/`maestro` (mobile). Field GPS cases need manual checklist.

## Observability

Telegram bot for alerts (no Sentry). Don't add Sentry without updating `§16`.

## What Not to Do

- Never use em dashes - use a hyphen instead.
- Don't implement OAuth, offline packs, or Sentry unless the design says so.
- Don't create per-type POI tables - use `pois.category_id` + `metadata` JSONB.
- Don't bake POIs into vector tiles - they are dynamic GeoJSON via `GET /pois?bbox=`.

## Git Workflow

Always fetch and sync with `origin/main` before starting work. Never push commits directly to `main`.

1. Create a feature or fix branch from the latest `origin/main`.
2. Commit changes on that branch and push the branch.
3. Open a pull request to `main` with `gh pr create` or the GitHub API. Before opening it, check all currently open PRs and report any that look stale or forgotten.
4. Wait for all required PR checks to be green. Fix failures and do not merge while checks are red or pending.
5. Merge the pull request into `main` only after checks are green. Delete the branch after merge.

Do not bypass branch protection, force-push `main`, or leave finished work only on a branch or local worktree.

Always commit your changes packaged into logical chunks with a meaningful commit message - don't leave work uncommitted or create vague "wip" commits. Each commit should be reviewable and reference the relevant `docs/design.md` section (e.g. `§14 DDL`, `§11 validation`). Use conventional-style messages (`feat:`, `fix:`, `chore:`, `docs:`) and keep lockfiles (`pnpm-lock.yaml`, `apps/api/uv.lock`) in the same commit as the dependency change.

## Feedback

If you hit a design gap, note it in `docs/design.md §22 Open Questions` and ping the human.
