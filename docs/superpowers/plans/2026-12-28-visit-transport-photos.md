# Visit Transport Votes and Photos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add optional transport vote and up to 5 safely re-encoded photos to visits across API, web, and mobile.

**Architecture:** A new Alembic migration adds `visits.transport` and `visit_photos`. FastAPI validates and re-encodes photo uploads with system ffprobe/ffmpeg before storing JPEG bytea rows. Web and mobile review forms submit transport and photos; visit book entries show transport and photo links.

**Tech Stack:** FastAPI, SQLAlchemy async, Alembic, ffprobe/ffmpeg, React Vite, React Native Expo, node/vitest tests.

**Spec:** `docs/superpowers/specs/2026-12-28-visit-transport-photos-design.md`

## Global Constraints

- Accept only `walk|bike|car|raft` transport values; optional nullable column.
- Max 5 photos per visit, max 5 MB decoded input per photo, max 25 MP input, output max long edge 1024 px JPEG.
- Never trust client MIME or filename; detect with ffprobe/ffmpeg, strip metadata, serve `image/jpeg` with `nosniff`.
- Keep `pnpm-lock.yaml` and `apps/api/uv.lock` frozen/age-gated; do not add packages younger than 7 days.
- Implement web and mobile parity.
- No em dashes in repository text; keep docs/comments professional.

## Review Focus

- Non-image payload claiming `image/png` must be rejected before storage.
- A 6th concurrent upload must not exceed 5 photos.
- Soft-deleted visit photo must not remain publicly readable.
- Portrait and transparent PNG inputs must downscale and flatten safely.
- Existing old-client review payloads without `transport` must still save.

---

### Task 1: Migration and models

**Files:**
- Create: `apps/api/alembic/versions/014_visit_transport_photos.py`
- Modify: `apps/api/app/modules/visits/models.py`
- Test: `apps/api/tests/test_visit_book.py` (or migration check)

**Interfaces:**
- Produces: `Visit.transport`, `VisitPhoto` model, migration head `014_visit_transport_photos`.

- [ ] Add `transport` nullable text column with check constraint and `visit_photos` table with UUID id, visit FK cascade, sort_order 0..4 check, image_data bytea, mime, width, height, byte_size, created_at, index.
- [ ] Add SQLAlchemy `VisitPhoto` model and `Visit.transport` column with table args check.
- [ ] Run alembic upgrade head against test DB and confirm table/column creation.
- [ ] Commit migration/model changes.

### Task 2: Image processing module

**Files:**
- Create: `apps/api/app/modules/visits/photo_processing.py`
- Modify: `apps/api/pyproject.toml`, `apps/api/uv.lock`
- Test: `apps/api/tests/test_visit_photos.py`

**Interfaces:**
- Produces: `process_visit_photo(raw: bytes) -> ProcessedPhoto`, `InvalidPhotoError`, `PhotoTooLargeError`, constants `MAX_PHOTO_BYTES`, `MAX_PHOTOS_PER_VISIT`, `MAX_PHOTO_PIXELS`, `PHOTO_MAX_EDGE`.

- [ ] Ensure system ffprobe/ffmpeg is available in API image and CI.
- [ ] Write failing tests for valid PNG/JPEG/WebP, invalid bytes, fake MIME, animated/GIF/SVG, oversized input, downscaled dimensions, JPEG output, metadata stripping.
- [ ] Implement ffprobe validation and ffmpeg decode, alpha flattening, max 1024 long edge, metadata-stripped JPEG output.
- [ ] Run pytest for new module tests and commit.

### Task 3: Visits API schemas, review transport, photos endpoints, visit book

**Files:**
- Modify: `apps/api/app/modules/visits/schemas.py`, `apps/api/app/modules/visits/router.py`, `apps/api/app/modules/visits/service.py`
- Test: `apps/api/tests/test_visit_book.py`, `apps/api/tests/test_visit_photos.py`

**Interfaces:**
- `PUT /api/v1/visits/{id}/review` accepts optional `transport`; response includes `transport`.
- `POST /api/v1/visits/{id}/photos` accepts `{"image_base64": str}` -> photo metadata.
- `DELETE /api/v1/visits/{id}/photos/{photo_id}` owner cleanup.
- `GET /api/v1/visit-photos/{photo_id}` serves JPEG.
- Visit book entries include `transport` and `photos`.

- [ ] Add failing API tests for transport values/rejection, photo owner upload/delete, max 5, invalid/oversized errors, serving headers, soft delete 404, visit book photos/transport.
- [ ] Implement schema fields and router endpoints with visit row lock, slot allocation, auth/owner checks, response headers.
- [ ] Update visit book service query for transport and batch-loaded photos.
- [ ] Run targeted pytest, ruff, mypy; commit.

### Task 4: Shared i18n and web UI/API

**Files:**
- Modify: `packages/shared/src/i18n/cs.ts`, `packages/shared/src/i18n/en.ts`
- Modify: `apps/web/src/lib/api.ts`, `apps/web/src/components/BottomSheet.tsx`, `apps/web/src/styles/map.css`
- Create: `apps/web/src/lib/visitPhotos.ts`
- Test: `apps/web/src/components/VisitBook.test.ts`

**Interfaces:**
- Web API helpers `uploadVisitPhoto`, `visitPhotoUrl`, updated `saveVisitReview`, `PoiVisitEntry.photos/transport`.
- Helper `fileToVisitPhoto(file)` returns `{image_base64, preview_url}`.

- [ ] Add localized transport/photo strings.
- [ ] Add failing web source/helper tests.
- [ ] Implement API types/helpers, canvas downscale helper, transport chips, photo picker/previews/removal, thumbnail rendering in visit book.
- [ ] Run tsc, eslint, vitest; commit.

### Task 5: Mobile UI/API parity

**Files:**
- Modify: `apps/mobile/src/lib/api.ts`, `apps/mobile/src/screens/MapScreen.tsx`, `apps/mobile/src/App.tsx` (only if provider wiring needed)
- Test: `apps/mobile/test/visit-photos.test.js`

**Interfaces:**
- Mobile API helpers `uploadVisitPhoto`, `visitPhotoUrl`, updated `saveVisitReview`, `PoiVisitEntry.photos/transport`.
- Review form uses expo-image-picker/manipulator to pick and downscale up to 5 images.

- [ ] Add failing mobile source tests for transport chips, photo picker/limit, API upload helpers, book rendering.
- [ ] Implement mobile API types/helpers and review/book UI parity.
- [ ] Run mobile tsc, eslint, node tests; commit.

### Task 6: Docs and full verification

**Files:**
- Modify: `docs/design.md`
- Verify: all API/web/mobile tests and migration checks.

- [ ] Update `docs/design.md` §13.1, §14, §21 decision log.
- [ ] Run full API targeted/all tests, ruff, mypy, alembic check, web/mobile checks.
- [ ] Review diff, commit, push branch, open PR, wait green checks, merge, monitor deploy, verify live API endpoints and migration.
