# Game Map Fix Position Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add fullscreen to the admin map surfaces and let admins enter a pin-placement mode on the game map from the POI sheet, then save the new pin through the existing admin move endpoint.

**Architecture:** Reuse the existing POI sheet, MapView instance, and `patchPoi` client. Add a small fix-position mode state in `MapPage`, render original and draft markers plus map click handling in `MapView`, and add MapLibre `FullscreenControl` to the two admin MapLibre components.

**Tech Stack:** React 18, TypeScript, Vite, MapLibre GL, TanStack Query, Vitest, shared i18n dictionaries.

**Spec:** `docs/superpowers/specs/2026-12-23-game-map-fix-position-design.md`

## Global Constraints

- Czechia-only v1, hobby scale.
- No new backend endpoint or schema change.
- Keep existing `patchPoi` validation and `PATCH /admin/pois/{id}` behavior.
- Add matching keys to both `packages/shared/src/i18n/en.ts` and `cs.ts`.
- Existing admin page manual move-pin section stays.
- Game map fix position is the only fix-position path from the POI sheet.
- Never use em dashes.

## Review Focus

- Non-admin users must not see the POI sheet fix-position button. Test in Task 1.
- Clicking Save before the draft pin moves must not send a request. Test in Task 4.
- Clicking a POI or candidate marker while in fix mode must place the draft pin, not open another sheet. Test in Task 3.
- Save failure must keep fix mode open with the error shown and POI unchanged. Test in Task 4.
- Cancel after moving the draft must discard the draft and must not call `patchPoi`. Test in Task 4.

---

### Task 1: Shared fix-position labels and admin sheet button

**Files:**
- Modify: `packages/shared/src/i18n/en.ts`
- Modify: `packages/shared/src/i18n/cs.ts`
- Modify: `apps/web/src/components/BottomSheet.tsx`
- Test: `apps/web/src/components/BottomSheet.test.tsx`

**Interfaces:**
- Consumes: existing `useI18n` `t` function and `PoiFeature` type.
- Produces: `BottomSheet` prop `onFixPosition?: (poi: PoiFeature) => void`; i18n keys `detail.fixPositionHint`, `detail.fixPositionCoords`, `detail.fixPositionSave`, `detail.fixPositionSaving`, `detail.fixPositionCancel`.

- [ ] **Step 1: Write the failing test**

Update the admin fix-position test in `apps/web/src/components/BottomSheet.test.tsx`:

```tsx
it("shows the admin fix-position button only for admins", () => {
  const adminHtml = renderToStaticMarkup(
    <BottomSheet
      poi={poi}
      onClose={() => undefined}
      userPosition={null}
      isCollected={false}
      isAdmin
      onFixPosition={() => undefined}
    />,
  );
  expect(adminHtml).toContain('data-testid="fix-position-btn"');
  expect(adminHtml).toContain("<button");
  expect(adminHtml).not.toContain('href="/admin?movePoi=1#admin-pois"');
  expect(src).toContain("onFixPosition");
  expect(src).toContain('t("detail.fixPosition")');

  const normalHtml = renderToStaticMarkup(
    <BottomSheet
      poi={poi}
      onClose={() => undefined}
      userPosition={null}
      isCollected={false}
      onFixPosition={() => undefined}
    />,
  );
  expect(normalHtml).not.toContain('data-testid="fix-position-btn"');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @su-tu/web test -- src/components/BottomSheet.test.tsx`
Expected: FAIL because the component still renders the admin link and has no `onFixPosition` prop.

- [ ] **Step 3: Implement the labels and button**

Add these keys to `packages/shared/src/i18n/en.ts` near `detail.fixPosition`:

```ts
"detail.fixPositionHint": "Click the map to place the new pin, then save.",
"detail.fixPositionCoords": "New pin: {lat}, {lon}",
"detail.fixPositionSave": "Save pin",
"detail.fixPositionSaving": "Saving...",
"detail.fixPositionCancel": "Cancel",
```

Add matching keys to `packages/shared/src/i18n/cs.ts`:

```ts
"detail.fixPositionHint": "Kliknutim do mapy umistite novy bod, pak ulozte.",
"detail.fixPositionCoords": "Novy bod: {lat}, {lon}",
"detail.fixPositionSave": "Ulozit bod",
"detail.fixPositionSaving": "Ukladam...",
"detail.fixPositionCancel": "Zrusit",
```

