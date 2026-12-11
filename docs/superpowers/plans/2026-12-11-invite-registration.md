# Invite-only registration implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add invite-only registration, admin invitation management, and free dependency vulnerability scanning.

**Architecture:** New `invitations` table and auth endpoints, controlled by `REGISTRATION_MODE`. Raw tokens are shown once and stored as hashes. Web gets `/register#invite=...`; mobile gets an invite code field. CI gets Trivy and OSV-Scanner jobs.

**Tech Stack:** FastAPI, SQLAlchemy async, Alembic, Pydantic v2, React/Vite, React Native/Expo, Vitest, node:test, pytest, GitHub Actions, Trivy, OSV-Scanner.

**Spec:** `docs/superpowers/specs/2026-12-11-invite-registration-design.md`

## Global Constraints

- Never use em dashes in code, comments, docs, commits, or UI copy.
- `REGISTRATION_MODE` is `open` or `invite`, default `open`.
- Live stack gets `REGISTRATION_MODE=invite` only after an admin and first invitation are verified.
- `PUBLIC_WEB_URL` defaults to `http://localhost:15173`; live is `https://su-tu.lan.plevka.cz`.
- Invitations are single-use, expire after 7 days by default, optional email lock, role `user|admin`.
- Raw tokens are never stored or logged. Store SHA-256 hex.
- Invite links use the fragment `#invite=<token>`.
- Validation is `POST /auth/invitations/validate` with the token in the body.
- Admin endpoints require `require_admin`.
- Registration consumption is atomic with user creation.
- Existing users, logins, visits, points, and reports are untouched.
- Migration is `007_invitations`, down revision `006_merge_avatar_gamification`.
- Reports plan migration becomes `008_poi_reports`.
- CI scanners are free: Trivy and OSV-Scanner. No Snyk token.
- Trivy reports CRITICAL and HIGH without blocking in this slice (advisory, as shipped in Task 6). OSV reports without blocking until triage.

## Review Focus

- Invite mode without a token must fail, and open mode without a token must still work.
- A used, expired, or revoked token must not create a user.
- A duplicate email must not consume the invitation.
- Raw tokens must never appear in list responses or logs.
- Email-bound invites must reject a different registration email.
- Admin-only create and revoke must reject normal users.

---

### Task 1: Invitation table, model, and settings

**Files:**
- Create: `apps/api/app/modules/invitations/__init__.py`
- Create: `apps/api/app/modules/invitations/models.py`
- Create: `apps/api/alembic/versions/007_invitations.py`
- Modify: `apps/api/alembic/env.py`
- Modify: `apps/api/app/core/config.py`
- Modify: `.env.example`
- Create: `apps/api/tests/test_invitations.py`

**Interfaces:**
- Produces `Invitation` ORM model.
- Produces settings `registration_mode` and `public_web_url`.

- [ ] **Step 1: Write the failing schema and settings tests**

```python
async def test_invitations_table_exists(db_session):
    value = (await db_session.execute(text("select to_regclass('public.invitations')"))).scalar()
    assert value == "invitations"

def test_registration_settings_defaults():
    from app.core.config import Settings
    settings = Settings()
    assert settings.registration_mode == "open"
    assert settings.public_web_url == "http://localhost:15173"
```

- [ ] **Step 2: Run and verify failure**

Run: `cd apps/api && .venv/bin/pytest tests/test_invitations.py -q`  
Expected: FAIL because the table and settings do not exist.

- [ ] **Step 3: Add the model, migration, settings, and env example**

Model fields: `id`, `token_hash`, `role`, `email`, `note`,
`created_by_user_id`, `used_by_user_id`, `created_at`, `expires_at`,
`used_at`, `revoked_at`. Add the unique token hash index, created_at index,
and email partial index.

Config:

```python
registration_mode: Literal["open", "invite"] = "open"
public_web_url: str = "http://localhost:15173"
```

Migration `007_invitations`, down revision
`006_merge_avatar_gamification`. Add the model import to `alembic/env.py`.

`.env.example` gets `REGISTRATION_MODE=open` and
`PUBLIC_WEB_URL=http://localhost:15173`.

