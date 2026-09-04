import { detectLocale, LANG_STORAGE_KEY, type Locale } from "@su-tu/shared";

export { LANG_STORAGE_KEY };
export type { Locale };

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

/** Initial locale from JS navigator language when available, else cs. */
export function getInitialLocale(navigatorLanguage?: string | null): Locale {
  if (navigatorLanguage) return detectLocale(navigatorLanguage);
  try {
    const nav = (globalThis as { navigator?: { language?: string } }).navigator;
    if (nav?.language) return detectLocale(nav.language);
  } catch {
    // ignore
  }
  return "cs";
}

export async function loadStoredLocale(): Promise<Locale | null> {
  try {
    const store = await getStore();
    if (!store?.getItemAsync) return null;
    const raw = await store.getItemAsync(LANG_STORAGE_KEY);
    if (raw === "cs" || raw === "en") return raw;
    return null;
  } catch {
    return null;
  }
}

export async function persistLocale(locale: Locale): Promise<void> {
  try {
    const store = await getStore();
    await store?.setItemAsync?.(LANG_STORAGE_KEY, locale);
  } catch {
    // best-effort only
  }
}
