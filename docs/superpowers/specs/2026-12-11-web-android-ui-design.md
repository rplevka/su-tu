# Web UI Port to Android Visual Language

Date: 2026-12-11
Status: draft for approval

## Intent

The web app still uses the old placeholder shell: permanent header, filter bar,
map/list toggle, old pill buttons, and a text marker for confluences. The
Android client already has the intended product look: full-bleed map, floating
controls, brand badges, and a bottom sheet.

This project ports that visual language to the entire web app: map, POI detail,
filters, settings, list, profile, auth, About, and admin. It also makes the
layout responsive so phones get a good touch-first experience, not a shrunken
desktop page.

## Goals

- Full-bleed map with floating filter and settings controls.
- Floating locate and list controls.
- Brand SVG badges for both confluence and spring markers.
- Shared icon path set across web and mobile.
- Bottom sheet POI detail on phone, tablet, and desktop.
- Filter and settings sheets instead of permanent bars.
- Data-driven category chips and marker badges, with a generic fallback.
- Responsive list, profile, auth, About, and admin.
- Dynamic phone layout with safe-area support and touch targets.
- Keep current behavior, routes, API calls, and test ids where possible.
- No new runtime dependencies.

## Non-goals

- No new product features.
- No API or database changes.
- No reports flow and no report button in the POI sheet.
- No Rules page. It lands with the gamification slice.
- No dark mode in this slice.
- No map provider change.
- No offline web support.
- No native app changes beyond sharing icon path data.
- No new state management library.
- No component library dependency.

## Approaches

1. Shared design tokens plus shared SVG icon path data, then rebuild each web
   screen around the Android shell. Chosen. Produces the intended look and
   keeps one icon language across clients.
2. Reskin the existing web layout with new colors and icons. Lower risk but
   keeps the old header, filter bar, and toggle. Does not satisfy the request.
3. Adopt a third-party component library and theme it. More dependencies,
   heavier bundle, and still needs a custom map shell. Rejected.

## Current state

Web routes: `/` map, `/profile`, `/about`, `/admin`. The map page renders a
header, `FilterBar`, a map/list toggle, a map wrapper with a bottom sheet, and
a footer with a technical API note. The profile page is a scroll of old cards
and forms. Admin is one long page of bordered sections.

Mobile reference: full-bleed Leaflet map, top-left funnel, top-right gear,
bottom-right locate and list, brand badge markers, bottom sheet POI detail,
and a profile screen with the same colors and control shapes.

## Design tokens

Use CSS custom properties on `:root`.

Colors:

- primary `#1e40af`
- primary strong `#1e3a8a`
- ink `#0f172a`
- body `#334155`
- muted `#64748b`
- line `#e2e8f0`
- surface `#ffffff`
- surface muted `#f8fafc`
- surface raised `#f1f5f9`
- brand field `#bfe3f2`
- brand water `#0b3352`
- success `#16a34a`
- warning `#f59e0b`
- danger `#b91c1c`

Radii: `8px`, `10px`, `14px`, `24px`, `999px`.

Shadows:

- control: `0 2px 8px rgba(15,23,42,0.18)`
- sheet: `0 -8px 30px rgba(15,23,42,0.18)`
- focus ring: `0 0 0 3px rgba(30,64,175,0.25)`

Typography: system UI stack, sizes `11`, `12`, `13`, `14`, `15`, `18`, `22`,
`28`. Headings weight 700 or 800.

Controls: minimum 44 by 44 px touch target, 22 px icon, white background,
round or 14 px radius, primary button filled blue with white text.

## Icon system

Create `packages/shared/src/icons.ts` with:

- `IconName` union.
- `ICON_PATHS: Record<IconName, string>` Material-style 24 by 24 path data.
- Icons: funnel, gear, search, locate, list, user, arrow-left, close, plus,
  minus, check, chevron-right, share, copy, external, edit, camera, trash,
  map.

Web renders them through `apps/web/src/components/Icon.tsx`:

```tsx
type IconProps = {
  name: IconName;
  size?: number;
  color?: string;
  className?: string;
};
```

Mobile `MapIcons.tsx` keeps its React Native SVG renderer but reads the same
path data for funnel and gear. No visual drift.

Brand badges use the existing SVGs. Web gets
`apps/web/src/assets/soutokLogo.ts` from `brand/soutok-logo.svg`, matching the
existing spring asset. Both known category markers use badges. The text `≋`
marker is removed.

Category chips and marker badges are data-driven. Use the existing categories
query and the enabled categories from the API. Each category gets its label
from `name` or `name_en`, its color from the category record, and an optional
brand badge from a slug map:

- `soutok`: confluence logo
- `pramen`: spring logo
- any other slug: generic circular marker in the category color with the first
  letter of the category name

Adding a category row must not require a web release.

## Responsive system

Breakpoints:

- phone: `max-width: 640px`
- tablet: `641px` to `1024px`
- desktop: `min-width: 1025px`

Global rules:

- Use `100dvh` for full-height screens.
- Use `env(safe-area-inset-*)` for floating controls and sheets.
- No horizontal scroll.
- Touch targets at least 44 px.
- Floating controls 12 px from edges on phone, 16 px on desktop.
- Filter and settings become full-width bottom sheets on phone, max 420 px
  bottom sheets on tablet and desktop.
- The POI sheet is full-width on phone, max 680 px centered on tablet and
  desktop.
- When the POI sheet is open, move or hide bottom-right map controls so they
  do not overlap.