- [ ] **Step 4: Migrate and test**

```bash
cd apps/api
DATABASE_URL="$TEST_DATABASE_URL" .venv/bin/alembic upgrade head
.venv/bin/pytest tests/test_invitations.py -q
```

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/invitations apps/api/alembic/versions/007_invitations.py apps/api/alembic/env.py apps/api/app/core/config.py .env.example apps/api/tests/test_invitations.py
git commit -m "feat(auth): add invitation schema and registration settings"
```

---

### Task 2: Invitation service, admin API, and bootstrap CLI

**Files:**
- Create: `apps/api/app/modules/invitations/schemas.py`
- Create: `apps/api/app/modules/invitations/service.py`
- Create: `apps/api/app/modules/invitations/router.py`
- Create: `apps/api/app/core/promote_admin.py`
- Modify: `apps/api/app/main.py`
- Modify: `apps/api/tests/test_invitations.py`

**Interfaces:**
- `hash_token(raw: str) -> str`
- `async def create_invitation(session, *, admin, role, email, expires_in_days, note) -> tuple[Invitation, str]`
- `async def list_invitations(session, *, status, limit, offset) -> tuple[list[Invitation], int]`
- `async def revoke_invitation(session, invitation_id, admin) -> Invitation`
- `async def validate_token(session, raw) -> InvitationValidation`
- `async def consume_invitation(session, raw, email) -> Invitation`
- Admin routes `POST/GET /admin/invitations`, `POST /admin/invitations/{id}/revoke`.

- [ ] **Step 1: Write failing admin tests**

Cover create user/admin invitation, email normalization, list without token,
revoke, non-admin 403, and that the raw token is not in the response except
the create URL.

- [ ] **Step 2: Run and verify failure**

Run: `cd apps/api && .venv/bin/pytest tests/test_invitations.py -q`  
Expected: 404 for the admin routes.

- [ ] **Step 3: Implement service and router**

Token generation: `secrets.token_urlsafe(32)`, store
`sha256(raw.encode()).hexdigest()`. Link:
`f"{settings.public_web_url.rstrip('/')}/register#invite={raw}"`.

Status derivation: revoked, used, expired, pending.

Admin actions use the existing `log_admin_action` helper with
`invitation.create` and `invitation.revoke`.

Bootstrap CLI:

```python
# apps/api/app/core/promote_admin.py
async def promote(email: str) -> bool
```

It lowercases the email, finds the user, sets `role='admin'`, commits, and
prints `promoted <email>` or `user not found`.

- [ ] **Step 4: Run admin tests**

Run: `cd apps/api && .venv/bin/pytest tests/test_invitations.py -q`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/invitations apps/api/app/core/promote_admin.py apps/api/app/main.py apps/api/tests/test_invitations.py
git commit -m "feat(auth): add invitation admin API and bootstrap command"
```

---

### Task 3: Registration mode and public invitation endpoints

**Files:**
- Modify: `apps/api/app/modules/auth/schemas.py`
- Modify: `apps/api/app/modules/auth/router.py`
- Modify: `apps/api/app/modules/invitations/service.py`
- Modify: `apps/api/app/modules/invitations/router.py`
- Modify: `apps/api/app/main.py`
- Modify: `apps/api/tests/test_auth.py`
- Modify: `apps/api/tests/test_invitations.py`

**Interfaces:**
- `GET /api/v1/auth/config` returns `{"registration_mode": "..."}`.
- `POST /api/v1/auth/invitations/validate` body `{"token": "..."}`.
- `RegisterRequest` gains `invite_token: str | None`.
- `POST /api/v1/auth/register` consumes the invite atomically.

- [ ] **Step 1: Write failing auth tests**

Cover:

- config returns `open` and `invite`.
- invite mode without token returns 403 `INVITE_REQUIRED`.
- open mode without token succeeds.
- valid user invite creates a user.
- valid admin invite creates an admin.
- email-bound invite rejects another email.
- used and expired tokens fail.
- duplicate email leaves the invite pending.
- a normal user cannot create or revoke invites.

- [ ] **Step 2: Run and verify failure**

