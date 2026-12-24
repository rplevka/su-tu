# Security Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Update dependencies, make security checks enforced and scheduled, and require PR-based changes with green checks and protected main.

**Architecture:** Update lockfiles and manifests under the existing 7-day release-age gate, keep blocked or incompatible native major upgrades only if documented, make Trivy and OSV scans blocking, add scheduled security runs, update the repository agent workflow rule, then land everything through a PR with required checks and enable main branch protection.

**Tech Stack:** pnpm 11, uv, GitHub Actions, Trivy, OSV-Scanner, GitHub REST API.

**Spec:** Existing `docs/design.md` §8.6 and §15; `AGENTS.md`.

## Global Constraints

- 7-day release-age gate for npm and PyPI (`scripts/check-age.mjs`, `scripts/check-python-age.py`).
- Frozen lockfiles (`pnpm-lock.yaml`, `apps/api/uv.lock`).
- No direct pushes to `main`; every change goes through a PR after green checks.
- No em dashes in repo content.

## Review Focus

- Dependency major upgrades must preserve tests, production web build, and mobile typecheck.
- Required status checks must match real GitHub check-run names.
- Scheduled security scans must fail loudly and still be runnable on PR and manual dispatch.

---

### Task 1: Update dependencies

**Files:**
- Modify: `package.json`, `apps/web/package.json`, `apps/mobile/package.json`, `packages/shared/package.json`, `pnpm-lock.yaml`
- Modify: `apps/api/pyproject.toml`, `apps/api/uv.lock`

- [ ] Run pnpm update/upgrades under the 7-day age gate and uv lock upgrade under PyPI age gate.
- [ ] Keep tests, lint, typecheck, and web build green.
- [ ] Document any intentionally held major upgrades with reason.

### Task 2: Enforce and schedule security checks

**Files:**
- Modify: `.github/workflows/ci.yml`
- Modify: `.github/workflows/osv-scanner.yml`

- [ ] Make OSV scanner blocking (`fail-on-vuln: true`).
- [ ] Keep Trivy CRITICAL/HIGH blocking and fail on unfixed findings too.
- [ ] Add `schedule` and `workflow_dispatch` triggers for security checks.
- [ ] Verify workflow YAML and local package age gates.

### Task 3: PR-only workflow rule

**Files:**
- Modify: `AGENTS.md`
- Modify: `docs/design.md`

- [ ] Replace direct merge/push-to-main instructions with branch + PR + wait for green checks + merge.
- [ ] Record decision in §21.

### Task 4: PR, green checks, protected main

- [ ] Push branch and open PR with GitHub API.
- [ ] Wait for all CI jobs green; fix failures.
- [ ] Configure branch protection on `main` requiring PR and the green check contexts.
- [ ] Merge PR only after green checks.

### Task 5: OpenCode Go agent feasibility

- [ ] Check whether OpenCode GitHub agent/action integration can run on findings and report the concrete setup or limitation.
