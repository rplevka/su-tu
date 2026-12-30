# Startup Tips Dialog and Persisted Preference Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show localized startup tips on web and mobile with a persisted "do not show on startup" checkbox, re-enableable from profile preferences.

**Architecture:** Add pure local preference helpers per client backed by localStorage on web and SecureStore on mobile, combine with account `preferences.show_tips_on_startup` from `/me`, render one-shot startup dialogs, and expose profile preference controls that persist locally and call `patchPreferences` when signed in.

**Tech Stack:** React, React Router, TanStack Query, React Native Expo, SecureStore, Vitest, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-30-map-onboarding-ux-design.md`

## Global Constraints

- Account preference syncs across devices; local storage is fallback for guests and pre-load/offline startup.
- Missing preference defaults to true; explicit false hides the startup dialog.
- Dialog has five tips: rotate compass, two-finger distance measure, auto-locate/follow, navigate to confluence or river spring, collect with review/photos/offline sync.
- Dialog checkbox persists immediately; profile control can re-enable. Localized cs/en copy with no em dashes.
- No new dependencies.

## Review Focus

- Account false must not flash the dialog before `/me` loads.
- Guest dismissal persists locally and survives reload; profile re-enable shows tips on next startup.
- Account save failure keeps local fallback usable and surfaces a profile error.
- Dialog is accessible, scrollable, localized, and does not trap or break existing map/profile sheets.
- Tests cover helper parsing, dialog copy keys, web and mobile wiring, and profile toggle.

### Task 1: Local preference helpers and shared copy

**Files:**
- Create: `apps/web/src/lib/tipsPreference.ts`, `apps/mobile/src/lib/tipsPreference.ts`
- Modify: `packages/shared/src/i18n/cs.ts`, `packages/shared/src/i18n/en.ts`
- Test: `apps/web/src/lib/tipsPreference.test.ts`, `apps/mobile/test/startup-tips.test.js`

- [ ] Write failing tests for parsing stored values, default true, localStorage/SecureStore load and save, and i18n keys.
- [ ] Verify fail.
- [ ] Implement helpers and localized copy.
- [ ] Run targeted tests, full suites, typecheck, lint.
- [ ] Commit.

### Task 2: Web startup dialog and profile preference

**Files:**
- Create: `apps/web/src/components/StartupTipsDialog.tsx`, `apps/web/src/hooks/useTipsPreference.ts`
- Modify: `apps/web/src/routes/MapPage.tsx`, `apps/web/src/routes/ProfilePage.tsx`, `apps/web/src/styles/map.css`, `apps/web/src/styles/profile.css`
- Test: `apps/web/src/routes/StartupTips.test.ts`

- [ ] Write failing tests for dialog rendering/checkbox, one-shot startup guard, account pref merge, and profile preference control.
- [ ] Verify fail.
- [ ] Implement hook, dialog, map startup integration, profile control with error display.
- [ ] Run targeted tests and full web checks.
- [ ] Commit.

### Task 3: Mobile startup modal and profile preference

**Files:**
- Create: `apps/mobile/src/components/StartupTipsModal.tsx`
- Modify: `apps/mobile/src/App.tsx`
- Test: `apps/mobile/test/startup-tips.test.js`

- [ ] Write failing assertions for startup preference load, account sync and no dialog flash, modal content, and profile switch.
- [ ] Verify fail.
- [ ] Implement modal and App wiring.
- [ ] Run mobile full suite, typecheck, lint, knip, Android release build check.
- [ ] Commit and open PR after checking open PRs.
