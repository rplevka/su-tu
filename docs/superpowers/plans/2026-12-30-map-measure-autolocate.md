# Map Measure, Compass, and Auto-Locate Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add web two-finger distance measurement, fix MapLibre compass toggle behavior, and auto-locate on map startup on web and mobile.

**Architecture:** Extract pure web touch measure formatting helper; implement DOM overlay and touch handlers inside `MapView`; intercept MapLibre compass clicks in capture phase and route through existing rotate state; auto-call existing location hooks on mount and center the map once without entering follow mode.

**Tech Stack:** React, TypeScript, MapLibre GL, Leaflet WebView, Expo Location, Vitest, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-30-map-onboarding-ux-design.md`

## Global Constraints

- Web and mobile parity for auto-locate and rotation behavior.
- No new dependencies; lockfiles stay frozen.
- Existing follow mode remains button-triggered; auto-locate centers once and never sets following.
- Document decisions in `docs/design.md` §21 after implementation.
- No em dashes in repo text.

## Review Focus

- Two-finger measure must ignore controls, cancel pending hold on movement over 12 px, lock touch zoom/rotate/pitch/pan while active, restore handlers on release, fade after 3 s, and clean timers/listeners on unmount.
- Compass click must not let MapLibre reset bearing behind React state; top-right MapLibre compass and bottom-right rotate control stay synchronized.
- Auto-locate must request once, fall back to manual locate on denial/unavailable, and not re-prompt or recenter on every position update.
- Tests must cover both web and mobile source or runtime behavior for each feature.

### Task 1: Web two-finger distance measure

**Files:**
- Create: `apps/web/src/lib/touchMeasure.ts`
- Modify: `apps/web/src/components/MapView.tsx`, `apps/web/src/styles/map.css`
- Test: `apps/web/src/lib/touchMeasure.test.ts`, `apps/web/src/routes/MapMeasure.test.ts`

- [ ] Write failing tests for `formatMeasureDistance` and MapView measure wiring.
- [ ] Run targeted vitest and verify fail.
- [ ] Implement formatter, overlay, touch handlers, handler locking/restore, fade timers, cleanup.
- [ ] Run targeted test, web full suite, typecheck, lint.
- [ ] Commit.

### Task 2: MapLibre compass mode toggle

**Files:**
- Modify: `apps/web/src/components/MapView.tsx`, `apps/web/src/routes/MapPage.tsx`
- Test: `apps/web/src/routes/MapFollowRotate.test.ts` or new test.

- [ ] Add failing assertions for `onCompassToggle` wiring, `.maplibregl-ctrl-compass` capture interception, and synced `rotateMap`.
- [ ] Run targeted vitest and verify fail.
- [ ] Implement capture click listener with ref, route to `handleRotatePress`, and mark compass button state.
- [ ] Run targeted test, web full suite, typecheck, lint.
- [ ] Commit.

### Task 3: Startup auto-locate web and mobile

**Files:**
- Modify: `apps/web/src/routes/MapPage.tsx`, `apps/web/src/components/MapView.tsx`, `apps/mobile/src/App.tsx`, `apps/mobile/src/screens/MapScreen.tsx`
- Test: `apps/web/src/routes/MapAutoLocate.test.ts`, `apps/mobile/test/map-autolocate.test.js`

- [ ] Write failing source tests for one-shot auto-locate effect and one-shot map centering without follow mode on both clients.
- [ ] Run targeted tests and verify fail.
- [ ] Implement auto-locate effect and one-shot center effect; keep manual locate and error fallback untouched.
- [ ] Run web and mobile full suites, typecheck, lint, knip, Android release build check.
- [ ] Commit and open PR after checking open PRs.
