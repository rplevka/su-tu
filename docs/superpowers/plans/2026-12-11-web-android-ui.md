# Web UI Port Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the old web shell with the Android visual language: full-bleed map, floating controls, brand badges, shared icons, bottom sheets, and responsive phone, tablet, and desktop layouts.

**Architecture:** Add shared icon path data and web design tokens first, then rebuild the map shell and sheets, then profile, About, and admin. Keep existing API calls, routes, and behavior. Rewrite source-assertion tests that encode the old shell. No new runtime dependencies.

**Tech Stack:** React 18, Vite, TypeScript, React Router, MapLibre GL, Vitest, React Native SVG for mobile icon parity.

**Spec:** `docs/superpowers/specs/2026-12-11-web-android-ui-design.md`

## Global Constraints

- Never use em dashes in code, comments, docs, commits, or UI copy.
- No new runtime dependencies.
- No API changes.
- No reports flow and no report button.
- No Rules page in this slice.
- Categories and marker badges are data-driven. Unknown categories get a generic fallback.
- Keep existing routes: `/`, `/profile`, `/about`, `/admin`.
- Keep existing API calls and behavior.
- Phone breakpoint is `max-width: 640px`, tablet `641px` to `1024px`, desktop `min-width: 1025px`.
- Minimum touch target is 44 by 44 px.
- Use `100dvh` and safe-area insets.
- Both Czech and English i18n keys for new labels.
- Existing behavior tests must pass. Source-assertion tests for the old shell are rewritten.

## Review Focus

- Phone at 390 by 844: floating controls, sheet, and safe-area insets must not overlap, and the page must not scroll horizontally.
- Unknown category: filter chip and marker fallback must render without crashing or disappearing.
- POI sheet expanded and collapsed: content scrolls, actions stay reachable, and map controls do not overlap the sheet.
- Marker states: confluence and spring badges load, selected and collected states are still visible.
- Admin on phone: cards and forms stack, and only intentional wide tables scroll horizontally.

---

### Task 1: Tokens, shared icons, brand assets, and basic web primitives

**Files:**
- Create: `packages/shared/src/icons.ts`
- Modify: `packages/shared/src/index.ts`
- Create: `packages/shared/src/icons.test.ts`
- Create: `apps/web/src/components/Icon.tsx`
- Create: `apps/web/src/components/Icon.test.tsx`
- Create: `apps/web/src/assets/soutokLogo.ts`
- Create: `apps/web/src/styles/tokens.css`
- Create: `apps/web/src/styles/base.css`
- Modify: `apps/web/src/main.tsx`
- Modify: `apps/mobile/src/components/MapIcons.tsx`

**Interfaces:**
- Produces: `IconName`, `ICON_NAMES`, `ICON_PATHS` in `@su-tu/shared`.
- Produces: `Icon({ name, size, color, className })` in `apps/web/src/components/Icon.tsx`.
- Produces: `SOUTOK_LOGO_SVG` in `apps/web/src/assets/soutokLogo.ts`.
- Produces: CSS variables from the spec on `:root`.

- [ ] **Step 1: Write the failing shared icon tests**

```ts
import { describe, expect, it } from "vitest";
import { ICON_NAMES, ICON_PATHS } from "./icons";

describe("shared icons", () => {
  it("has a path for every icon name", () => {
    expect(ICON_NAMES.length).toBeGreaterThan(10);
    for (const name of ICON_NAMES) {
      expect(ICON_PATHS[name].length).toBeGreaterThan(10);
    }
  });
  it("includes the controls used by the map shell", () => {
    for (const name of ["funnel", "gear", "search", "locate", "list", "user", "arrow-left", "close"]) {
      expect(ICON_NAMES).toContain(name as never);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @su-tu/shared test`  
Expected: FAIL because `./icons` does not exist.

- [ ] **Step 3: Implement shared icons and web tokens**

Add `packages/shared/src/icons.ts` with Material-style 24 by 24 path data for:
`funnel`, `gear`, `search`, `locate`, `list`, `user`, `arrow-left`, `close`,
`plus`, `minus`, `check`, `chevron-right`, `share`, `copy`, `external`,
`edit`, `camera`, `trash`, `map`.

Copy the funnel and gear path data from
`apps/mobile/src/components/MapIcons.tsx`. Use Material Icons names for the
rest: `search`, `my_location`, `list`, `person`, `arrow_back`, `close`, `add`,
`remove`, `check`, `chevron_right`, `share`, `content_copy`, `open_in_new`,
`edit`, `photo_camera`, `delete`, `map`.

