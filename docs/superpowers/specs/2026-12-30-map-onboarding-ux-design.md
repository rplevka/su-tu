# Map UX, auto-locate, and onboarding tips design

## Intent

Bring web and mobile map experience to parity: add web two-finger distance measurement, fix the web compass icon as a north-up/heading-up toggle, automatically locate users on map startup, and teach features with a dismissible startup tips dialog.

## Decisions

- **Web distance measure:** two-finger hold/tap on the web MapLibre map shows endpoint dots, line, and formatted distance; fades after 3 seconds; pinch and rotate are locked while measuring. Matches mobile behavior.
- **Rotation toggle:** web MapLibre's top-right compass icon under zoom controls toggles `rotateMap`: active = live heading-up tracking, tapping it locks north-up; tapping again re-enables live heading-up and requests compass permission. The existing bottom-right rotate control stays synced. This matches standard map-compass behavior and fixes the current bug where native compass resets to north but heading updates immediately rotate it back.
- **Auto-locate:** both web and mobile request location once when the map starts. On success show the blue user pin and center the map once on the user without entering live follow mode. On denial/unavailable show the normal location hint and wait for the locate button; do not loop prompts.
- **Startup tips:** both clients show a localized scrollable tips dialog on map startup covering locate/follow, compass rotation toggle, two-finger distance measure, navigation to confluence river-spring links, and visit collection/review/photos/offline sync. Checkbox "Do not show tips on startup" suppresses future startup dialogs.
- **Preference storage:** users table gets `preferences` JSONB (default `{}`), exposed by `GET /me` and updated via `PATCH /me/preferences` with `show_tips_on_startup`. Signed-in users sync to account; guests use local storage/SecureStore fallback. Profile preferences in both clients exposes "Show tips on startup" to re-enable.

## Non-goals

- No offline map tiles, no mouse-based measuring requirement, no redesign of map providers, no global user settings API beyond validated preference keys.

## Delivery

Split into three reviewed PRs: (1) user preferences API + clients, (2) map measurement/compass/auto-locate, (3) startup tips dialog and profile preference UI.
