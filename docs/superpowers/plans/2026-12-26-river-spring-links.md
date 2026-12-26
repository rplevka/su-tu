# River Spring Links Implementation Plan

> **For agentic workers:** Use checkboxes to track progress.

**Goal:** Add DB-backed river spring links to confluence dialogs on web and mobile.

**Architecture:** Backend service normalizes river and spring names and returns matched spring GeoJSON features. Web and mobile dialogs fetch matches and let the user select the spring, focus the map, and open its detail.

**Spec:** `docs/superpowers/specs/2026-12-26-river-spring-links-design.md`

- [ ] Add backend helper, endpoint, and tests.
- [ ] Add web API client, links component, map focus, and tests.
- [ ] Add mobile API client, links, map focus, and tests.
- [ ] Run ruff, mypy, pytest, web/mobile typecheck, lint, tests.
- [ ] Commit, open PR, merge after green checks.