In `apps/web/src/components/BottomSheet.tsx`, add `onFixPosition?: (poi: PoiFeature) => void;` to `BottomSheetProps` and destructure it. Replace the admin anchor with:

```tsx
{isAdmin && onFixPosition && (
  <button
    type="button"
    className="btn btn--secondary poi-sheet__fix-position"
    data-testid="fix-position-btn"
    onClick={() => onFixPosition(poi)}
  >
    <Icon name="map" size={18} />
    <span>{t("detail.fixPosition")}</span>
  </button>
)}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @su-tu/web test -- src/components/BottomSheet.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/i18n/en.ts packages/shared/src/i18n/cs.ts apps/web/src/components/BottomSheet.tsx apps/web/src/components/BottomSheet.test.tsx
git commit -m "feat(web): add fix-position labels and admin sheet button (§9, §13.1)"
```

---

### Task 2: Fullscreen controls on admin maps

**Files:**
- Modify: `apps/web/src/components/AdminMovePinMap.tsx`
- Modify: `apps/web/src/components/AdminReviewMap.tsx`
- Test: `apps/web/src/routes/AdminPage.test.tsx`

**Interfaces:**
- Consumes: existing MapLibre map instances in both admin components.
- Produces: no new JS API; each map registers `new maplibregl.FullscreenControl()` at `top-right`.

- [ ] **Step 1: Write the failing test**

Add this test in `apps/web/src/routes/AdminPage.test.tsx` under the layout tests:

```tsx
it("allows fullscreen on both admin review maps", () => {
  expect(mapSrc).toContain("new maplibregl.FullscreenControl()");
  expect(reviewMapSrc).toContain("new maplibregl.FullscreenControl()");
  expect(mapSrc).toContain("ResizeObserver");
  expect(reviewMapSrc).toContain("ResizeObserver");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @su-tu/web test -- src/routes/AdminPage.test.tsx`
Expected: FAIL because neither admin map registers `FullscreenControl`.

- [ ] **Step 3: Add the control**

In both `AdminMovePinMap.tsx` and `AdminReviewMap.tsx`, after the existing `NavigationControl`, add:

```ts
map.addControl(new maplibregl.FullscreenControl(), "top-right");
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @su-tu/web test -- src/routes/AdminPage.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/AdminMovePinMap.tsx apps/web/src/components/AdminReviewMap.tsx apps/web/src/routes/AdminPage.test.tsx
git commit -m "feat(web): add fullscreen control to admin maps (§9, §13.1)"
```

---

### Task 3: MapView fix-position overlay and map picking

**Files:**
- Modify: `apps/web/src/components/MapView.tsx`
- Modify: `apps/web/src/styles/map.css`
- Test: `apps/web/src/routes/MapFixPosition.test.tsx`

**Interfaces:**
- Consumes: existing MapLibre map instance, marker refs, and `styleReady` flag.
- Produces: exported type `FixPositionOverlay = { originalLat: number; originalLon: number; lat: number; lon: number }`; `MapView` props `fixPosition?: FixPositionOverlay | null` and `onFixPick?: (lat: number, lon: number) => void`.

- [ ] **Step 1: Write the failing test**

Create `apps/web/src/routes/MapFixPosition.test.tsx`:

```tsx
// @ts-nocheck
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative: string) => fs.readFileSync(path.join(here, "..", relative), "utf8");
const mapView = read("components/MapView.tsx");
const mapCss = read("styles/map.css");

describe("game map fix-position overlay", () => {
  it("renders original and target markers and emits map clicks during fix mode", () => {
    expect(mapView).toContain("export type FixPositionOverlay");
    expect(mapView).toContain("fixPosition?: FixPositionOverlay | null");
    expect(mapView).toContain("onFixPick?: (lat: number, lon: number) => void");
    expect(mapView).toContain("fixPositionRef");
    expect(mapView).toContain("onFixPickRef");
    expect(mapView).toContain('map.on("click", (event) =>');
    expect(mapView).toContain("onFixPickRef.current?.(event.lngLat.lat, event.lngLat.lng)");
    expect(mapView).toContain("fixOriginalMarkerRef");
    expect(mapView).toContain("fixTargetMarkerRef");
    expect(mapView).toContain("map-container--fixing");
    expect(mapCss).toContain(".map-container--fixing");
  });

  it("lets fix mode take precedence over candidate point clicks", () => {
    expect(mapView).toContain("if (fixPositionRef.current) return;");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @su-tu/web test -- src/routes/MapFixPosition.test.tsx`
