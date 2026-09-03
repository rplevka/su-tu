// Design tokens - shared colors/icons per category (§9.4)
// Web consumes via tailwind, mobile via style objects. Keep consistent.

export const categoryTokens = {
  soutok: {
    color: "#1e40af",
    icon: "confluence",
    label: "Soutok",
    defaultRadiusM: 50,
  },
  pramen: {
    color: "#0e7490",
    icon: "droplet",
    label: "Pramen",
    defaultRadiusM: 30,
  },
} as const;

export type CategoryTokenKey = keyof typeof categoryTokens;
