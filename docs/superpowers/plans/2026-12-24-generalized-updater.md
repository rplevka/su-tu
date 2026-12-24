# Generalized Updater Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make one Portainer updater service redeploy multiple stacks and wire `su-tu` image publishing to it.

**Architecture:** Extend `rplevka/portainer-webhook` with per-request stack names, keeping the old route compatible. Build `su-tu` API and web images in GitHub Actions, switch stack 81 to those images, and trigger updater stack 56 with `/webhook/restart/su-tu-dev`.

**Tech Stack:** Python Flask, Portainer REST API, Docker Buildx/GHCR, GitHub Actions, Portainer Compose stack.

**Spec:** `docs/superpowers/specs/2026-12-24-generalized-updater-design.md`

## Global Constraints

- Preserve `POST /webhook/restart` behavior for `gde-su`.
- Never print or commit API tokens or stack secrets.
- Keep su-tu DB volume `su_tu_pgdata`, env vars, ports, and Traefik routes.
- `su-tu` main is protected; merge only after all required checks pass.

## Review Focus

- Missing/invalid bearer token returns 401.
- Unknown stack name returns error without mutating another stack.
- Environment variables must survive stack redeploy.
- Webhook triggers only after both images push.

---

### Task 1: Generalize `portainer-webhook`

**Files:**
- Modify: `/workspace/portainer-webhook/app.py`
- Modify: `/workspace/portainer-webhook/tests/test_unit.py`, `tests/test_integration.py`
- Modify: `/workspace/portainer-webhook/README.md`, `requirements.txt`, `.github/workflows/*.yml`

- [ ] Add multi-stack route and `RepullImageAndRedeploy` payload.
- [ ] Add/update unit and integration tests for path stack name, default stack, auth, and missing stack.
- [ ] Run pytest with coverage.
- [ ] Commit, push branch, open PR, wait green CI, merge, wait GHCR image build.

### Task 2: Publish su-tu images and update repo compose

**Files:**
- Modify: `/workspace/su-tu/.github/workflows/deploy.yml`
- Modify: `/workspace/su-tu/infra/portainer/dev-stack.yml`
- Modify: `/workspace/su-tu/docs/design.md`
- Add: `/workspace/su-tu/docs/superpowers/specs/2026-12-24-generalized-updater-design.md`
- Add: `/workspace/su-tu/docs/superpowers/plans/2026-12-24-generalized-updater.md`

- [ ] Build and push `su-tu-api` and `su-tu-web` on main push and manual dispatch.
- [ ] Add conditional updater webhook job after both images push.
- [ ] Switch Portainer stack YAML to GHCR images and production commands.
- [ ] Commit, push branch, open PR, wait green CI, merge.

### Task 3: Apply live stack changes and verify

- [ ] Pull new updater image into stack 56 and verify `/health`.
- [ ] Update stack 81 to image-based compose with `RepullImageAndRedeploy`.
- [ ] Verify live API, web, categories, and new JS asset.
- [ ] Set `su-tu` `WEBHOOK_URL` variable and `WEBHOOK_TOKEN` secret.
- [ ] Dispatch deploy workflow and verify updater redeploys stack 81.
