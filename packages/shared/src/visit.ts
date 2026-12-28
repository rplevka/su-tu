import type { I18nKey } from "./i18n";

export type TransportMode = "walk" | "bike" | "car" | "raft";

export const TRANSPORT_MODES: ReadonlyArray<{
  value: TransportMode;
  emoji: string;
  labelKey: I18nKey;
}> = [
  { value: "walk", emoji: "🥾", labelKey: "detail.transportWalk" },
  { value: "bike", emoji: "🚲", labelKey: "detail.transportBike" },
  { value: "car", emoji: "🚗", labelKey: "detail.transportCar" },
  { value: "raft", emoji: "🛶", labelKey: "detail.transportRaft" },
];
