# Permissions Onboarding Design

## Intent

Help new users understand and manage the permissions the app can use without blocking them. Show a first-launch permissions dialog with a plain reason for each permission, let users grant any subset, and bring the dialog back when a feature needs a missing permission.

## Goals

- Automatically open the permissions dialog on first launch, before startup tips.
- List Location, Notifications, and Camera with a localized title, reason, status, and individual action.
- Allow users to skip individual permissions or dismiss the whole dialog; never block the app.
- Trigger Android runtime permission prompts from each row while Android still allows asking.
- Show an `Open settings` action for a denied/blocked permission and open the app's system settings page.
- Re-check permissions when the app returns to foreground and refresh rows or close when satisfied.
- Include Camera as optional; if skipped or denied, open the same dialog focused on Camera when the user starts camera photo upload for a visit.
- Add a Camera option to visit photo upload using `expo-image-picker` camera capture, gated by camera permission.
- Add equivalent web geolocation-permission guidance with a browser retry request instead of an Android settings button.

## Non-Goals

- Do not require every permission to use the app.
- Do not repeatedly auto-open the dialog for missing Camera permission.
- Do not build a native per-permission settings deep-link module; app settings page is the supported fallback.
- Do not add background location, microphone, or other unused permissions.

## Approaches Considered

1. **Expo permission APIs + custom modal + `Linking.openSettings()` (chosen).** Uses existing Expo modules, works on Android/iOS, opens the app's system settings page when a permission is permanently denied. Lower native maintenance and reliable across OEMs.
2. **Custom Android native module for per-permission settings pages.** Opens a more specific settings screen but is brittle across Samsung/Android versions and adds native code for a small UX gain.

## Design

### Mobile permissions dialog

- Add a reusable `PermissionsDialog` component matching the existing startup tips / changelog modal style.
- Each row shows permission name, localized reason, status (`Granted`, `Not granted`, `Blocked`), and action:
  - While `canAskAgain` is true: `Grant` calls the relevant runtime permission request API.
  - When denied/blocked (`canAskAgain` false or unavailable): `Open settings` calls `Linking.openSettings()` to open the app's system settings page.
- Buttons are 44 px minimum touch targets; test IDs cover dialog, row, action, and close controls.
- A bottom action closes/skips the dialog (`Not now`). The app remains usable.
- If a specific permission is requested contextually (Camera during visit photo upload, Location when locating without permission), open the dialog focused on that row and scroll it into view.

### Startup and re-check behavior

- Persist `permissions_onboarding_seen_v1` locally (SecureStore on mobile, localStorage helper on web) so first launch shows the full onboarding dialog even when all permissions are already granted.
- On later launches, auto-open the dialog if a required permission (Location or Notifications) is missing; do not auto-open for missing Camera alone.
- Defer the existing auto-locate call until permission onboarding is dismissed/closed. If Location is skipped, do not trigger a raw system location prompt at startup; the map stays usable and the dialog returns when locating is attempted.
- Listen to `AppState` active transitions, re-query permission statuses, update rows, and close the dialog automatically when all relevant permissions are granted or no missing required permission remains.

### Camera on visit photos

- Enable camera usage in the Expo image picker config and add localized permission copy/descriptions.
- Add a Camera action beside Add photos in the visit review photo section. Tapping it checks camera permission first:
  - If granted: launch camera capture and process/resize the photo like library photos.
  - If missing/denied: open `PermissionsDialog` focused on Camera. If the system can still ask, its Grant button requests camera permission; once granted, camera capture can be retried.
- Camera is not required for first launch and does not trigger startup auto-open by itself.

### Web parity

- Add a localized geolocation permission dialog on the map when browser geolocation is denied/unavailable.
- It explains why location is needed and offers a Retry action that calls `locate()` again (triggering browser permission/prompt where allowed) and a close action. Browsers cannot open a shared system settings page, so no settings button is shown.
- Reuse the same first-launch seen flag in localStorage; show the dialog on first visit or when geolocation is denied/missing.

## Permission Matrix

| Permission | Mobile source | Startup auto-open if missing | Contextual trigger |
|---|---|---|---|
| Location | `expo-location` foreground permission | Yes | Locate action / auto-locate after dialog closes |
| Notifications | `expo-location` notification permission helpers (foreground navigation session) | Yes | Starting in-app navigation |
| Camera | `expo-image-picker` camera permission | No | Visit camera photo upload |
| Photos | System photo picker (no runtime permission on current Android) | No | Profile/visit photo library picker |

## Testing

- Unit/source tests for permission dialog rows, status mapping, context focus, first-launch flag, URL/open-settings fallback, camera capture gating, auto-locate deferral, and web geolocation dialog.
- Mobile and web test suites, typecheck, lint, web build.
- Build Android release APK and verify on the USB-connected test phone:
  - First launch shows the dialog with permission reasons and actions.
  - Grant/skip paths work; returning from app settings refreshes status.
  - Camera photo upload prompts/highlights Camera when missing and captures after grant.
  - Existing tips/map flows still work without blocking.
