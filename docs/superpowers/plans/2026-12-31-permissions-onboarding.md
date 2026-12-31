# Permissions Onboarding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a first-launch permissions onboarding dialog, optional per-permission granting and settings fallback, contextual re-prompts (including visit camera capture), and verify on the USB Android device.

**Architecture:** Add a small pure permission model plus SecureStore/localStorage seen flag, a reusable mobile `PermissionsDialog` driven by a `usePermissions` hook, and a web geolocation permission dialog. Integrate startup ordering with tips/auto-locate, add camera capture to visit review photos, and update Expo config before rebuilding the Android APK.

**Tech Stack:** React Native/Expo SDK 59 (`expo-location`, `expo-image-picker`, `expo-location/next` notifications, React Native `Linking`), React/Vite/TanStack Query web, shared i18n, Node/Vitest source and unit tests.

**Spec:** `docs/superpowers/specs/2026-12-31-permissions-onboarding-design.md`

## Global Constraints

- No em dashes in repo files; use hyphens.
- Keep web and mobile parity for user-facing permission guidance.
- Camera is optional and never auto-opens on startup for missing Camera alone; Location and Notifications are the required core rows.
- Preserve existing startup tips behavior after the permissions dialog is dismissed.
- Do not add microphone, background location, or unused permissions.
- Android device work goes through the `android` agent; never bypass lock screen.

## Review Focus

- Denied permission with `canAskAgain: false` must show `Open settings` rather than calling the runtime request again.
- Returning from Android settings must refresh statuses without losing the dialog if still denied.
- Skipping the first-launch dialog must leave the app usable and not trigger a raw system location prompt behind the modal.
- Camera upload must not request camera permission on app startup.
- Existing tips/modal stacking must not show permissions and tips dialogs at the same time.

---

### Task 1: Permission model, copy, and local seen flag

**Files:**
- Create: `apps/mobile/src/lib/permissions.ts`
- Modify: `packages/shared/src/i18n/en.ts`, `packages/shared/src/i18n/cs.ts`
- Test: `apps/mobile/test/permissions-helpers.test.js`

**Interfaces:**
- Produces:
  - `PERMISSIONS_ONBOARDING_SEEN_KEY = "permissions_onboarding_seen_v1"`
  - `type PermissionId = "location" | "notifications" | "camera"`
  - `type PermissionInfo = { granted: boolean; canAskAgain: boolean; status: "granted" | "denied" | "undetermined" }`
  - `type PermissionAction = "grant" | "settings" | "none"`
  - `permissionAction(info: PermissionInfo): PermissionAction`
  - `permissionRowState(info: PermissionInfo): "granted" | "missing" | "blocked"`
  - `missingRequiredPermissions(statuses: Record<PermissionId, PermissionInfo>): PermissionId[]`
  - `shouldAutoOpenPermissionsDialog(input: { seen: boolean; statuses: Record<PermissionId, PermissionInfo> }): boolean`
  - `loadPermissionsOnboardingSeen(): Promise<boolean>`
  - `persistPermissionsOnboardingSeen(): Promise<void>`

- [ ] Add localized keys in both `en.ts` and `cs.ts`: `permissions.title`, `permissions.intro`, `permissions.location`, `permissions.locationReason`, `permissions.notifications`, `permissions.notificationsReason`, `permissions.camera`, `permissions.cameraReason`, `permissions.grant`, `permissions.openSettings`, `permissions.granted`, `permissions.blocked`, `permissions.notNow`, `permissions.cameraTitle`, `detail.useCamera`.
- [ ] Write failing Node tests in `apps/mobile/test/permissions-helpers.test.js` covering status mapping, action mapping, required vs camera logic, auto-open when unseen or required missing, and SecureStore seen roundtrip using `globalThis.expoSecureStoreMock`.
- [ ] Run `node --test test/permissions-helpers.test.js` in `apps/mobile` and verify failure before implementation.
- [ ] Implement pure helpers and SecureStore helpers using the same mock fallback pattern as `tipsPreference.ts`; add the i18n keys.
- [ ] Re-run the test and `npm test` in `apps/mobile`; commit Task 1.

### Task 2: Mobile permission status hook and `PermissionsDialog`

**Files:**
- Create: `apps/mobile/src/hooks/usePermissions.ts`
- Create: `apps/mobile/src/components/PermissionsDialog.tsx`
- Test: `apps/mobile/test/permissions-dialog.test.js`

**Interfaces:**
- `UsePermissionsResult`:
  - `statuses: Record<PermissionId, PermissionInfo>`
  - `ready: boolean`
  - `dialogOpen: boolean`
  - `focused: PermissionId | null`
  - `openDialog(focus?: PermissionId | null): void`
  - `closeDialog(): Promise<void>`
  - `requestPermission(id: PermissionId): Promise<boolean>`
  - `refreshPermissions(): Promise<Record<PermissionId, PermissionInfo>>`
  - `openSettings(): Promise<void>`
- `PermissionsDialogProps`: `{ visible: boolean; statuses: Record<PermissionId, PermissionInfo>; focused?: PermissionId | null; locale: Locale; onRequest(id: PermissionId): void; onOpenSettings(): void; onClose(): void }`

- [ ] Write source/unit tests asserting three rows, localized reasons, action label selection (`Grant` vs `Open settings` vs `Granted`), focused-camera highlight, close/not-now control, 44 px touch targets, and hook wiring for `AppState`, `Linking.openSettings`, `Location.getForegroundPermissionsAsync`, `Location.requestForegroundPermissionsAsync`, `expo-location/next` notification helpers, and `ImagePicker` camera helpers.
- [ ] Implement `usePermissions`: load statuses on mount, auto-open dialog when `shouldAutoOpenPermissionsDialog` is true, persist seen when dismissed, refresh on `AppState` active, request each runtime permission while `canAskAgain`, and open settings through `Linking.openSettings()`.
- [ ] Auto-close the dialog when the focused permission becomes granted after a refresh; keep full onboarding open until the user closes it.
- [ ] Implement `PermissionsDialog` as a scrollable `Modal` with three explained rows and per-row actions.
- [ ] Run targeted tests, mobile test suite, typecheck, lint; commit Task 2.

