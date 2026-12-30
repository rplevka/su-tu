import { describe, expect, it } from "vitest";
import {
  needsHeadingPermission,
  toggleHeadingUp,
  toggleRotationLock,
  type RotationLockState,
} from "./rotationLock";

const unlocked: RotationLockState = {
  rotationLocked: false,
  rotateMap: false,
  resumeHeadingUp: false,
};

describe("web rotation lock state machine", () => {
  it("locks north-up and remembers whether heading-up was active", () => {
    expect(toggleRotationLock(unlocked)).toEqual({
      rotationLocked: true,
      rotateMap: false,
      resumeHeadingUp: false,
    });
    expect(toggleRotationLock({ ...unlocked, rotateMap: true })).toEqual({
      rotationLocked: true,
      rotateMap: false,
      resumeHeadingUp: true,
    });
  });

  it("unlocks without restoring heading-up when it was previously off", () => {
    expect(
      toggleRotationLock({
        rotationLocked: true,
        rotateMap: false,
        resumeHeadingUp: false,
      }),
    ).toEqual(unlocked);
  });

  it("unlocks and restores heading-up only when it was remembered", () => {
    expect(
      toggleRotationLock({
        rotationLocked: true,
        rotateMap: false,
        resumeHeadingUp: true,
      }),
    ).toEqual({
      rotationLocked: false,
      rotateMap: true,
      resumeHeadingUp: false,
    });
  });

  it("toggles heading-up normally when unlocked and unlocks heading-up from lock", () => {
    expect(toggleHeadingUp(unlocked)).toEqual({
      rotationLocked: false,
      rotateMap: true,
      resumeHeadingUp: false,
    });
    expect(toggleHeadingUp({ ...unlocked, rotateMap: true })).toEqual(unlocked);
    expect(
      toggleHeadingUp({
        rotationLocked: true,
        rotateMap: false,
        resumeHeadingUp: true,
      }),
    ).toEqual({
      rotationLocked: false,
      rotateMap: true,
      resumeHeadingUp: false,
    });
  });

  it("requests heading permission only when heading-up changes from off to on", () => {
    expect(needsHeadingPermission(unlocked, { ...unlocked, rotateMap: true })).toBe(true);
    expect(
      needsHeadingPermission({ ...unlocked, rotateMap: true }, unlocked),
    ).toBe(false);
    expect(needsHeadingPermission(unlocked, unlocked)).toBe(false);
  });
});