Update mobile `MapIcons.tsx` to import `ICON_PATHS` and render
`ICON_PATHS.funnel` and `ICON_PATHS.gear`. Keep the exported component names.

Add `SOUTOK_LOGO_SVG` from `brand/soutok-logo.svg` in the same format as
`apps/web/src/assets/soutokSpring.ts`.

Create `tokens.css` with the colors, radii, shadows, and typography from the
spec. Create `base.css` with body reset, focus-visible ring, `.btn` base,
`.input`, `.card`, `.chip`, and `.icon-button` primitives. Import both in
`main.tsx` after `index.css` so the new rules win while the old screen CSS is
still present. Leave the old screen CSS in place until its screen is rebuilt;
delete the dead rules in Task 8.

Web `Icon`:

```tsx
export type IconProps = {
  name: IconName;
  size?: number;
  color?: string;
  className?: string;
};

export function Icon({ name, size = 22, color = "currentColor", className }: IconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path d={ICON_PATHS[name]} fill={color} />
    </svg>
  );
}
```

- [ ] **Step 4: Run tests and typechecks**

Run:

```bash
pnpm --filter @su-tu/shared test
pnpm --filter @su-tu/web test -- src/components/Icon.test.tsx
pnpm --filter @su-tu/web typecheck
pnpm --filter @su-tu/mobile typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/icons.ts packages/shared/src/index.ts packages/shared/src/icons.test.ts apps/web/src/components/Icon.tsx apps/web/src/components/Icon.test.tsx apps/web/src/assets/soutokLogo.ts apps/web/src/styles apps/web/src/main.tsx apps/mobile/src/components/MapIcons.tsx
git commit -m "feat(web): add shared icons and design tokens"
```

---

### Task 2: Floating controls and sheet primitives

**Files:**
- Create: `apps/web/src/components/FloatingControl.tsx`
- Create: `apps/web/src/components/Sheet.tsx`
- Create: `apps/web/src/components/sheetState.ts`
- Create: `apps/web/src/styles/shell.css`
- Create: `apps/web/src/components/Sheet.test.tsx`
- Modify: `apps/web/src/index.css`
- Modify: `apps/web/src/main.tsx`

**Interfaces:**
- Produces: `FloatingControl({ label, icon, onClick, active = false, className, testId })`.
- Produces: `Sheet({ title, open, onClose, side = "bottom", backdrop = true, children, className })`.
- Produces: `nextSheetDetent(current, delta)` returning `"peek" | "tall"`.

- [ ] **Step 1: Write the failing sheet tests**

```tsx
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Sheet } from "./Sheet";
import { nextSheetDetent } from "./sheetState";

describe("Sheet", () => {
  it("renders an accessible dialog when open", () => {
    const html = renderToStaticMarkup(
      <Sheet title="Filters" open onClose={() => undefined}>
        <p>content</p>
      </Sheet>,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain("Filters");
  });
  it("renders nothing when closed", () => {
    expect(renderToStaticMarkup(
      <Sheet title="Filters" open={false} onClose={() => undefined}>
        <p>content</p>
      </Sheet>,
    )).toBe("");
  });
  it("snaps between peek and tall", () => {
    expect(nextSheetDetent("peek", 120)).toBe("tall");
    expect(nextSheetDetent("tall", -120)).toBe("peek");
    expect(nextSheetDetent("peek", 20)).toBe("peek");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @su-tu/web test -- src/components/Sheet.test.tsx`  
Expected: FAIL because the components are missing.

- [ ] **Step 3: Implement FloatingControl, Sheet, and detent helper**

`FloatingControl` renders a button with `aria-label`, `title`, an `Icon`, and
an optional active dot. It uses class `floating-control` and supports
`data-testid`.

`Sheet` renders a fixed overlay with a backdrop and a panel. It closes on
backdrop click and Escape. The panel uses `role="dialog"` and
`aria-modal="true"`. `side="bottom"` uses the bottom sheet classes,
`side="left"` uses the left panel classes. It does not use a portal.
`backdrop={false}` keeps the overlay transparent and click-through outside
the panel; the POI sheet uses that mode.

Import `tokens.css`, `base.css`, and `shell.css` in `main.tsx` after
`index.css` so the new rules win while the old screen CSS is still present.

