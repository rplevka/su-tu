# ADR 0002: Ingestion Run Tracking & Query Snapshot Versioning

- **Date**: 2026-08-23
- **Status**: Accepted

## Context
Landmark data is ingested from external data sources (e.g. OpenStreetMap Overpass API, government geographical datasets) via background jobs or cron tasks. As ingestion queries and filter logic (e.g., minimum stream order, bounding boxes) are fine-tuned over time (v1, v2, v3), we need to track data lineage without corrupting existing user check-in history.

## Decision
Implement **Ingestion Run Tracking with Soft-Deprecation (Diff Sync)**:

1. **`ingestion_runs` Table**: Log every ingestion job run with metadata (`source_name`, `query_version`, `query_params` JSON, execution timestamps, and stats: `total_fetched`, `imported_count`, `updated_count`, `deprecated_count`).
2. **`points` Lineage Columns**:
   - `created_run_id`: References `ingestion_runs.id` where the point was first created.
   - `last_seen_run_id`: References `ingestion_runs.id` where the point was last verified/seen.
   - `query_version`: Tracks the query version (e.g., `"v1.0"`, `"v2.0"`) that active data aligns with.
3. **Soft-Deprecation (Diff Sync)**:
   - Points fetched in new runs update `last_seen_run_id` and attributes.
   - Points previously fetched within the target area but missing in the refined query run are marked `is_active = False` rather than deleted, preserving user check-in history (`visits`).

## Rationale
- **User Data Integrity**: Prevents hard-deleting landmarks that users have already visited and logged.
- **Auditability & Rollback**: Enables tracking data quality per query version and rolling back faulty ingestion runs by `created_run_id`.
- **Performance**: Avoids storing duplicate snapshot copies of the entire dataset for every run.
