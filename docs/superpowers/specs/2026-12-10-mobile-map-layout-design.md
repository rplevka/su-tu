# Mobile map-first layout

Date: 2026-12-10
Status: draft for approval

## Intent

Make the map the whole screen, with controls that appear only when needed.
A tapped POI opens a bottom sheet with the visit action, live guidance, and
handoff to a navigation app. This replaces the current permanent tab bar and
filter header.

## Goals

- Full-bleed map with no persistent tab bar or filter header.
- One-tap access to filters, settings, locate, and the POI list.
- POI details in a draggable bottom sheet.
- Live compass and distance to the selected POI.
- Navigate to the POI through the phone's default navigation app.
- Keep collect, offline queue, login, profile, stats, and visit history.

## Non-goals

- No route line, turn-by-turn guidance, or ETA.
- No offline map tiles.
- No new map provider. Leaflet plus OSM stays.
- No new native bottom-sheet or animation library.
- No iOS-specific navigation scheme in this slice.

## Approaches considered

1. Full-screen map, corner controls, no tabs, details in a bottom sheet.
   Maximum map space and matches the request. Chosen.
2. Keep bottom tabs for Map, List, Profile, with filters and settings as
   overlays. Less map space and a smaller change, but does not match the
   full-screen intent.
3. Put List and Profile inside the settings sheet. Cleanest map, but makes
   two common screens take two taps.

## Chosen layout

```
+----------------------------------+
| [filter]                  [gear] |
|                                  |
|              MAP                 |
|                                  |
|                         [locate] |
|                         [list]   |
|  +----------------------------+  |
|  | Soutok ...         120 m   |  |
|  | [Collect] [Navigate] [compass] |
|  | drag up: description, coords  |
|  +----------------------------+  |
+----------------------------------+
```

- Top-left: filter funnel. Shows a dot when any filter is active.
- Top-right: gear. Opens settings.
- Bottom-right: locate button above a list button.
- Map keeps its current Leaflet/OSM WebView and marker clustering.
- The map stays mounted when List or Profile opens. Those screens are
  full-screen overlays with a back button, so returning does not reload the
  map or lose its position.

## Filter sheet

Opened by the funnel. Slides from the top or bottom, one scrollable panel.

- Search field, focused on open.
- Category chips including All.
- Collected segmented control: All, Collected, Not collected.
- Result count and a Clear action.
- Changes apply live to map and list. Done closes the sheet.

Existing state and pure filter helpers stay in `App.tsx`. Only the placement
changes.

## Settings sheet

Opened by the gear.

- Language: CS / EN. Same persistence as today.
- Profile row: opens the existing profile screen with a back button.
- Account state: logged in or logged out, with login entry inside profile.
- Attribution and app version.
- No map provider switch in this slice.

## POI bottom sheet

Opened by tapping a marker. Closes on map tap, close button, or swipe down.

Peek state:
- Name, category, collected badge.
- Straight-line distance from the current fix.
- Primary action: Collect, using the existing offline-safe flow.
- Secondary: Navigate.
- Compass toggle.

Expanded state:
- Description, coordinates, GPS accuracy, visit state.
- Existing collect status and errors.
- Drag handle with three snap points: peek, half, full.

Selected marker gets a visible highlight in Leaflet.

## Compass mode

- Starts only while the sheet is open and compass mode is on.
- Uses `watchPositionAsync` with high accuracy and a 2 s interval, plus
  `watchHeadingAsync`.
- Shows a rotating arrow toward the POI, bearing in degrees, and live
  distance. Updates are throttled to about 5 Hz.
- Bearing uses the standard initial-bearing formula. Distance uses the
  shared haversine helper.
- Stops both watchers when the sheet closes, the user leaves compass mode,
  or the app backgrounds.
- No extra permission beyond foreground location.

## Navigate

- Build a `geo:` URL with the POI coordinates and encoded name.
- Open it with `Linking.openURL`.
- Android shows its chooser. If the user sets a default navigation app, that
  app handles it. No in-app app picker is stored.
- If no handler exists, show an inline error in the sheet.

## State changes

- Remove `activeTab`. Add `overlay: "list" | "profile" | null`.
- Add `filterOpen`, `settingsOpen`, `sheetExpanded`, `compassOn`.
- Keep `activeCategory`, `search`, `collectedFilter`, `selected`, and all
  visit and auth state unchanged.
- Keep `selected` when the filter sheet changes results only if the POI is
  still visible; otherwise clear it.

## Components

- `MapScreen`: map, corner controls, bottom sheet host.
- `FilterSheet`: search, category, collected filter, count.
- `SettingsSheet`: language, profile entry, attribution.
- `PoiSheet`: details, collect, compass, navigate.
- `CompassView`: arrow, bearing, distance.
- `lib/guidance.ts`: bearing, relative angle, geo URL, distance formatting.
- `hooks/usePoiGuidance.ts`: position and heading watchers with cleanup.

Use React Native `Animated` and `PanResponder` for the sheet. No new
dependencies.

## Accessibility and tests

- Every icon button has a label and a testID.
- Keep existing testIDs where the control survives: `filter-all`,
  `filter-collected`, `filter-not-collected`, `filter-count`,
  `search-input`, `collect-button`, `locate-button`, `map-view`,
  `poi-detail`, `lang-cs`, `lang-en`.
- Replace `tab-map`, `tab-list`, `tab-profile` tests with `open-list`,
  `open-profile`, and `back` assertions.
- Unit tests for bearing, relative angle, geo URL, and distance formatting.
- Source tests updated for the new layout.
- Manual checklist: sheet drag, compass arrow, navigate chooser, collect
  offline, map keeps position after list and profile.

## Risks

- Compass heading on Android can be noisy. Smooth relative angle and show
  a calibration hint when accuracy is low.
- `geo:` may open a browser if no map app handles it. Detect the failure and
  show an inline message.
- Keeping the map mounted under overlays costs memory but preserves state.
- OSM tile usage policy: keep attribution visible.

## Approval

Approve this design to start the implementation plan. Open questions:
- Should the compass show as a strip inside the sheet, or as a floating
  overlay on the map while the sheet is expanded? Proposed: inside the sheet.
