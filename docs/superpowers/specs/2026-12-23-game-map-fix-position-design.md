# Game Map Fix Position Design

## Intent and why

Admins already can fix a published POI position from the POI sheet, but the Fix position button leaves the game map for the admin page. The admin then picks a new point on a small embedded map. This design keeps the admin on the game map, where the POI context is already visible, and adds fullscreen support to the admin map surfaces used to correct positions.

## Goals

- The admin fix-position map and the staging review map expose a fullscreen control.
- Clicking Fix position in the admin POI sheet enters a pin-placement mode on the game map.
- Clicking the game map moves a new-pin marker; Save calls the existing published-POI move endpoint; Cancel leaves the POI unchanged.
- Game map fix position is the only path offered from the POI sheet.

## Non-goals

- No new backend endpoint or schema change.
- No change to staging review workflow beyond the fullscreen control.
- No removal of the manual move-pin section on the admin page.
- No new fullscreen control for the main game map.

## Constraints

- Czechia-only v1, hobby scale.
- Use existing `patchPoi` client and `PATCH /admin/pois/{id}` behavior.
- Keep existing i18n dictionaries in Czech and English.
- Keep changes in one small web slice.

## Approaches considered

1. Inline pin-placement mode on the game map, reusing `MapView` and `patchPoi` (chosen). It keeps map context, avoids navigation, and needs no backend change.
2. Navigate to the admin page and add fullscreen there only. This is smaller, but does not satisfy the request to place the pin from the game map.
3. Reuse `AdminMovePinMap` inside a modal over the game map. This would add a second MapLibre instance and still hide the game map context.

## Decisions

- Add `maplibregl.FullscreenControl` to `AdminMovePinMap` and `AdminReviewMap`.
- Replace the POI sheet Fix position link with an admin-only button wired to the game map.
- On entering fix mode, hide the POI sheet and show a map bar with hint, draft coordinates, Save and Cancel.
- Keep the original POI marker and show an amber target marker. Save is disabled until the target moves from the original position.
- Save calls `patchPoi`, updates the selected POI locally, invalidates POI queries, exits fix mode, and shows a status message.
- Cancel exits fix mode without changing the POI and restores the POI sheet.
- The existing admin page move-pin section remains for manual ID and coordinate correction.

## What is left to the builder

- Exact component prop names and helper split.
- Test structure and file names.
- Responsive CSS values for the fix-position bar.