`sheetState.ts` exports:

```ts
export type SheetDetent = "peek" | "tall";
export function nextSheetDetent(current: SheetDetent, deltaY: number): SheetDetent;
```

Threshold is 80 px. Positive drag expands, negative drag collapses.

`shell.css` contains the overlay, backdrop, bottom sheet, left panel, floating
control, safe-area, and reduced-motion rules.

- [ ] **Step 4: Run tests and typecheck**

Run:

```bash
pnpm --filter @su-tu/web test -- src/components/Sheet.test.tsx
pnpm --filter @su-tu/web typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/FloatingControl.tsx apps/web/src/components/Sheet.tsx apps/web/src/components/sheetState.ts apps/web/src/components/Sheet.test.tsx apps/web/src/styles/shell.css apps/web/src/index.css apps/web/src/main.tsx
git commit -m "feat(web): add floating controls and sheet primitives"
```

---

### Task 3: Map shell, data-driven filters, settings, and list

**Files:**
- Create: `apps/web/src/components/FilterSheet.tsx`
- Create: `apps/web/src/components/SettingsSheet.tsx`
- Create: `apps/web/src/components/ListPanel.tsx`
- Delete: `apps/web/src/components/FilterBar.tsx`
- Create: `apps/web/src/lib/markerBadge.ts`
- Create: `apps/web/src/lib/markerBadge.test.ts`
- Create: `apps/web/src/styles/map.css`
- Modify: `apps/web/src/routes/MapPage.tsx`
- Modify: `apps/web/src/components/MapView.tsx`
- Create: `apps/web/src/routes/MapShell.test.ts`
- Modify: `apps/web/src/routes/MapList.test.ts`

**Interfaces:**
- Produces: `FilterSheet({ open, onClose, categories, category, collected, search, total, visibleCount, isAuthed, onCategoryChange, onCollectedChange, onSearchChange })`.
- Produces: `SettingsSheet({ open, onClose, authed, isAdmin, locale, onLocaleChange })`.
- Produces: `ListPanel({ pois, visitedIds, userPos, onSelect, onClose })`.
- Produces: `markerBadge(categorySlug: string, categoryColor: string): { html: string; className: string; background: string }`.
- Modifies: `MapView` props add `categoryColors: Record<string, string>`.

- [ ] **Step 1: Write the failing map shell and badge tests**

```ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { markerBadge } from "../lib/markerBadge";

const here = path.dirname(fileURLToPath(import.meta.url));
const page = fs.readFileSync(path.join(here, "MapPage.tsx"), "utf8");
const mapView = fs.readFileSync(path.join(here, "..", "components", "MapView.tsx"), "utf8");

describe("map shell", () => {
  it("uses floating filter and settings controls", () => {
    expect(page).toContain("open-filters");
    expect(page).toContain("open-settings");
    expect(page).toContain("FloatingControl");
    expect(page).not.toContain("filter-bar");
    expect(page).not.toContain("view-toggle");
  });
  it("keeps marker selected and collected states", () => {
    expect(mapView).toContain("selected");
    expect(mapView).toContain("collected");
  });
  it("uses data-driven category chips", () => {
    expect(page).toContain("categories");
    expect(page).toContain("FilterSheet");
  });
});

describe("markerBadge", () => {
  it("returns brand badges for known categories", () => {
    expect(markerBadge("soutok", "#1e40af").html).toContain("<svg");
    expect(markerBadge("pramen", "#1e40af").html).toContain("<svg");
  });
  it("returns a generic fallback for unknown categories", () => {
    const badge = markerBadge("rozhledna", "#0f766e");
    expect(badge.html).toContain("R");
    expect(badge.className).toContain("generic");
    expect(badge.background).toBe("#0f766e");
  });
});

it("has phone-safe shell CSS", () => {
  const css = fs.readFileSync(path.join(here, "..", "styles", "map.css"), "utf8");
  expect(css).toContain("@media (max-width: 640px)");
  expect(css).toContain("env(safe-area-inset");
  expect(css).toContain("100dvh");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @su-tu/web test -- src/routes/MapShell.test.ts src/lib/markerBadge.test.ts`  
Expected: FAIL because the new shell and helper are missing.

- [ ] **Step 3: Implement the map shell and data-driven filters**

