import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { patchPreferences } from "./api";
import {
  DEFAULT_USER_PREFERENCES,
  showTipsOnStartup,
} from "./preferences";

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

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("user preferences API client", () => {
  it("sends PATCH /me/preferences with the bearer token and returns updated preferences", async () => {
    const storage = makeMemStorage();
    storage.setItem("access_token", "test-access");
    vi.stubGlobal("localStorage", storage);
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(
          JSON.stringify({
            id: 1,
            email: "user@example.com",
            display_name: "Tester",
            role: "user",
            created_at: null,
            is_active: true,
            preferences: { show_tips_on_startup: false },
          }),
          { status: 200 },
        );
      }),
    );

    const me = await patchPreferences({ show_tips_on_startup: false });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("/me/preferences");
    expect(calls[0].init?.method).toBe("PATCH");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      show_tips_on_startup: false,
    });
    const headers = (calls[0].init?.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-access");
    expect(me.preferences?.show_tips_on_startup).toBe(false);
  });

  it("defaults startup tips to true when preferences are missing and honors explicit false", () => {
    expect(DEFAULT_USER_PREFERENCES.show_tips_on_startup).toBe(true);
    expect(showTipsOnStartup(undefined)).toBe(true);
    expect(showTipsOnStartup(null)).toBe(true);
    expect(showTipsOnStartup({})).toBe(true);
    expect(showTipsOnStartup({ show_tips_on_startup: true })).toBe(true);
    expect(showTipsOnStartup({ show_tips_on_startup: false })).toBe(false);
  });

  it("surfaces preference validation errors", async () => {
    vi.stubGlobal("localStorage", makeMemStorage());
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: "VALIDATION_ERROR",
              title: "Validation Error",
              detail: "bad boolean",
            }),
            { status: 422 },
          ),
      ),
    );

    await expect(
      patchPreferences({ show_tips_on_startup: "yes" as unknown as boolean }),
    ).rejects.toMatchObject({ status: 422, code: "VALIDATION_ERROR" });
  });
});
