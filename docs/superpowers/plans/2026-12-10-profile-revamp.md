# Profile Page Revamp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the form-like Profile tab with a compact identity header, inline name editing, and a guarded red delete action.

**Architecture:** All UI stays in `apps/mobile/src/App.tsx`; only the profile branch changes. Existing API helpers (`patchMe`, `deleteMe`, avatar helpers) stay. Copy goes into `packages/shared/src/i18n/{cs,en}.ts`. Tests follow the repo's source-text style in `apps/mobile/test/`.

**Tech Stack:** React Native, Expo, TypeScript, shared i18n object, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-10-profile-revamp-design.md`

## Global Constraints

- No em dashes in code, comments, copy, or docs; use a hyphen.
- No backend changes.
- Keep existing testIDs unless the plan names a replacement.
- Both locales get every new key.
- Stats count shown in brackets is `stats.collected`.

## Review Focus

- Display name is empty or only whitespace: pencil save must stay disabled or keep the old name, never send an empty PATCH.
- `stats` is still loading: header must render the name without brackets, not `(undefined)` or `(null)`.
- In-progress name edit with an API error: input and error must stay visible so the user can retry.
- Delete modal dismissed with the Android back button: it must close without deleting.
- Double tap on the red delete action: `deleteBusy` must prevent a second `DELETE /me`.

---

### Task 1: Compact header with inline name editing

**Files:**
- Modify: `apps/mobile/src/App.tsx` (profile branch around lines 825-1100, styles near 1719)
- Modify: `packages/shared/src/i18n/cs.ts`
- Modify: `packages/shared/src/i18n/en.ts`
- Test: `apps/mobile/test/profile-revamp.test.js`

**Interfaces:**
- Consumes: `profile: MeResponse | null`, `stats: StatsResponse | null`, `editName`, `editBusy`, `editError`, `handleSaveDisplayName`, `handlePickAvatar`, `handleRemoveAvatar`, `avatarBusy`, `avatarError`.
- Produces: testIDs `profile-name-edit`, `profile-inline-name`, `edit-save`, `profile-name-count`; i18n keys `profile.editName`, `profile.saveName`, `profile.removePhotoShort`.

- [ ] **Step 1: Write the failing test**

Add `apps/mobile/test/profile-revamp.test.js`:

```js
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "../src/App.tsx"), "utf8");
const cs = fs.readFileSync(path.join(__dirname, "../../../packages/shared/src/i18n/cs.ts"), "utf8");
const en = fs.readFileSync(path.join(__dirname, "../../../packages/shared/src/i18n/en.ts"), "utf8");

test("profile header has no title and edits name inline", () => {
  assert.ok(!app.includes("styles.profileTitle"), "old Profile title removed");
  assert.ok(app.includes("profile-name-edit"), "pencil testID");
  assert.ok(app.includes("profile-inline-name"), "inline input testID");
  assert.ok(app.includes("edit-save"), "save chip testID");
  assert.ok(!app.includes('testID="edit-displayname"'), "old standalone name form removed");
});

test("collected count is bracketed behind the name", () => {
  assert.ok(app.includes("profile-name-count"), "count testID");
  assert.ok(app.includes("stats.collected"), "uses collected total");
});