Use the existing `useCategories` hook. Build chips from enabled categories,
with an "all" chip first. Labels use `name_en` for English and `name`
otherwise. Unknown category slugs still get a chip and a marker fallback.

`MapPage` removes the header, `FilterBar`, view toggle, and footer. Import
`../styles/map.css`. It renders:

- `MapView` full viewport.
- Top-left `FloatingControl` with `funnel`, test id `open-filters`, active dot
  when any filter is active.
- Top-right `FloatingControl` with `gear`, test id `open-settings`.
- Bottom-right locate and list `FloatingControl`s, test ids `locate-btn` and
  `open-list`.
- `FilterSheet`, `SettingsSheet`, and `ListPanel`.
- POI bottom sheet.

Keep URL params for category, collected, search, and poi. Keep the same filter
and sorting behavior. List mode is now controlled by `listOpen`.

`markerBadge`:

- `soutok`: `SOUTOK_LOGO_SVG`, class `brand-badge`
- `pramen`: `SOUTOK_SPRING_SVG`, class `brand-badge`
- other: escaped first letter, background category color, class
  `brand-badge brand-badge--generic`

`MapView` uses `markerBadge` for POI markers. Build `categoryColors` in
`MapPage` from the categories query and pass it to `MapView`; fall back to
`#1e40af` for unknown slugs. Remove the `≋` and bullet markers. Keep cluster
markers, selected ring, collected styling, and map controls. Keep the tile
attribution visible as a small overlay with test id `tiles-attribution`.

- [ ] **Step 4: Run tests and typecheck**

Run:

```bash
pnpm --filter @su-tu/web test -- src/routes/MapShell.test.ts src/lib/markerBadge.test.ts
pnpm --filter @su-tu/web typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/FilterSheet.tsx apps/web/src/components/SettingsSheet.tsx apps/web/src/components/ListPanel.tsx apps/web/src/lib/markerBadge.ts apps/web/src/lib/markerBadge.test.ts apps/web/src/styles/map.css apps/web/src/routes/MapPage.tsx apps/web/src/components/MapView.tsx apps/web/src/routes/MapShell.test.ts apps/web/src/routes/MapList.test.ts
git rm apps/web/src/components/FilterBar.tsx
git commit -m "feat(web): rebuild map shell with floating controls"
```

---

### Task 4: POI bottom sheet redesign

**Files:**
- Modify: `apps/web/src/components/BottomSheet.tsx`
- Create: `apps/web/src/components/BottomSheet.test.tsx`
- Modify: `apps/web/src/components/BottomSheetAntiCheat.test.ts`
- Modify: `apps/web/src/components/BottomSheetOffline.test.ts`
- Modify: `apps/web/src/styles/map.css`

**Interfaces:**
- Consumes: `Sheet`, `Icon`, and `nextSheetDetent`.
- Produces: POI sheet with test ids `bottom-sheet`, `collect-btn`,
  `sheet-expand`, `sheet-collapse`, and existing action test ids.

- [ ] **Step 1: Write the failing bottom sheet tests**

```tsx
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, "BottomSheet.tsx"), "utf8");

describe("POI bottom sheet", () => {
  it("uses the shared sheet and icon controls", () => {
    expect(src).toContain("Sheet");
    expect(src).toContain("Icon");
    expect(src).toContain("sheet-expand");
    expect(src).toContain("collect-btn");
  });
  it("keeps secondary actions", () => {
    expect(src).toContain("copy");
    expect(src).toContain("mapy");
    expect(src).toContain("share");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @su-tu/web test -- src/components/BottomSheet.test.tsx`  
Expected: FAIL because the new structure is missing.

- [ ] **Step 3: Implement the redesigned POI sheet**

Wrap the POI content in `Sheet` with `side="bottom"` and `backdrop={false}`.
Add peek and tall detents stored in component state. The drag handle toggles or
drags between them with `nextSheetDetent`. On phone the sheet is full width; on
tablet and desktop it is max 680 px centered.

Keep all current behavior:

- Collect and offline queue.
- Copy coordinates.
- Open in Mapy.cz.
- Share.
- Metadata disclosure.
- Accuracy and radius hint.
- Existing test ids and messages.

Use `Icon` in the collect, copy, map, share, close, expand, and collapse
controls. Primary collect button stays full width.

- [ ] **Step 4: Run tests and typecheck**

Run:

