# Tips Carousel and Web Rotation Lock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show onboarding tips one at a time with previous/next arrows and numbered progress, and turn the web MapLibre compass under zoom controls into a rotation lock toggle.

**Architecture:** Add pure shared tip navigation helpers used by both clients; update web and mobile tip dialogs to render one tip with a counter and boundary-disabled arrow controls; add a web-only rotation lock state that snaps north, disables manual rotation gestures, pauses heading-up rotation, and restores it on unlock.

**Tech Stack:** React, TypeScript, MapLibre GL, React Native Expo, shared i18n, Vitest, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-30-tips-carousel-rotation-lock-design.md`

## Global Constraints

- No new dependencies; keep frozen lockfiles and 7-day age gate intact.
- Web and mobile tips carousel parity; cs/en localized copy with no em dashes.
- The compass lock targets the web top-right MapLibre compass under zoom controls; mobile keeps its existing rotate-map button.
- Rotation lock default is unlocked. Lock snaps north-up and blocks manual drag/twist rotation plus heading-up rotation. Unlock restores heading-up only if it was active before locking.
- Add a decision log row in `docs/design.md` §21.

## Review Focus

- Tip counter always shows a valid `n/total` for first, middle, and last tip; previous/next are disabled only at their boundaries and never loop.
- Rotation lock click still routes through capture interception so MapLibre does not reset bearing behind state; compass locked style and accessible label reflect locked state.
- Locking while heading-up is active pauses it; unlocking resumes it and requests heading permission if needed. Locking while heading-up is off unlocks manual rotation only.
- Locked state blocks manual drag/twist rotation without disabling zoom; measure handler restore does not re-enable rotation while locked.
- Web/mobile tests cover both carousel and lock behavior, not only source strings where pure helpers can be exercised.

### Task 1: Shared tip navigation helpers and carousel UI

**Files:**
- Create: `packages/shared/src/tips.ts`
- Modify: `packages/shared/src/index.ts`, `packages/shared/src/i18n/cs.ts`, `packages/shared/src/i18n/en.ts`
- Modify: `apps/web/src/components/StartupTipsDialog.tsx`, `apps/web/src/styles/map.css`
- Modify: `apps/mobile/src/components/StartupTipsModal.tsx`
- Test: `apps/web/src/lib/tipsCarousel.test.ts`, `apps/web/src/routes/StartupTips.test.ts`, `apps/mobile/test/startup-tips.test.js`

Interfaces:
- `moveTipIndex(current: number, direction: -1 | 1, count?: number): number`
- `tipCounter(current: number, count?: number): string`

- [ ] Write failing helper and component tests for single-tip render, counter `1/5`, disabled boundary arrows, and localized labels.
- [ ] Verify fail.
- [ ] Implement helpers, copy, web carousel controls, mobile carousel controls, and styles.
- [ ] Run targeted tests, full web/mobile suites, typecheck, lint.
- [ ] Commit.

### Task 2: Web compass rotation lock

**Files:**
- Modify: `apps/web/src/routes/MapPage.tsx`
- Modify: `apps/web/src/components/MapView.tsx`
- Test: `apps/web/src/routes/MapRotationLock.test.ts`, `apps/web/src/routes/MapCompassToggle.test.ts`, `apps/web/src/routes/MapFollowRotate.test.ts`

- [ ] Write failing assertions for lock/unlock state, north snap, gesture disable/enable, heading-up pause/resume, compass locked style/label, and zoom staying enabled.
- [ ] Verify fail.
- [ ] Implement `rotationLocked`, `resumeHeadingUpRef`, compass toggle routing, MapView lock effect, heading effect guard, and synced labels/styles.
- [ ] Run targeted tests, full web/mobile suites, typecheck, lint, knip, Android release build.
- [ ] Commit and open PR.

### Task 3: Design log and final delivery

**Files:**
- Modify: `docs/design.md`

- [ ] Add decision log row for tips carousel and web rotation lock.
- [ ] Run final review, fix Important findings with RED/GREEN tests, merge PR after checks green, delete branch, verify deploy health.