test("new copy exists in both locales", () => {
  for (const key of ["profile.editName", "profile.saveName", "profile.removePhotoShort"]) {
    assert.ok(cs.includes(`"${key}"`), `cs missing ${key}`);
    assert.ok(en.includes(`"${key}"`), `en missing ${key}`);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/mobile && node --test test/profile-revamp.test.js`
Expected: FAIL, missing `profile-name-edit`.

- [ ] **Step 3: Implement the header**

In the `profile ? (...)` block:

- Delete `<Text style={styles.profileTitle}>...` and the old always-visible `TextInput` + full-width save button.
- Header row: avatar (existing `Image` or fallback), then a column with:
  - name row: if `editNameMode` is false render `<Text testID="profile-displayname">{profile.display_name}</Text>` plus `<Text testID="profile-name-count">({stats.collected})</Text>` only when `stats` exists; render a pencil `TouchableOpacity testID="profile-name-edit"` that sets edit mode.
  - if editing: `TextInput testID="profile-inline-name"` bound to `editName`, plus a compact `TouchableOpacity testID="edit-save"` labelled `t("profile.saveName")` and calling `handleSaveDisplayName`, disabled while `editBusy` or `editName.trim()` is empty.
  - email below in muted text.
- Avatar `TouchableOpacity` wraps the image and calls `handlePickAvatar`.
- Replace the always-visible Change/Remove photo buttons with a small `profile.removePhotoShort` link, shown only when `avatarUrl(profile)` is set, calling `handleRemoveAvatar`.
- Reset edit mode when `handleSaveDisplayName` succeeds; keep `editError` under the name row.
- Add local state `editNameMode` (boolean). Start it false when entering profile.
- Add styles: `profileHeader`, `profileIdentity`, `profileNameRow`, `profileName`, `profileNameCount`, `profileEditButton`, `profileEmail`, `profileSaveChip`, `profileRemoveLink`.

Add i18n keys:
- cs: `editName: "Upravit jmeno"`, `saveName: "Ulozit"`, `removePhotoShort: "Odebrat fotku"`
- en: `editName: "Edit name"`, `saveName: "Save"`, `removePhotoShort: "Remove photo"`

- [ ] **Step 4: Run test and typecheck**

Run: `cd apps/mobile && node --test test/profile-revamp.test.js && ../../node_modules/.bin/tsc --noEmit`
Expected: PASS, no TypeScript output.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/App.tsx apps/mobile/test/profile-revamp.test.js packages/shared/src/i18n/cs.ts packages/shared/src/i18n/en.ts
git commit -m "feat(mobile): compact the profile header"
```

### Task 2: Quiet red delete with modal confirmation

**Files:**
- Modify: `apps/mobile/src/App.tsx` (delete block around `delete-account`, `confirmDelete` state, styles)
- Modify: `packages/shared/src/i18n/cs.ts`
- Modify: `packages/shared/src/i18n/en.ts`
- Test: `apps/mobile/test/profile-revamp.test.js`

**Interfaces:**
- Consumes: `confirmDelete`, `setConfirmDelete`, `deleteBusy`, `deleteError`, `handleDeleteAccount`.
- Produces: testIDs `profile-danger-zone`, `delete-account`, `delete-confirm-modal`, `delete-confirm`, `delete-cancel`; i18n keys `profile.deleteModalTitle`, `profile.deleteModalBody`.

- [ ] **Step 1: Write the failing test**

Append to `apps/mobile/test/profile-revamp.test.js`:

```js
test("delete is a quiet danger action with a modal", () => {
  assert.ok(app.includes("profile-danger-zone"), "danger zone testID");
  assert.ok(app.includes("delete-confirm-modal"), "modal testID");
  assert.ok(app.includes("styles.dangerLink"), "quiet red link style");
});

test("delete modal copy exists in both locales", () => {
  for (const key of ["profile.deleteModalTitle", "profile.deleteModalBody"]) {
    assert.ok(cs.includes(`"${key}"`), `cs missing ${key}`);
    assert.ok(en.includes(`"${key}"`), `en missing ${key}`);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/mobile && node --test test/profile-revamp.test.js`
Expected: FAIL, missing `profile-danger-zone`.

- [ ] **Step 3: Implement the danger row and modal**

- Replace the current two-step inline delete block with a `<View testID="profile-danger-zone">` at the bottom of the scroll content. It contains a single `TouchableOpacity testID="delete-account"` styled with `styles.dangerLink`, muted red text, and `accessibilityRole="button"`.
- Pressing it sets `confirmDelete` true.
- Render a `Modal testID="delete-confirm-modal"` with `transparent`, `animationType="fade"`, and `onRequestClose={() => setConfirmDelete(false)}`. Content: title `profile.deleteModalTitle`, body `profile.deleteModalBody`, neutral cancel button `testID="delete-cancel"` closing the modal, and red confirm button `testID="delete-confirm"` calling `handleDeleteAccount` and disabled by `deleteBusy`.
- Keep `deleteError` visible inside the modal.
- Remove the now-unused inline confirm branch and `delete-confirm-step` / `delete-confirm-text` markup.
- Add `modalBackdrop`, `modalCard`, `modalTitle`, `modalBody`, `dangerLink`, `dangerConfirm` styles. `dangerConfirm` uses `#b91c1c`.
- Add i18n keys:
  - cs: `deleteModalTitle: "Smazat ucet?"`, `deleteModalBody: "Smazeme ucet i celou historii navstev. Tuto akci nelze vratit."`
  - en: `deleteModalTitle: "Delete account?"`, `deleteModalBody: "This deletes your account and all visit history. This cannot be undone."`

- [ ] **Step 4: Run tests and typecheck**

Run: `cd apps/mobile && npm test && ../../node_modules/.bin/tsc --noEmit`
Expected: all tests pass, no TypeScript output.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/App.tsx apps/mobile/test/profile-revamp.test.js packages/shared/src/i18n/cs.ts packages/shared/src/i18n/en.ts
git commit -m "feat(mobile): guard account deletion with a modal"
```