- Respect `prefers-reduced-motion` for sheet animations.

## Map shell

Remove the permanent header, filter bar, view toggle, and footer from the map
route.

Top-left:

- Floating filter button with funnel icon.
- Small dot when any filter is active.

Top-right:

- Floating settings button with gear icon.
- Opens settings sheet.

Bottom-right:

- Locate button with locate icon.
- List button with list icon.
- Locate button above list on phones, side by side on desktop if space allows.

Map:

- Full viewport behind controls.
- Cluster markers: circular dark blue with count.
- POI markers: circular brand badge, 40 px, white ring and shadow.
- Selected marker: amber ring.
- Collected marker: muted or green check badge.
- Attribution: small translucent text bottom-left.

Loading, error, accuracy, and cluster hints become small floating pills above
the sheet or under the top controls.

## Filter sheet

Bottom sheet or desktop popover containing:

- Category chips generated from enabled categories, with all as the first chip.
- Collected filter: all, collected, not collected.
- Search input with search icon.
- Visible count and total count.
- Active-filter dot state.

Apply is instant. Close button and backdrop click. Escape closes.

## Settings sheet

- Language toggle.
- Units if present in web state.
- Profile link or login action.
- About link.
- Admin link when the user role is admin.
- App version and brand mark.

## POI bottom sheet

Keep current content and behavior, restyled:

- Drag handle and close button.
- Category chip with brand color.
- Name, description.
- Visit status, source, coordinates, distance.
- Collect button as the primary full-width action.
- Secondary icon buttons: copy coordinates, open in Mapy.cz, share.
- Metadata disclosure.
- Accuracy and radius hint.
- Expand and collapse between peek and tall states. On phone, the sheet can
  be dragged or tapped to expand. On desktop, the same sheet is centered with
  max width 680 px.

The sheet uses one component for all breakpoints. No right-side panel.

## List view

Replace the old toggle with a list control.

- Phone: full-screen overlay with a back button, search and filters in a
  compact top bar, and the same POI rows.
- Tablet and desktop: left overlay panel, max width 420 px, map remains
  visible.
- Rows use the same cards: name, category, distance, collected badge.
- Selecting a row opens the POI sheet.

## Profile and auth

- Full-screen scroll on phone, centered max-width 720 px on desktop.
- Back to map control.
- Avatar with fallback initial, display name, edit action, email.
- Stats cards: total collected, completion, per-category progress.
- History cards with undo.
- Account actions: export, delete, logout.
- Login and register forms use the same inputs and buttons, not old pills.
- Keep all existing test ids and flows.

## About

- About becomes a proper card page with brand mark, attribution, API docs link,
  health link, and app description.
- On phone, the page is single-column with 16 px page padding.

## Admin

Admin keeps its desktop-first layout but uses the same tokens and controls.

- Sticky top bar with brand, title, back to map, language.
- Max width 1200 px.
- Sections as cards: staging, move pin, hide or restore, ingest, category
  config.
- Two-column card grid on desktop, one column on phone.
- Forms stack on phone, inline on desktop.
- Buttons use icon plus label where useful.
- Tables and lists scroll horizontally on narrow screens instead of breaking.
- All existing test ids and actions stay.

## File structure

Create:

- `packages/shared/src/icons.ts`
- `apps/web/src/components/Icon.tsx`
- `apps/web/src/components/AppShell.tsx` or per-route shells
- `apps/web/src/components/FloatingControl.tsx`
- `apps/web/src/components/Sheet.tsx`
- `apps/web/src/lib/markerBadge.ts`
- `apps/web/src/assets/soutokLogo.ts`
- `apps/web/src/styles/tokens.css`
- `apps/web/src/styles/shell.css`
- `apps/web/src/styles/map.css`
- `apps/web/src/styles/profile.css`
- `apps/web/src/styles/admin.css`
- `apps/web/src/main.tsx`

Modify:

- `apps/web/src/index.css` to remove dead old shell rules at the end.
- `apps/web/src/routes/MapPage.tsx`
- `apps/web/src/routes/ProfilePage.tsx`
- `apps/web/src/routes/AdminPage.tsx`
- `apps/web/src/App.tsx`
- `apps/web/src/components/MapView.tsx`
- `apps/web/src/components/BottomSheet.tsx`
- `apps/web/src/components/FilterBar.tsx` or replace with sheet content
- `apps/mobile/src/components/MapIcons.tsx` to use shared paths.

## Testing

- Rewrite source-assertion tests that encode the old shell, including
  `MapList.test.ts`, `BottomSheet` tests, and `FilterBar` references. Keep the
  behavior coverage and reuse test ids where the control still exists.
- Existing route and API behavior tests keep passing.
- Add source and behavior tests for the shared icon set, floating controls,
  filter and settings sheets, and responsive class hooks.
- Add tests for marker badge selection by category, including the generic
  fallback.
- Add tests for sheet expand and collapse.
- Run web tests, typecheck, build.
- Run mobile tests and typecheck because `MapIcons` now consumes shared paths.
- Manual screenshots with Playwright at 390x844 and 1440x900 for map, sheet,
  list, profile, About, and admin. Check no overlap and no horizontal scroll.

## Rollout

1. Tokens, icons, brand assets, shared primitives.
2. Map shell and markers.
3. Filter, settings, list, and POI sheet.
4. Profile and auth.
5. About.
6. Admin.
7. Full verification and screenshots.

Each step is independently shippable and keeps the app usable.