Expected: FAIL because `MapView` has no fix-position props or overlay.

- [ ] **Step 3: Implement overlay picking and markers**

In `apps/web/src/components/MapView.tsx`:
- Export `type FixPositionOverlay` with `originalLat`, `originalLon`, `lat`, `lon`.
- Add optional props `fixPosition` and `onFixPick` to `MapViewProps` and destructure them.
- Add refs: `fixPositionRef`, `onFixPickRef`, `fixOriginalMarkerRef`, `fixTargetMarkerRef`.
- Keep refs current in effects for `fixPosition` and `onFixPick`.
- In map init, register:
  ```ts
  map.on("click", (event) => {
    if (!fixPositionRef.current) return;
    onFixPickRef.current?.(event.lngLat.lat, event.lngLat.lng);
  });
  ```
- In the `candidate-points-circle` click handler, return first when `fixPositionRef.current` is set.
- Add an effect depending on `[fixPosition, styleReady]` that creates or updates a gray original marker at `[originalLon, originalLat]` and an amber target marker at `[lon, lat]`, and removes both when `fixPosition` is null.
- Add an effect depending on original coordinates that calls `map.flyTo({ center: [originalLon, originalLat], zoom: 15, essential: true })`.
- Remove fix marker refs on map cleanup.
- Return `<div ref={containerRef} className={`map-container${fixPosition ? " map-container--fixing" : ""}`} ... />`.

In `apps/web/src/styles/map.css`, add:

```css
.map-container--fixing .maplibregl-canvas {
  cursor: crosshair;
}

.map-container--fixing .maplibregl-marker {
  pointer-events: none;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @su-tu/web test -- src/routes/MapFixPosition.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/MapView.tsx apps/web/src/styles/map.css apps/web/src/routes/MapFixPosition.test.tsx
git commit -m "feat(web): add fix-position markers and map picking (§9, §13.1)"
```

---

### Task 4: MapPage fix-position mode, save, cancel and styling

**Files:**
- Modify: `apps/web/src/routes/MapPage.tsx`
- Modify: `apps/web/src/styles/map.css`
- Test: `apps/web/src/routes/MapFixPosition.test.tsx`

**Interfaces:**
- Consumes: `FixPositionOverlay`, `MapView` props from Task 3; `BottomSheet` prop from Task 1; `patchPoi` from `../lib/api`; i18n keys from Task 1.
- Produces: game map fix-position mode with save and cancel.

- [ ] **Step 1: Write the failing tests**

Append to `apps/web/src/routes/MapFixPosition.test.tsx`:

