import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SHOW_TIPS_PENDING_SYNC_KEY,
  SHOW_TIPS_STORAGE_KEY,
  loadLocalShowTips,
  loadLocalShowTipsPendingSync,
  parseShowTipsPreference,
  persistLocalShowTips,
  persistLocalShowTipsPendingSync,
  resolveShowTipsPreference,
} from "./tipsPreference";

function makeMemStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => {
      m.set(k, v);
    },
    removeItem: (k: string) => {
      m.delete(k);
    },
    clear: () => {
      m.clear();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("web local startup tips preference", () => {
  it("parses stored booleans with default true", () => {
    expect(parseShowTipsPreference(null)).toBe(true);
    expect(parseShowTipsPreference(undefined)).toBe(true);
    expect(parseShowTipsPreference("true")).toBe(true);
    expect(parseShowTipsPreference("1")).toBe(true);
    expect(parseShowTipsPreference(true)).toBe(true);
    expect(parseShowTipsPreference("false")).toBe(false);
    expect(parseShowTipsPreference("0")).toBe(false);
    expect(parseShowTipsPreference(false)).toBe(false);
    expect(parseShowTipsPreference("garbage", false)).toBe(false);
    expect(parseShowTipsPreference("garbage")).toBe(true);
  });

  it("loads and persists the device fallback", () => {
    const storage = makeMemStorage();
    vi.stubGlobal("localStorage", storage);
    expect(loadLocalShowTips()).toBe(true);
    persistLocalShowTips(false);
    expect(storage.getItem(SHOW_TIPS_STORAGE_KEY)).toBe("false");
    expect(loadLocalShowTips()).toBe(false);
    persistLocalShowTips(true);
    expect(loadLocalShowTips()).toBe(true);
  });

  it("falls back to true when localStorage throws", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(loadLocalShowTips()).toBe(true);
    expect(() => persistLocalShowTips(false)).not.toThrow();
    expect(loadLocalShowTipsPendingSync()).toBe(false);
    expect(() => persistLocalShowTipsPendingSync(true)).not.toThrow();
  });

  it("resolves account precedence, missing-account default, and pending local override", () => {
    expect(
      resolveShowTipsPreference({
        authed: false,
        meLoaded: false,
        pendingSync: false,
        localValue: false,
      }),
    ).toBe(false);
    expect(
      resolveShowTipsPreference({
        authed: true,
        meLoaded: true,
        accountValue: false,
        pendingSync: false,
        localValue: true,
      }),
    ).toBe(false);
    expect(
      resolveShowTipsPreference({
        authed: true,
        meLoaded: true,
        accountValue: undefined,
        pendingSync: false,
        localValue: false,
      }),
    ).toBe(true);
    expect(
      resolveShowTipsPreference({
        authed: true,
        meLoaded: true,
        accountValue: true,
        pendingSync: true,
        localValue: false,
      }),
    ).toBe(false);
    expect(
      resolveShowTipsPreference({
        authed: true,
        meLoaded: false,
        accountValue: undefined,
        pendingSync: false,
        localValue: false,
      }),
    ).toBe(false);
  });

  it("persists the pending sync marker", () => {
    const storage = makeMemStorage();
    vi.stubGlobal("localStorage", storage);
    expect(loadLocalShowTipsPendingSync()).toBe(false);
    persistLocalShowTipsPendingSync(true);
    expect(storage.getItem(SHOW_TIPS_PENDING_SYNC_KEY)).toBe("true");
    expect(loadLocalShowTipsPendingSync()).toBe(true);
    persistLocalShowTipsPendingSync(false);
    expect(loadLocalShowTipsPendingSync()).toBe(false);
  });
});
