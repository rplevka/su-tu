# Mobile Continuous Gesture Zoom Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Android Leaflet pinch and double-tap-hold slide zoom continuous with tile scaling and fade, while +/- and slider keep short animated integer steps.

**Architecture:** Keep Leaflet inlined in the mobile WebView. Set `zoomSnap: 0` and drive the custom slide gesture through Leaflet's pinch-style `_move`/`_animateZoom` path so tile levels are retained and faded naturally. Keep buttons and slider on public `setZoom` integer targets.

**Tech Stack:** React Native WebView, Leaflet 1.9.4 inline HTML, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-30-mobile-gesture-zoom-design.md`

## Global Constraints

- No npm/pnpm dependency changes; preserve frozen lockfile and 7-day age gate.
- Only mobile Leaflet WebView zoom behavior changes; web MapLibre stays untouched.
- Preserve zoom min/max 1..19, measure-gesture touch zoom lock, click suppression, drag release, follow mode, and existing controls.
- Never use em dashes in new text.

## Review Focus

- Starting a slide or pinch at fractional zoom must stay continuous and not snap on release.
- Clamp slide target at min/max zoom and settle cleanly when the gesture ends without movement.
- Keep two-finger measure hold locking pinch zoom and restoring it on end.
- Keep +/- and slider integer steps valid from fractional zoom and disable controls at limits.
- Keep tile levels visible/retained while new tiles load and fade; no blank tile flash.

---

### Task 1: Continuous gesture zoom and integer controls

**Files:**
- Modify: `apps/mobile/src/lib/leafletMap.ts`
- Test: `apps/mobile/test/leaflet-map.test.js`

**Interfaces:**
- Consumes: existing inline Leaflet map HTML, zoom panel handlers, and double-tap-hold slide gesture state.
- Produces: `clampZoom(value)`, `nextZoomStep(increase)`, `finishSlideZoom()` and slide state fields `zooming`, `center`, `targetZoom`, `frame` inside the generated Leaflet script.

- [ ] **Step 1: Write failing tests**

Update `apps/mobile/test/leaflet-map.test.js` assertions for the zoom panel:

```js
assert.ok(html.includes("zoomSnap: 0"), "pinch must keep fractional zoom");
assert.ok(html.includes("fadeAnimation: true"), "tile fade must stay enabled");
assert.ok(html.includes("map._move("), "slide zoom must use pinch-style move");
assert.ok(html.includes("{ pinch: true, round: false }"), "slide zoom must retain tile levels");
assert.ok(html.includes("map._animateZoom("), "slide release must settle smoothly");
assert.ok(html.includes("Math.floor(map.getZoom() + 1e-6) + 1"), "zoom-in must target next integer");
assert.ok(html.includes("Math.ceil(map.getZoom() - 1e-6) - 1"), "zoom-out must target previous integer");
assert.ok(html.includes("zoomSlider.value = String(Math.round(z))"), "slider must show rounded zoom");
assert.ok(!html.includes("Math.round(slideGesture.startZoom"), "slide must not round to integer");
assert.ok(!html.includes("duration: 0.12"), "slide must not restart short integer animations");
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx --yes pnpm@11.25.0 --filter @su-tu/mobile test`
Expected: leaflet map zoom assertions fail on missing `zoomSnap: 0` / `_move` / integer-step strings.

- [ ] **Step 3: Implement continuous zoom in `apps/mobile/src/lib/leafletMap.ts`**

- Add map options `zoomSnap: 0`, `zoomAnimation: true`, `fadeAnimation: true`.
- In `syncZoomControls`, set `zoomSlider.value = String(Math.round(z))` and keep disabled checks against min/max.
- Add `nextZoomStep(increase)` and make +/- buttons call `map.setZoom(nextZoomStep(true/false), { animate: true, duration: 0.2 })` when the target differs.
- Add `clampZoom(value)`.
- In `slideGesture`, store `zooming: false`, `center`, `targetZoom`, `frame`.
- Replace integer slide `map.setZoom` with `scheduleSlideZoom(nextZoom)`:
  - start with `map._moveStart(true, false)` and save `map.getCenter()`;
  - schedule one requestAnimationFrame that calls `map._move(center, clampZoom(targetZoom), { pinch: true, round: false })`;
  - on gesture end call `map._animateZoom(center, map._limitZoom(targetZoom), true, map.options.zoomSnap)` or `_resetView` when zoom animation is off;
  - cancel the frame and keep existing preventDefault, dragging restore, and click suppression.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx --yes pnpm@11.25.0 --filter @su-tu/mobile test && npx --yes pnpm@11.25.0 --filter @su-tu/mobile typecheck && npx --yes pnpm@11.25.0 --filter @su-tu/mobile lint`
Expected: mobile test suite, typecheck, and lint pass.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/lib/leafletMap.ts apps/mobile/test/leaflet-map.test.js
git commit -m "feat(mobile): make gesture zoom continuous with tile fade (§9, §21)"
```