Run: `cd apps/api && .venv/bin/pytest tests/test_auth.py tests/test_invitations.py -q`  
Expected: FAIL because the endpoints and fields are missing.

- [ ] **Step 3: Implement**

`validate_token` returns `valid`, `reason`, `email`, and `expires_at`.
Never returns role.

`consume_invitation` uses `SELECT ... FOR UPDATE` by `token_hash`, checks
status, email lock, and then lets the caller insert the user and mark the
invite used before one commit. On duplicate email the caller rolls back.

Register flow:

```python
if settings.registration_mode == "invite" and not payload.invite_token:
    return 403 INVITE_REQUIRED
if payload.invite_token:
    invitation = await consume_invitation(...)
    role = invitation.role
else:
    role = "user"
```

- [ ] **Step 4: Run auth tests**

Run: `cd apps/api && .venv/bin/pytest tests/test_auth.py tests/test_invitations.py -q`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/auth apps/api/app/modules/invitations apps/api/app/main.py apps/api/tests
git commit -m "feat(auth): enforce invite-only registration"
```

---

### Task 4: Web register page, profile, admin invitations, and i18n

**Files:**
- Create: `apps/web/src/routes/RegisterPage.tsx`
- Create: `apps/web/src/hooks/useAuthConfig.ts`
- Modify: `apps/web/src/lib/api.ts`
- Modify: `apps/web/src/App.tsx`
- Modify: `apps/web/src/routes/ProfilePage.tsx`
- Modify: `apps/web/src/routes/AdminPage.tsx`
- Modify: `apps/web/src/routes/AdminPage.test.tsx`
- Create: `apps/web/src/routes/InviteRegistration.test.tsx`
- Modify: `apps/web/src/index.css`
- Modify: `packages/shared/src/i18n/en.ts`
- Modify: `packages/shared/src/i18n/cs.ts`

**Interfaces:**
- `fetchAuthConfig()`, `validateInvitation(token)`, `createInvitation(input)`, `listInvitations(params)`, `revokeInvitation(id)` in web API.
- `register(email, password, displayName, inviteToken?)`.

- [ ] **Step 1: Write failing web tests**

Cover `/register` route, fragment parsing, invalid link message, form submit
with `invite_token`, profile link in invite mode, admin create/list/revoke,
and i18n key parity.

- [ ] **Step 2: Run and verify failure**

Run: `pnpm --filter @su-tu/web test -- src/routes/InviteRegistration.test.tsx`  
Expected: FAIL because the route and API functions are missing.

- [ ] **Step 3: Implement**

`RegisterPage` reads `window.location.hash`, extracts `invite=`, validates,
and renders the form. Use `history.replaceState` to clear the fragment after
reading it. Submit calls `register(..., token)`.

Profile: if `registration_mode === "invite"`, replace the inline register form
with a link to `/register`. Keep open-mode behavior.

Admin: create form with role, email, expiry days, note. After creation show
the URL once with a copy button. List status, role, email, created, expires,
used by. Revoke pending invites.

- [ ] **Step 4: Run web tests, typecheck, build**

```bash
pnpm --filter @su-tu/web test
pnpm --filter @su-tu/web typecheck
pnpm --filter @su-tu/web build
```

- [ ] **Step 5: Commit**

```bash
git add apps/web/src packages/shared/src/i18n
git commit -m "feat(auth): add web invite registration and admin invitations"
```

---

### Task 5: Mobile invite registration

**Files:**
- Modify: `apps/mobile/src/lib/api.ts`
- Modify: `apps/mobile/src/App.tsx`
- Create: `apps/mobile/test/invite-registration.test.js`
- Modify: `packages/shared/src/i18n/en.ts`
- Modify: `packages/shared/src/i18n/cs.ts`

**Interfaces:**
- `fetchAuthConfig()` and `register(..., inviteToken?)` in mobile API.
- Invite code input when `registration_mode === "invite"`.

- [ ] **Step 1: Write failing mobile tests**

Assert the config helper, invite code field, `invite_token` payload, and
unchanged open-mode form.

- [ ] **Step 2: Run and verify failure**

Run: `pnpm --filter @su-tu/mobile test`  
Expected: FAIL because the helper and field are missing.

- [ ] **Step 3: Implement**

Load auth config when the profile tab opens. Show the invite code input only
in invite mode. Pass the trimmed code as `invite_token`.

- [ ] **Step 4: Run mobile tests and typecheck**

```bash
pnpm --filter @su-tu/mobile test
pnpm --filter @su-tu/mobile typecheck
```

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src apps/mobile/test packages/shared/src/i18n
git commit -m "feat(auth): add mobile invite code registration"
```

