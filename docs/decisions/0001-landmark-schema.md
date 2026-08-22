# ADR 0001: Unified Landmark Schema & Flexible Attributes

- **Date**: 2026-08-23
- **Status**: Accepted

## Context
Landmark types (confluences, mountain peaks, waterfalls, etc.) require different domain attributes.

## Decision
Use a **single common table (`points`)** with a `category_id` foreign key and a flexible `tags` (`JSONB`) column for category-specific properties. Enforce type schemas using Pydantic at the API layer.

## Rationale
1. **Spatial Queries**: Single table enables fast spatial queries (`ST_DWithin`, bounding boxes) and single-index map rendering without `UNION ALL` across multiple tables.
2. **Clean Foreign Keys**: Simple FK relations for user visits (`visits.point_id`), photos, ratings, and bookmarks.
3. **Zero Migration Friction**: Adding new landmark types requires no database DDL schema migrations.
