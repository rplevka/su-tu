export type RotationLockState = {
  rotationLocked: boolean;
  rotateMap: boolean;
  resumeHeadingUp: boolean;
};

export const INITIAL_ROTATION_STATE: RotationLockState = {
  rotationLocked: false,
  rotateMap: false,
  resumeHeadingUp: false,
};

/** Compass toggle: lock north-up, or unlock and restore heading-up only if remembered. */
export function toggleRotationLock(state: RotationLockState): RotationLockState {
  if (!state.rotationLocked) {
    return {
      rotationLocked: true,
      rotateMap: false,
      resumeHeadingUp: state.rotateMap,
    };
  }
  return {
    rotationLocked: false,
    rotateMap: state.resumeHeadingUp,
    resumeHeadingUp: false,
  };
}

/** Bottom-right heading-up control: toggles normally, or unlocks and enables from lock. */
export function toggleHeadingUp(state: RotationLockState): RotationLockState {
  if (state.rotationLocked) {
    return {
      rotationLocked: false,
      rotateMap: true,
      resumeHeadingUp: false,
    };
  }
  return {
    rotationLocked: false,
    rotateMap: !state.rotateMap,
    resumeHeadingUp: false,
  };
}

/** True only when heading-up changes from off to on and needs sensor permission. */
export function needsHeadingPermission(
  previous: RotationLockState,
  next: RotationLockState,
): boolean {
  return next.rotateMap && !previous.rotateMap;
}