```tsx
const mapPage = read("routes/MapPage.tsx");
const bottomSheet = read("components/BottomSheet.tsx");
const en = read("../../../packages/shared/src/i18n/en.ts");
const cs = read("../../../packages/shared/src/i18n/cs.ts");

describe("MapPage game map fix-position flow", () => {
  it("replaces navigation with in-map fix-position callbacks", () => {
    expect(mapPage).toContain("handleStartFixPosition");
    expect(mapPage).toContain("handleSaveFixPosition");
    expect(mapPage).toContain("handleCancelFixPosition");
    expect(mapPage).toContain("handleFixPick");
    expect(mapPage).toContain("onFixPosition={handleStartFixPosition}");
    expect(mapPage).toContain("fixPosition={");
    expect(mapPage).toContain("onFixPick={handleFixPick}");
    expect(mapPage).toContain("patchPoi");
    expect(mapPage).toContain("queryClient.invalidateQueries({ queryKey: [\"pois\"] })");
    expect(mapPage).not.toContain("movePoi=");
    expect(bottomSheet).not.toContain("/admin?movePoi=");
  });

  it("renders fix-position bar, disabled save before move, errors and success status", () => {
    expect(mapPage).toContain('data-testid="fix-position-bar"');
    expect(mapPage).toContain('data-testid="fix-position-coords"');
    expect(mapPage).toContain('data-testid="fix-position-save"');
    expect(mapPage).toContain('data-testid="fix-position-cancel"');
    expect(mapPage).toContain('data-testid="fix-position-error"');
    expect(mapPage).toContain('data-testid="fix-position-success"');
    expect(mapPage).toContain("disabled={!fixMoved || fixSaving}");
    expect(mapPage).toContain("setFixError(userMessage(e, t))");
    expect(mapPage).toContain("setFixSuccess(t(\"detail.movedTo\"");
    expect(mapPage).toContain("poi={fixTarget ? null : selected}");
  });

  it("keeps fix-position labels in both languages", () => {
    for (const key of [
      "detail.fixPositionHint",
      "detail.fixPositionCoords",
      "detail.fixPositionSave",
      "detail.fixPositionSaving",
      "detail.fixPositionCancel",
    ]) {
      expect(en).toContain(`"${key}"`);
      expect(cs).toContain(`"${key}"`);
    }
  });

  it("discards draft without patching on cancel", () => {
    const cancelStart = mapPage.indexOf("const handleCancelFixPosition");
    const cancelBlock = mapPage.slice(cancelStart, cancelStart + 300);
    expect(cancelBlock).toContain("setFixTarget(null)");
    expect(cancelBlock).toContain("setFixError(null)");
    expect(cancelBlock).not.toContain("patchPoi");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @su-tu/web test -- src/routes/MapFixPosition.test.tsx`
Expected: FAIL because `MapPage` has no fix-position state, callbacks, bar or save wiring.

- [ ] **Step 3: Implement fix-position mode in MapPage**

In `apps/web/src/routes/MapPage.tsx`:
- Import `patchPoi` from `../lib/api`.
- Add state:
  ```ts
  const [fixTarget, setFixTarget] = useState<{ poi: PoiFeature; lat: number; lon: number } | null>(null);
  const [fixSaving, setFixSaving] = useState(false);
  const [fixError, setFixError] = useState<string | null>(null);
  const [fixSuccess, setFixSuccess] = useState<string | null>(null);
  ```
- Add derived `fixMoved` comparing `fixTarget.lat` and `fixTarget.lon` to `fixTarget.poi.geometry.coordinates[1]` and `[0]` with `1e-9` tolerance.
- Add callbacks:
  - `handleStartFixPosition(poi)`: read original coords, close sheets and candidate, clear errors/success/saving, set `{ poi, lat, lon }`.
  - `handleCancelFixPosition()`: `setFixTarget(null)` and `setFixError(null)` only.
  - `handleFixPick(lat, lon)`: update current target coordinates.
  - `handleSaveFixPosition()`: guard `!fixTarget || !fixMoved`; set saving; call `await patchPoi(id, { lat, lon })`; update `selected` geometry for the same id; set success `t("detail.movedTo", { id, lat, lon })`; clear `fixTarget`; `await queryClient.invalidateQueries({ queryKey: ["pois"] })`; catch sets `setFixError(userMessage(e, t))`; finally clears saving.
- Call `handleCancelFixPosition` when opening filters, settings or list while fix mode is active.
- Pass `fixPosition` and `onFixPick` to `MapView`.
- Pass `poi={fixTarget ? null : selected}` and `onFixPosition={handleStartFixPosition}` to `BottomSheet`.
- Render the fix-position bar and success pill with the test ids and copy from Tasks 1 and 3. Use `detail.fixPositionHint`, `detail.fixPositionCoords`, `detail.fixPositionSave`, `detail.fixPositionSaving`, `detail.fixPositionCancel`.

In `apps/web/src/styles/map.css`, add fixed bottom bar styles for `.fix-position-bar`, hint, coords, error, actions, and `.map-pill--success`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @su-tu/web test -- src/routes/MapFixPosition.test.tsx src/components/BottomSheet.test.tsx`
Expected: PASS.

Run: `pnpm --filter @su-tu/web test`
Expected: PASS for the full web suite.

Run: `pnpm --filter @su-tu/web typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/routes/MapPage.tsx apps/web/src/styles/map.css apps/web/src/routes/MapFixPosition.test.tsx
git commit -m "feat(web): place corrected pin on game map (§9, §13.1)"
```
