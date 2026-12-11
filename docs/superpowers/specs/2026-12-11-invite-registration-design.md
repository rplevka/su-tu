# Invite-only registration design

Date: 2026-12-11
Status: approved
Plan: docs/superpowers/plans/2026-12-11-invite-registration.md

## Intent

Open su-tu to the internet without open self-registration. An admin creates a
single-use invitation, sends the link, and only that link can register a new
account. Invitations may create a normal user or another admin.

Add free vulnerability scanning to the GitHub Actions build.

## Goals

- `REGISTRATION_MODE=open|invite`, default `open` locally, `invite` live.
- In `invite` mode, registration requires a valid invitation token.
- Invitations are single-use, expire after 7 days by default, and may be bound
  to one email address.
- An invitation may grant the `admin` role.
- Raw tokens are shown once and stored only as SHA-256 hashes.
- Public `/register#invite=<token>` page on web.
- Mobile registration accepts an invite code when invite mode is on.
- Admin UI to create, copy, list, and revoke invitations.
- Free CI scanning with Trivy and OSV-Scanner. No Snyk token.
- Existing users, logins, visits, points, and reports are untouched.

## Non-goals

- No email delivery. The admin copies the link and sends it.
- No multi-use invitations.
- No invitation acceptance by existing accounts.
- No self-service invitation requests.
- No Snyk integration without a token.
- No full identity-provider or OAuth work.

## Current state

`POST /auth/register` accepts email, password, and display name and always
creates a `user`. There is no invitation table, no registration mode, no
`/register` web route, and no public auth config endpoint. The mobile and web
registration forms post directly to `/auth/register`.

## Approaches

1. Dedicated `invitations` table with hashed single-use tokens and an env
   registration mode. Chosen. Clear audit trail, revoke and expiry support,
   no raw secrets at rest.
2. Shared static invite code in env. Simpler, but no revocation, no per-invite
   role or email binding, and a leak cannot be contained.
3. Open registration plus manual admin approval. Does not satisfy the invite
   link flow and leaves accounts pending.

## Data model

Table `invitations`:

- `id` serial primary key
- `token_hash` text not null unique
- `role` text not null default `user`, check in (`user`, `admin`)
- `email` text null, normalized lowercase
- `note` text null, max 500
- `created_by_user_id` integer null references `users(id)` on delete set null
- `used_by_user_id` integer null references `users(id)` on delete set null
- `created_at` timestamptz not null default now()
- `expires_at` timestamptz not null
- `used_at` timestamptz null
- `revoked_at` timestamptz null

Indexes:

- unique index on `token_hash`
- index on `(created_at desc)`
- index on `(email)` where email is not null

Status is derived:

- `revoked` when `revoked_at` is not null
- `used` when `used_at` is not null
- `expired` when `expires_at <= now()`
- `pending` otherwise

Migration `007_invitations`, down revision
`006_merge_avatar_gamification`. The reports plan moves to `008_poi_reports`.

## Token handling

- Raw token: `secrets.token_urlsafe(32)`.
- Stored: `sha256(raw.encode("utf-8")).hexdigest()`.
- Raw token appears only in the create response and generated link.
- Never log raw tokens.
- The admin list never returns raw tokens or hashes.
- Invite links use the URL fragment, not the query string:
  `/register#invite=<token>`. The fragment is never sent to the server in the
  page request. The web page reads it in JavaScript and sends it to the API in
  a POST body.
- Invitation validation uses `POST /api/v1/auth/invitations/validate` with
  `{"token": "..."}`, not a token in the URL path.
- The raw token can still appear in browser history and the admin's clipboard.
  It is single-use, expiring, and revocable.

## API

### Public auth config

`GET /api/v1/auth/config`

```json
{"registration_mode": "invite"}
```

No auth.

### Validate invitation

`POST /api/v1/auth/invitations/validate`

Body:

```json
{"token": "<raw>"}
```

Response:

```json
{"valid": true, "email": "anna@example.com", "expires_at": "2026-12-18T20:00:00Z"}
```

Invalid, used, revoked, or expired tokens return HTTP 200 with
`{"valid": false, "reason": "invalid|used|revoked|expired"}`. The frontend can
show a clear message without exposing admin role.

### Register

`POST /api/v1/auth/register` gains optional `invite_token`.

Rules:

- `open` mode: no token creates a `user`.
- `open` mode with a token: token is validated and its role is applied.
- `invite` mode without a token: 403 `INVITE_REQUIRED`.
- Invalid token: 403 `INVALID_INVITATION`.
- Used, revoked, or expired token: 410 with the specific code.
- Email-bound token: registration email must match, else 403
  `INVITATION_EMAIL_MISMATCH`.
- Consumption is atomic: `SELECT ... FOR UPDATE` by token hash, check status,
  insert the user, mark `used_by_user_id` and `used_at`, commit once.
- If user insert fails (duplicate email), roll back and leave the invitation
  unused.

The response keeps the current shape and returns the role from the invitation.

### Admin create invitation

`POST /api/v1/admin/invitations`, admin role.

Body:

```json
{"role": "user", "email": "anna@example.com", "expires_in_days": 7, "note": "Anna"}
```

Response:

```json
{
  "id": 12,
  "url": "https://su-tu.lan.plevka.cz/register#invite=<raw>",
  "role": "user",
  "email": "anna@example.com",
  "expires_at": "2026-12-18T20:00:00Z",
  "created_at": "2026-12-11T20:00:00Z"
}
```

The URL is the only place the raw token appears.

### Admin list invitations