---

### Task 6: Free vulnerability scanning in CI

**Files:**
- Modify: `.github/workflows/ci.yml`
- Create: `.github/workflows/osv-scanner.yml`

**Interfaces:**
- Trivy filesystem scan reports CRITICAL and HIGH vulnerabilities without blocking in this slice.
- OSV-Scanner reports all findings without blocking.
- Advisory was shipped in Task 6: the current lockfiles carry known findings, so blocking returns after dependency remediation.

- [ ] **Step 1: Add Trivy steps to the CI workflow**

Use `aquasecurity/trivy-action` pinned by SHA
`ed142fd0673e97e23eac54620cfb913e5ce36c25` (v0.36.0).

Let the severity CRITICAL step be advisory too (`exit-code: '0'`) so it matches the
shipped job; set it to `'1'` once dependency remediation clears current findings.

```yaml
- name: Trivy critical report (advisory)
  uses: aquasecurity/trivy-action@ed142fd0673e97e23eac54620cfb913e5ce36c25
  with:
    scan-type: fs
    scan-ref: .
    scanners: vuln,secret
    severity: CRITICAL
    ignore-unfixed: true
    exit-code: '0'

- name: Trivy high report
  uses: aquasecurity/trivy-action@ed142fd0673e97e23eac54620cfb913e5ce36c25
  with:
    scan-type: fs
    scan-ref: .
    scanners: vuln,secret
    severity: HIGH
    ignore-unfixed: true
    exit-code: '0'
```

- [ ] **Step 2: Add the OSV reusable workflow**

```yaml
name: osv-scanner
on:
  pull_request:
  push:
    branches: [main]
permissions:
  actions: read
  contents: read
  security-events: write
jobs:
  scan:
    uses: google/osv-scanner-action/.github/workflows/osv-scanner-reusable.yml@87a33814e525266e92b7ecaa23a9743ee5a702b8
    with:
      scan-args: |-
        --lockfile=pnpm-lock.yaml
        --lockfile=apps/api/uv.lock
      fail-on-vuln: false
```

- [ ] **Step 3: Validate YAML**

Run the repository YAML parser or `docker compose config` equivalent. Expected:
no syntax errors.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows
git commit -m "ci: add Trivy and OSV vulnerability scans"
```

---

### Task 7: Docs, migration renumber, and full verification

**Files:**
- Modify: `docs/design.md` §13.1, §14, §21
- Modify: `docs/superpowers/specs/2026-12-11-invite-registration-design.md`
- No product code

- [ ] **Step 1: Update docs**

Add invitation endpoints and the `invitations` table to `docs/design.md`.
Add a decision log row for invite-only registration, hashed single-use tokens,
and free CI scanning. Mark the invite spec approved.

- [ ] **Step 2: Run full API checks**

```bash
cd apps/api
DATABASE_URL="$TEST_DATABASE_URL" .venv/bin/alembic upgrade head
.venv/bin/ruff check .
.venv/bin/mypy app
.venv/bin/pytest -q
```

- [ ] **Step 3: Run full JS checks**

```bash
pnpm --filter @su-tu/shared test
pnpm --filter @su-tu/web test
pnpm --filter @su-tu/web typecheck
pnpm --filter @su-tu/web build
pnpm --filter @su-tu/mobile test
pnpm --filter @su-tu/mobile typecheck
```

- [ ] **Step 4: Verify a fresh database**

Create a PostGIS database, run `alembic upgrade head`, seed, and run the auth
and invitation tests. Expected: all pass at revision `007_invitations`.

- [ ] **Step 5: Commit**

```bash
git add docs
git commit -m "docs(auth): document invite-only registration and scanning"
```