```bash
pnpm --filter @su-tu/web test -- src/components/BottomSheet.test.tsx src/components/BottomSheetAntiCheat.test.ts src/components/BottomSheetOffline.test.ts
pnpm --filter @su-tu/web typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/BottomSheet.tsx apps/web/src/components/BottomSheet.test.tsx apps/web/src/components/BottomSheetAntiCheat.test.ts apps/web/src/components/BottomSheetOffline.test.ts apps/web/src/styles/map.css
git commit -m "feat(web): redesign POI bottom sheet"
```

---

### Task 5: Profile and auth redesign

**Files:**
- Modify: `apps/web/src/routes/ProfilePage.tsx`
- Modify: `apps/web/src/routes/ProfilePage.test.ts`
- Create: `apps/web/src/styles/profile.css`
- Modify: `apps/web/src/index.css`

**Interfaces:**
- Consumes: `Icon`, tokens, and base primitives.
- Keeps all existing test ids and API behavior.

- [ ] **Step 1: Write the failing profile tests**

Add to `ProfilePage.test.ts` source assertions:

```ts
it("uses the new profile cards and controls", () => {
  expect(pageSrc).toContain("profile-screen");
  expect(pageSrc).toContain("profile-card");
  expect(pageSrc).toContain("profile-back");
  expect(pageSrc).toContain("profile-edit-icon");
  expect(pageSrc).toContain("profile-avatar");
  expect(pageSrc).toContain("Icon");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @su-tu/web test -- src/routes/ProfilePage.test.ts`  
Expected: FAIL because the new classes and icon usage are missing.

- [ ] **Step 3: Implement the profile and auth redesign**

Rewrite the page into cards. Import `../styles/profile.css`.

- Back to map control with arrow icon.
- Identity card with avatar, fallback initial, name, edit, email.
- Stats card with collected, completion, per-category progress.
- History card with undo actions.
- Account card with export, delete, logout.
- Logged-out state with login and register cards.

Use `Icon` for edit, camera, trash, logout, export, and back. Keep all current
test ids and behavior. Add responsive CSS: single column with 16 px padding on
phone, max 720 px centered on desktop.

- [ ] **Step 4: Run tests and typecheck**

Run:

```bash
pnpm --filter @su-tu/web test -- src/routes/ProfilePage.test.ts
pnpm --filter @su-tu/web typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/routes/ProfilePage.tsx apps/web/src/routes/ProfilePage.test.ts apps/web/src/styles/profile.css apps/web/src/index.css
git commit -m "feat(web): redesign profile and auth screens"
```

---

### Task 6: About page

**Files:**
- Create: `apps/web/src/routes/AboutPage.tsx`
- Create: `apps/web/src/routes/AboutPage.test.ts`
- Modify: `apps/web/src/App.tsx`
- Modify: `apps/web/src/styles/base.css`

**Interfaces:**
- Replaces the `AboutPlaceholder` component in `App.tsx`.
- Keeps route `/about`.

- [ ] **Step 1: Write the failing About test**

```ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, "AboutPage.tsx"), "utf8");

describe("About page", () => {
  it("has brand, attribution, and back link", () => {
    expect(src).toContain("about-page");
    expect(src).toContain("SOUTOK_LOGO_SVG");
    expect(src).toContain("tilesCredit");
    expect(src).toContain("nav.backToMap");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @su-tu/web test -- src/routes/AboutPage.test.ts`  
Expected: FAIL because `AboutPage.tsx` does not exist.

- [ ] **Step 3: Implement the About page**

Move the About content out of `App.tsx` into `AboutPage.tsx`. Use the brand
mark, card layout, API docs and health links, attribution, and a back to map
link. Keep English and Czech copy from i18n. Add responsive padding.

- [ ] **Step 4: Run tests and typecheck**

Run:

```bash
pnpm --filter @su-tu/web test -- src/routes/AboutPage.test.ts
pnpm --filter @su-tu/web typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/routes/AboutPage.tsx apps/web/src/routes/AboutPage.test.ts apps/web/src/App.tsx apps/web/src/styles/base.css
git commit -m "feat(web): redesign About page"
```

---

### Task 7: Admin dashboard restyle

**Files:**
- Modify: `apps/web/src/routes/AdminPage.tsx`
- Modify: `apps/web/src/routes/AdminPage.test.tsx`
- Modify: `apps/web/src/routes/AdminMovePin.test.ts`
- Create: `apps/web/src/styles/admin.css`
- Modify: `apps/web/src/index.css`

