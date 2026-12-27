import { requireNativeModule } from "expo";

export type HeadingSensorEvent = {
  heading: number;
  magneticHeading?: number;
  accuracy?: number;
};

export type HeadingSensorSubscription = {
  remove: () => void;
};

export type HeadingSensorModule = {
  isAvailable?: () => boolean;
  setLocation?: (latitude: number, longitude: number) => void;
  start: () => void;
  stop: () => void;
  addListener: (
    eventName: "headingChanged",
    listener: (event: HeadingSensorEvent) => void,
  ) => HeadingSensorSubscription;
};

let cached: HeadingSensorModule | null | undefined;

/** Native background-safe compass sensor module. Null when unavailable. */
export function getHeadingSensor(): HeadingSensorModule | null {
  if (cached !== undefined) return cached;
  try {
    cached = requireNativeModule("SutuHeading") as HeadingSensorModule;
  } catch {
    cached = null;
  }
  return cached;
}
