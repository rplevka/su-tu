# Visit transport votes and photos

Date: 2026-12-28
Status: approved

## Intent

Enrich each visit log entry with a simple means-of-transport vote and optional visit photos shown in the POI visit book on web and mobile.

## Goals

- Add an optional single-choice transport vote to a visit review: `walk`, `bike`, `car`, `raft`.
- Display transport labels with emoji in review forms and visit book entries.
- Allow the visit owner to attach up to 5 photos to a visit.
- Validate and re-encode uploaded media on the API before storing or serving it.
- Downscale photos to fit within a 1024 px long edge, preserving aspect ratio (for example 4:3 landscape becomes 1024x768).
- Keep web and mobile behavior in parity.

## Non-goals

- No photo moderation queue, captions, albums, or public galleries.
- No photo proof requirement for collecting a POI.
- No external object storage or CDN.
- No animated image support.

## Constraints

- Server must never trust client-provided MIME type, filename, or image extension.
- Store only server-revalidated, re-encoded JPEG bytes with metadata stripped.
- Maximum 5 photos per visit and maximum 5 MB encoded input per photo.
- Visit photos are readable through unguessable UUID URLs; visit book listing remains authentication-gated.
- Supply-chain 7-day age gate and frozen lockfiles remain enforced.

## Approaches

1. **PostgreSQL bytea photos with UUID public ids (chosen).** Matches existing avatar storage, needs no new infrastructure, keeps transactions and cascade deletes simple. At hobby scale, 5 downscaled photos per visit fits comfortably in Postgres.
2. **Filesystem or object storage.** Adds a persistent volume or external bucket, backup and orphan cleanup concerns for little benefit at current scale.
3. **Client-only resize and validation.** Cheaper server work but cannot enforce malware/image validation. Rejected because server-side validation is required.

## Design

### Transport vote

- Add nullable `visits.transport` text column with constraint `walk|bike|car|raft`.
- `PUT /api/v1/visits/{id}/review` accepts optional `transport` and returns it.
- Review form shows optional single-select chips with emoji and localized labels: walk (boot), bike, car, raft.
- Visit book entries include `transport`; web and mobile render the matching emoji and localized label.

### Photos

- Add `visit_photos` table:
  - `id UUID PRIMARY KEY`
  - `visit_id INT NOT NULL REFERENCES visits(id) ON DELETE CASCADE`
  - `sort_order SMALLINT NOT NULL` in `0..4`
  - `image_data BYTEA NOT NULL`
  - `mime TEXT NOT NULL` (`image/jpeg`)
  - `width INT NOT NULL`, `height INT NOT NULL`, `byte_size INT NOT NULL`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - Index on `(visit_id, sort_order)`.
- `POST /api/v1/visits/{visit_id}/photos` accepts JSON `{image_base64}` for the visit owner. Enforce max 5 by locking the visit row before count and insert. Return photo metadata.
- `DELETE /api/v1/visits/{visit_id}/photos/{photo_id}` owner-only cleanup endpoint.
- `GET /api/v1/visit-photos/{photo_id}` serves the stored JPEG with `X-Content-Type-Options: nosniff` and cache headers. Soft-deleted visits return 404.
- `GET /api/v1/pois/{id}/visits` entries include `photos: [{id, width, height}]` for signed-in viewers.
- Web and mobile review forms let the owner pick up to 5 photos, preview and remove pending selections, and upload them when saving the review. Client-side downscale keeps uploads small; server remains authoritative.

### Image security pipeline

- Use system ffprobe/ffmpeg, installed in the API image and CI, instead of Pillow (Pillow 13.0.0 is blocked by OSV GHSA-rr9w-vmjp-9cg9 with no fixed release).
- Decode base64 strictly; reject invalid base64 and payloads over 5 MB with specific problem errors.
- Validate JPEG/PNG/WebP magic bytes and probe with ffprobe; reject unknown formats, SVG, GIF, animated files, and inputs over 25 megapixels.
- Decode with ffmpeg, apply orientation, flatten alpha onto white, downscale to max long edge 1024, and re-encode as JPEG with all metadata stripped (`-map_metadata -1`).
- Store only the fresh JPEG output. Serve fixed `image/jpeg` and `nosniff` headers.

### API errors

- Invalid base64 or non-image: `422 INVALID_PHOTO`.
- Image too large in bytes: `413 PHOTO_TOO_LARGE`.
- Sixth photo: `409 PHOTO_LIMIT_REACHED`.
- Foreign visit/photo: `403 FORBIDDEN`.
- Missing or soft-deleted visit/photo: `404 NOT_FOUND`.

### Client behavior

- Review save sends rating, comment, and optional transport, then uploads chosen photos sequentially.
- Photo picker enforces max 5 and client-resizes to max 1024 px long edge before base64 upload.
- Visit book renders transport badge and thumbnail links/views. Mobile shows image thumbnails inside entries; web uses linked thumbnails.
- Both clients handle loading and upload errors with localized messages.

### Data and privacy

- Soft-deleted visits keep audit rows but photo endpoint returns 404.
- Deleting a user cascades visits and visit photos.
- EXIF/GPS metadata is removed during server re-encode.
- Photo URLs use random UUIDs and are not enumerable.

## Testing

- Migration upgrade/downgrade coverage via Alembic.
- API tests for transport validation/display, photo upload ownership, max 5, invalid/non-image payloads, oversized bytes, downscale dimensions, metadata-stripped JPEG output, serving headers, soft-delete hiding, and cascading cleanup.
- Web tests for review controls, API helpers, transport/photos rendering, and localized copy.
- Mobile tests for review controls, picker limit, upload API helpers, and localized copy.
- Run ruff, mypy, pytest, web lint/typecheck/tests, mobile lint/typecheck/tests.

## Decision log updates

- Record transport vote and visit-photo storage/security decisions in `docs/design.md` §21.
- Update endpoint list in §13.1 and DDL sketch in §14.