### Task 3: App startup ordering, tips, and auto-locate integration

**Files:**
- Modify: `apps/mobile/src/App.tsx`
- Test: `apps/mobile/test/permissions-app-wiring.test.js` (or update `map-autolocate.test.js` and `startup-tips.test.js`)

**Interfaces:**
- Consumes `usePermissions` and `PermissionsDialog` from Tasks 1-2.
- `App` passes `onRequestPermission={permissions.openDialog}` and location permission state to `MapScreen` as needed.

- [ ] Write failing tests asserting: permissions dialog renders before tips; startup tips wait until permissions dialog closes; auto-locate waits for `permissions.ready` and `!permissions.dialogOpen`; skipping location does not call `locate()`; tapping locate while location is missing opens `permissions.openDialog("location")`; first-launch seen flag and missing required permissions trigger auto-open.
- [ ] Modify `App` to defer auto-locate until permission onboarding is resolved, guard the map locate action when Location is missing, and gate startup tips until the permissions dialog is closed.
- [ ] Keep existing startup tips preference resolution and local sync behavior unchanged.
- [ ] Run mobile tests, typecheck, lint; update existing auto-locate/tips tests to match the new ordering; commit Task 3.

### Task 4: Camera capture for visit photos and contextual permission prompt

**Files:**
- Modify: `apps/mobile/app.json`
- Modify: `apps/mobile/src/screens/MapScreen.tsx`
- Modify: `apps/mobile/src/App.tsx`
- Modify: `apps/mobile/test/ios-expo-go.test.js` and add camera tests in `apps/mobile/test/visit-camera.test.js`

**Interfaces:**
- `MapScreen` accepts `onPermissionMissing?: (id: PermissionId) => void`.
- Camera capture flow uses `ImagePicker.getCameraPermissionsAsync`, `ImagePicker.requestCameraPermissionsAsync` (through `usePermissions`), and `ImagePicker.launchCameraAsync`.

- [ ] Write failing tests: `app.json` enables camera permission string/copy, Android manifest config path expects CAMERA after prebuild, MapScreen has `take-visit-photo-button` alongside Add photos, missing camera permission calls `onPermissionMissing("camera")` instead of launching camera, granted camera launches capture and reuses resize/encode photo helper, and camera is absent from startup auto-open requirements.
- [ ] Enable camera usage in `app.json` (`cameraPermission` string, keep microphone disabled, add iOS `NSCameraUsageDescription` if needed).
- [ ] Extract or reuse visit-photo asset processing so both library and camera assets resize/encode to JPEG base64 consistently.
- [ ] Add the camera action and guard in `MapScreen`; wire `App` to open `PermissionsDialog` focused on Camera when permission is missing.
- [ ] Run mobile tests, typecheck, lint; commit Task 4.

### Task 5: Web geolocation permission dialog parity

**Files:**
- Create: `apps/web/src/lib/permissions.ts` or reuse localStorage helper
- Create: `apps/web/src/components/GeoPermissionDialog.tsx`
- Modify: `apps/web/src/hooks/useGeolocation.ts` (expose error code if needed)
- Modify: `apps/web/src/routes/MapPage.tsx`
- Modify: `apps/web/src/styles/map.css`
- Test: `apps/web/src/routes/GeoPermissionDialog.test.ts`

**Interfaces:**
- `GeoPermissionDialogProps`: `{ open: boolean; onRetry(): void; onClose(): void }`
- `MapPage` shows it on first visit or denied/unavailable geolocation, with Retry calling `locate()` and close persisting the seen flag.

- [ ] Write failing web tests for first-visit localStorage seen flag, denied geolocation open state, Retry invoking `locate()`, close persisting seen flag, localized reason copy, and no Android settings button on web.
- [ ] Implement `GeoPermissionDialog` using existing `Sheet`/dialog styling and add a retry action; update `useGeolocation` to expose whether the failure was permission denial (`errorCode` or equivalent) without breaking existing error text.
- [ ] Adjust MapPage auto-locate ordering so first visit explains location while subsequent visits auto-locate as before; denied permission shows the dialog with Retry.
- [ ] Run web tests, typecheck, lint, build; commit Task 5.

### Task 6: Design log, full verification, Android APK device test

**Files:**
- Modify: `docs/design.md` decision log
- Build/verify: Android release APK via `android` agent

- [ ] Add a `docs/design.md` §21 decision row documenting first-launch permissions onboarding, optional per-permission grants, settings fallback, contextual camera re-prompt, and web parity.
- [ ] Run mobile and web test suites, typechecks, lints, web build, and `git diff --check`.
- [ ] Prebuild Android after app config change, reapply any known `MainActivity.kt` compatibility patch if needed, build release APK.
- [ ] On the USB-connected test phone, verify with `android` agent:
  - Fresh install/first launch shows the permissions dialog with Location, Notifications, Camera reasons and actions.
  - `Not now` closes it and app remains usable; tips follow afterward.
  - Grant flow updates row to Granted; deny/block flow shows `Open settings` and returns refreshed after settings.
  - Visit camera photo upload with missing camera permission opens the dialog focused on Camera; after granting, capture works.
  - Clean up any test proxy/location/settings changes.
- [ ] Commit final docs/test adjustments, push branch, check open PRs, open PR, wait green checks, merge, delete branch.
