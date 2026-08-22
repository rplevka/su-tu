# ADR 0002: Ingestion Run Tracking, Spatial Coverage & Query Snapshot Versioning

- **Date**: 2026-08-23
- **Status**: Accepted

## Context
Landmark data is ingested from external data sources (e.g. OpenStreetMap Overpass API, government geographical datasets) via background jobs or cron tasks. Ingestion jobs are executed across varied geographical bounding boxes, regions, and zoom levels. As ingestion queries and filter logic (e.g., minimum stream order, bounding boxes) are fine-tuned over time (v1, v2, v3), we need to track data lineage and spatial coverage without corrupting existing user check-in history.

## Decision

### 1. Ingestion Run & Lineage Tracking
- **`ingestion_runs` Table**: Log every ingestion job run with metadata (`source_name`, `query_version`, `query_params` JSON, execution timestamps, and stats: `total_fetched`, `imported_count`, `updated_count`, `deprecated_count`).
- **`points` Lineage Columns**:
  - `created_run_id`: References `ingestion_runs.id` where the point was first created.
  - `last_seen_run_id`: References `ingestion_runs.id` where the point was last verified/seen.
  - `query_version`: Tracks the query version (e.g., `"v1.0"`, `"v2.0"`) that active data aligns with.

### 2. Spatial Coverage Tracking (`ingestion_coverages` Table)
To track which geographical areas and zoom levels have been scanned by specific query versions:
- **`ingestion_coverages` Table**: Logs bounding box coordinates (`min_lat`, `min_lon`, `max_lat`, `max_lon`), optional `zoom_level` and `tile_key` (e.g., `"12/2145/1420"`), linked to `ingestion_run_id` and `query_version`.

### 3. Scope-Restricted Soft Deprecation
- Points fetched in new runs update `last_seen_run_id` and attributes.
- Soft deprecation (`is_active = False`) is **strictly scoped to the target bounding box / tile** being scanned during that run. Points outside the scanned bounding box are unaffected, preventing multi-region data corruption and preserving user check-in history (`visits`).

## Rationale
- **Multi-Region & Zoom Scoping**: Prevents job runs in one region or zoom level from accidentally deprecating landmarks in another.
- **Coverage Gap Analysis**: Enables querying missing or outdated map regions/tiles that need re-scanning with newer query versions.
- **User Data Integrity**: Prevents hard-deleting landmarks that users have already visited and logged.
