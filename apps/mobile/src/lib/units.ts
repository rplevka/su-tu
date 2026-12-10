export type Units = "metric" | "imperial";

export const UNITS_STORAGE_KEY = "units_preference";

type StoreLike = {
  getItemAsync?: (key: string) => Promise<string | null>;
  setItemAsync?: (key: string, value: string) => Promise<void>;
};

function getTestMockStore(): StoreLike | null {
  const g = globalThis as Record<string, unknown>;
  const a = g.expoSecureStoreMock as StoreLike | undefined;
  if (a && typeof a.getItemAsync === "function") return a;
  const b = g.__expoSecureStoreMock as StoreLike | undefined;
  if (b && typeof b.getItemAsync === "function") return b;
  return null;
}

async function getStore(): Promise<StoreLike | null> {
  const mock = getTestMockStore();
  if (mock) return mock;
  try {
    const mod = (await import("expo-secure-store")) as unknown as StoreLike;
    if (typeof mod.getItemAsync === "function") return mod;
  } catch {
    // no SecureStore in this env (node tests)
  }
  return null;
}

export function getInitialUnits(): Units {
  return "metric";
}

export async function loadStoredUnits(): Promise<Units | null> {
  try {
    const store = await getStore();
    if (!store?.getItemAsync) return null;
    const raw = await store.getItemAsync(UNITS_STORAGE_KEY);
    if (raw === "metric" || raw === "imperial") return raw;
    return null;
  } catch {
    return null;
  }
}

export async function persistUnits(units: Units): Promise<void> {
  try {
    const store = await getStore();
    await store?.setItemAsync?.(UNITS_STORAGE_KEY, units);
  } catch {
    // best-effort only
  }
}

function trimZero(value: string): string {
  return value.replace(/\.0$/, "");
}

/** Human distance: meters below 1 km, otherwise km or miles. */
export function formatDistance(meters: number, units: Units = "metric"): string {
  if (!Number.isFinite(meters) || meters < 0) return "";
  if (units === "imperial") {
    const feet = meters * 3.28084;
    if (feet < 1000) return `${Math.round(feet)} ft`;
    const miles = meters / 1609.344;
    return `${trimZero(miles.toFixed(1))} mi`;
  }
  if (meters < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  const digits = km < 10 ? 1 : 0;
  return `${trimZero(km.toFixed(digits))} km`;
}
