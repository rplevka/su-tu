export const SHOW_TIPS_STORAGE_KEY = "show_tips_on_startup";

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
    // no SecureStore in this env (node tests) - fall through to null
  }
  return null;
}

/** Parse a stored local preference with a default of true. */
export function parseShowTipsPreference(
  raw: string | null | undefined,
  fallback = true,
): boolean {
  if (raw === "false" || raw === "0") return false;
  if (raw === "true" || raw === "1") return true;
  return fallback;
}

/** Read the device-local startup tips preference; null when no value is stored. */
export async function loadStoredShowTips(): Promise<boolean | null> {
  try {
    const store = await getStore();
    if (!store?.getItemAsync) return null;
    const raw = await store.getItemAsync(SHOW_TIPS_STORAGE_KEY);
    if (raw == null) return null;
    return parseShowTipsPreference(raw);
  } catch {
    return null;
  }
}

/** Persist the device-local startup tips preference. Best effort only. */
export async function persistShowTips(enabled: boolean): Promise<void> {
  try {
    const store = await getStore();
    await store?.setItemAsync?.(SHOW_TIPS_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // best-effort only
  }
}