`GET /api/v1/admin/invitations?status=all|pending|used|revoked|expired&limit=50&offset=0`

Returns items with id, role, email, note, status, created_by display name,
used_by display name, created_at, expires_at, used_at, revoked_at. Never
returns the token or hash.

### Admin revoke invitation

`POST /api/v1/admin/invitations/{id}/revoke`

Sets `revoked_at`. Used or already revoked invitations are 409.

All admin actions write the existing structured admin action log:
`invitation.create`, `invitation.revoke`.

## Feature flag and public URL

`Settings.registration_mode: Literal["open", "invite"] = "open"`.

Add `REGISTRATION_MODE` to `.env.example`. The live Portainer stack gets
`REGISTRATION_MODE: invite`.

`Settings.public_web_url: str = "http://localhost:15173"` is used to build
invite links. Add `PUBLIC_WEB_URL` to `.env.example`; the live stack gets
`PUBLIC_WEB_URL: https://su-tu.lan.plevka.cz`.

No code path reads the flag from the database. Restarting the API is enough to
change it.

## First admin bootstrap

The live database already has an admin account, but a fresh database has none.
Add a one-shot CLI:

```bash
cd apps/api
python -m app.core.promote_admin --email <admin-email>
```

It validates the email, sets `users.role='admin'`, and prints the result. The
deploy order is: verify or promote an admin, create the first invitation,
verify login, then flip `REGISTRATION_MODE=invite`.

## Web UI

Public `/register` route:

- Reads the token from the URL fragment `#invite=<token>`.
- Calls the validation endpoint before showing the form.
- Invalid, used, revoked, or expired link shows a clear message and a login
  link.
- Valid invite shows email (prefilled and read-only when bound), display name,
  password, and submit.
- Successful registration logs in and redirects to the map.
- Manual invite code field is available for copied codes.

Profile page:

- In `invite` mode, the registration form is replaced by a link to `/register`.
- In `open` mode, the current inline registration form stays.

Admin page:

- New Invitations section.
- Create form: role select, email, expiry days, note.
- After create, show the full link once with a copy button.
- List with status, role, email, created, expires, used by.
- Revoke button for pending invites.

## Mobile UI

- Fetch `/auth/config` on startup or when the profile tab opens.
- In `invite` mode, the registration form adds an invite code field.
- The invite link itself opens the web `/register` page. The mobile field is
  for a pasted code.
- In `open` mode, the existing form is unchanged.

## Security

- Invite tokens are 256-bit random values, hashed at rest.
- Single use, 7-day default expiry, optional email binding.
- Admin-only create and revoke.
- The invite role is validated against `user|admin`.
- Registration consumes the invite in the same transaction as user creation.
- No raw token in logs, list responses, or error messages.
- Existing login and refresh token behavior is unchanged.
- No IP rate limit is added in this slice. Behind Traefik every request would
  share the proxy address unless trusted-proxy handling is designed first.
  Invite entropy, single use, and expiry cover the main risk.

## CI vulnerability scanning

Add a `security-report` job to `.github/workflows/ci.yml`:

- `aquasecurity/trivy-action` filesystem scan of the repository, `vuln,secret`
  scanners, `ignore-unfixed: true`.
- One step for severity `CRITICAL`, one step for severity `HIGH`.
- Both steps run with `exit-code: "0"`, so they report in the job log and do
  not block this slice.
- OSV-Scanner runs from `.github/workflows/osv-scanner.yml` via the official
  reusable workflow over `pnpm-lock.yaml` and `apps/api/uv.lock` with
  `fail-on-vuln: false`, so it is report-only too.
- Trivy and OSV are free and need no token.

Blocking returns once the dependency remediation follow-up clears the CRITICAL
and HIGH findings currently present in the lockfiles. Flip the Trivy steps to
`exit-code: "1"` and OSV to `fail-on-vuln: true` then, and rename the job back
to `security`.

Do not add Snyk without a `SNYK_TOKEN` secret.

## Testing

API:

- `auth/config` returns the configured mode.
- Invite validation for pending, used, revoked, expired, and unknown tokens.
- Invite mode rejects registration without a token.
- Open mode still registers without a token.
- Valid invite creates a user with the invite role.
- Admin invite creates an admin.
- Email-bound invite rejects a different email.
- Single-use invite cannot register twice.
- Duplicate email does not consume the invite.
- Admin list, revoke, and role guard.
- Invitation hash is stored and the raw token is not.
- Bootstrap command promotes an existing user and rejects unknown emails.

Web:

- `/register` validates the token, renders the form, and submits.
- Invalid link message.
- Profile link in invite mode.
- Admin create, link copy, list, revoke.

Mobile:

- Config fetch.
- Invite code field in invite mode.
- Register payload includes the code.
- Open mode form unchanged.

CI:

- Security job runs on pull requests and main.
- Trivy CRITICAL and HIGH and OSV-Scanner report only for this slice; the job
  stays green while it prints findings, so a known finding does not block the
  invite work. Blocking returns after dependency remediation.

## Rollout

1. Migration and model.
2. Invitation service and admin API.
3. Registration mode and public auth API.
4. Web and mobile registration flows.
5. Admin invitations UI.
6. CI security job.
7. Deploy with `PUBLIC_WEB_URL=https://su-tu.lan.plevka.cz` and
   `REGISTRATION_MODE=open`.
8. Verify an existing admin account or promote one with the bootstrap command.
9. Create the first invitation and verify the invite link while registration is
   still open.
10. Flip `REGISTRATION_MODE=invite` and redeploy.
11. Verify a fresh invite registration end to end and confirm registration
    without a token is rejected.