**Interfaces:**
- Consumes: `Icon`, tokens, base primitives.
- Keeps every existing admin action, test id, and API call.

- [ ] **Step 1: Write the failing admin shell tests**

Add source assertions:

```ts
it("uses the new admin shell and cards", () => {
  expect(pageSrc).toContain("admin-shell");
  expect(pageSrc).toContain("admin-card");
  expect(pageSrc).toContain("admin-topbar");
  expect(pageSrc).toContain("Icon");
});

it("stacks admin cards on phones", () => {
  const css = fs.readFileSync(path.join(here, "..", "styles", "admin.css"), "utf8");
  expect(css).toContain("@media (max-width: 640px)");
  expect(css).toContain("grid-template-columns: 1fr");
});
```

The admin test already imports `fs`, `path`, and `fileURLToPath`; reuse them.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @su-tu/web test -- src/routes/AdminPage.test.tsx src/routes/AdminMovePin.test.ts`  
Expected: FAIL because the new classes are missing.

- [ ] **Step 3: Implement the admin restyle**

Add a sticky top bar with brand, title, back to map, and language toggle. Import
`../styles/admin.css`. Put each existing section in a card: staging, move pin,
hide or restore, ingest, category config. Use a responsive two-column grid on
desktop and one column on phone. Stack form rows on phone. Keep all test ids,
buttons, and API calls.

Use `Icon` for approve, reject, move, hide, restore, refresh, run, and save
where it helps. Keep labels visible for clarity.

- [ ] **Step 4: Run tests and typecheck**

Run:

```bash
pnpm --filter @su-tu/web test -- src/routes/AdminPage.test.tsx src/routes/AdminMovePin.test.ts
pnpm --filter @su-tu/web typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/routes/AdminPage.tsx apps/web/src/routes/AdminPage.test.tsx apps/web/src/routes/AdminMovePin.test.ts apps/web/src/styles/admin.css apps/web/src/index.css
git commit -m "feat(web): restyle admin dashboard"
```

---

### Task 8: Test migration, responsive verification, and full checks

**Files:**
- Modify: `apps/web/src/routes/MapList.test.ts`
- Modify: `apps/web/src/components/BottomSheetAntiCheat.test.ts`
- Modify: `apps/web/src/components/BottomSheetOffline.test.ts`
- Modify: `apps/web/src/routes/ProfilePage.test.ts`
- Modify: `apps/web/src/routes/AdminPage.test.tsx`
- Modify: `apps/web/src/routes/AdminMovePin.test.ts`
- Modify: `apps/web/src/index.css`
- No product code unless a verification step exposes a bug.

**Interfaces:**
- Consumes: all previous tasks.

- [ ] **Step 1: Update old source assertions and remove dead shell CSS**

Remove assertions for `filter-bar`, `view-toggle`, `map-footer`, and the old
header. Point them at the new shell: `open-filters`, `open-settings`,
`open-list`, `list-panel`, `floating-control`, `brand-badge`, and the shared
`Sheet`. Keep behavior assertions and API mocks.

Delete the old header, filter bar, view toggle, footer, and obsolete button
rules from `apps/web/src/index.css` once no component uses them. Keep any class
still referenced by a rebuilt screen.

- [ ] **Step 2: Run the full web suite**

Run:

```bash
pnpm --filter @su-tu/web test
pnpm --filter @su-tu/web typecheck
pnpm --filter @su-tu/web build
```

Expected: PASS.

- [ ] **Step 3: Run mobile checks for shared icon parity**

Run:

```bash
pnpm --filter @su-tu/shared test
pnpm --filter @su-tu/mobile test
pnpm --filter @su-tu/mobile typecheck
```

Expected: PASS.

- [ ] **Step 4: Manual responsive screenshots**

Run the dev app and use Playwright at:

- phone: 390 by 844
- desktop: 1440 by 900

Capture map, open filter sheet, open settings sheet, open POI sheet, expanded
POI sheet, list panel, profile, About, and admin. Save under
`.browser/data/shots/web-ui/`.

Check:

- no horizontal page scroll
- no control or sheet overlap
- safe-area spacing on phone
- both marker badges visible
- unknown category fallback visible in a unit test, not necessarily a live POI
- admin cards stack on phone

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/routes apps/web/src/components
git commit -m "test(web): update shell tests and responsive checks"
```
