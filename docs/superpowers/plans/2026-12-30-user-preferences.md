# User Preferences API and Clients Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist account-level preferences (`show_tips_on_startup`) in Postgres and expose them to web and mobile API clients.

**Architecture:** Add JSONB `preferences` to `users`, extend UserMeResponse, add authenticated `PATCH /me/preferences`; update web/mobile typed clients and tests.

**Tech Stack:** FastAPI, SQLAlchemy 2 async, Alembic, Pydantic v2, pytest, TypeScript clients.

**Spec:** `docs/superpowers/specs/2026-12-30-map-onboarding-ux-design.md`

## Global Constraints

- Frozen lockfiles, 7-day age gate; no dependency changes needed.
- Existing `/me` behavior stays compatible; new field defaults to `{}`.
- Document decision in `docs/design.md`.

## Review Focus

- Missing/legacy `preferences` value should behave like default true on clients, server returns `{}` for existing users.
- PATCH must require auth, validate boolean, merge rather than wipe future keys, and persist across GET.
- Null/malformed stored preferences must not break `/me`.

### Task 1: API preferences storage and endpoint

**Files:**
- Modify: `apps/api/app/modules/auth/models.py`
- Create: `apps/api/alembic/versions/015_user_preferences.py`
- Modify: `apps/api/app/modules/users/schemas.py`, `apps/api/app/modules/users/router.py`
- Test: `apps/api/tests/test_user_preferences.py`

- [ ] Write failing API tests for default `preferences` on GET /me, PATCH /me/preferences persistence, auth rejection, and validation rejection.
- [ ] Run `uv run pytest tests/test_user_preferences.py -q` and verify fail.
- [ ] Add migration + model column + schema + `PATCH /me/preferences`; include preferences in `/me/export`.
- [ ] Run targeted tests then full API checks (`ruff`, `mypy app`, pytest).
- [ ] Commit.

### Task 2: Web and mobile API clients

**Files:**
- Modify: `apps/web/src/lib/api.ts`, `apps/mobile/src/lib/api.ts`
- Test: add/extend client source tests for `MeResponse.preferences` and `patchPreferences`.

- [ ] Add failing source/unit assertions for preference types/functions.
- [ ] Implement `UserPreferences` type, `preferences` on `MeResponse`, `patchPreferences(preferences)` calling `PATCH /me/preferences`.
- [ ] Run web/mobile tests, typecheck, lint, and `pnpm check:unused`.
- [ ] Commit and open PR.
