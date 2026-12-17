// @ts-nocheck
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { en, cs } from "@su-tu/shared";
import {
  fetchAuthConfig,
  validateInvitation,
  createInvitation,
  listInvitations,
  revokeInvitation,
  register,
} from "../lib/api";
import { parseInviteToken, readInviteFragmentOnce, EMPTY_INVITE_READ, normalizeManualInviteCode } from "./RegisterPage";
import { registrationGate } from "../lib/registrationMode";

const here = path.dirname(fileURLToPath(import.meta.url));
const webSrc = path.resolve(here, "..");
const registerPath = path.join(webSrc, "routes", "RegisterPage.tsx");
const appPath = path.join(webSrc, "App.tsx");
const profilePath = path.join(webSrc, "routes", "ProfilePage.tsx");
const adminPath = path.join(webSrc, "routes", "AdminPage.tsx");
const apiPath = path.join(webSrc, "lib", "api.ts");
const hookPath = path.join(webSrc, "hooks", "useAuthConfig.ts");
const cssPath = path.join(webSrc, "index.css");
const sharedDir = path.resolve(webSrc, "..", "..", "..", "packages", "shared", "src", "i18n");
const sharedEnPath = path.join(sharedDir, "en.ts");
const sharedCsPath = path.join(sharedDir, "cs.ts");

function read(p: string): string {
  return fs.readFileSync(p, "utf-8");
}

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

const invitationItem = {
  id: 7,
  role: "user",
  email: "friend@example.com",
  note: "for a friend",
  status: "pending",
  created_by: "admin@example.com",
  used_by: null,
  created_at: "2026-01-01T10:00:00Z",
  expires_at: "2026-01-08T10:00:00Z",
  used_at: null,
  revoked_at: null,
};

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("invitation api client (api.ts)", () => {
  it("fetchAuthConfig reads GET /auth/config and returns the registration mode", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(String(url));
        return new Response(JSON.stringify({ registration_mode: "invite" }), { status: 200 });
      }),
    );
    const cfg = await fetchAuthConfig();
    expect(cfg.registration_mode).toBe("invite");
    expect(calls.length).toBe(1);
    expect(calls[0]).toContain("/auth/config");
    expect(calls[0]).not.toContain("?");
  });

  it("fetchAuthConfig throws with status plus body slice on failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("boom", { status: 500 })),
    );
    await expect(fetchAuthConfig()).rejects.toThrow(/500/);
  });

  it("validateInvitation posts the token to /auth/invitations/validate", async () => {
    const seen: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        seen.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
        return new Response(
          JSON.stringify({
            valid: true,
            email: "friend@example.com",
            expires_at: "2026-01-08T10:00:00Z",
          }),
          { status: 200 },
        );
      }),
    );
    const result = await validateInvitation("tok-123");
    expect(result.valid).toBe(true);
    expect(result.email).toBe("friend@example.com");
    expect(seen.length).toBe(1);
    expect(seen[0].url).toContain("/auth/invitations/validate");
    expect(seen[0].body).toEqual({ token: "tok-123" });
  });

  it("validateInvitation returns invalid plus reason without throwing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ valid: false, reason: "expired" }), { status: 200 })),
    );
    const result = await validateInvitation("tok-old");
    expect(result.valid).toBe(false);
    expect(result.reason).toBe("expired");
  });

  it("createInvitation posts role, email, expiry and note to /admin/invitations", async () => {
    const seen: Array<{ url: string; body: Record<string, unknown>; method?: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        seen.push({
          url: String(url),
          body: JSON.parse(String(init?.body ?? "{}")),
          method: init?.method,
        });
        return new Response(
          JSON.stringify({
            id: 7,
            url: "http://localhost:15173/register#invite=tok-123",
            role: "user",
            email: "friend@example.com",
            expires_at: "2026-01-08T10:00:00Z",
            created_at: "2026-01-01T10:00:00Z",
          }),
          { status: 201 },
        );
      }),
    );
    const created = await createInvitation({
      role: "admin",
      email: "friend@example.com",
      expires_in_days: 3,
      note: "for a friend",
    });
    expect(created.url).toContain("/register#invite=");
    expect(seen.length).toBe(1);
    expect(seen[0].url).toContain("/admin/invitations");
    expect(seen[0].method).toBe("POST");
    expect(seen[0].body).toEqual({
      role: "admin",
      email: "friend@example.com",
      expires_in_days: 3,
      note: "for a friend",
    });
  });

  it("createInvitation omits blank email and note", async () => {
    let body: Record<string, unknown> = {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        body = JSON.parse(String(init?.body ?? "{}"));
        return new Response(JSON.stringify({ id: 1, url: "u" }), { status: 201 });
      }),
    );
    await createInvitation({ email: "   ", note: "" });
    expect("email" in body).toBe(false);
    expect("note" in body).toBe(false);
  });

  it("listInvitations sends status, limit and offset then returns items", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(String(url));
        return new Response(
          JSON.stringify({ items: [invitationItem], total: 1, limit: 50, offset: 0 }),
          { status: 200 },
        );
      }),
    );
    const data = await listInvitations({ status: "pending", limit: 50, offset: 0 });
    expect(data.items.length).toBe(1);
    expect(data.items[0].status).toBe("pending");
    expect(urls[0]).toContain("/admin/invitations");
    expect(urls[0]).toContain("status=pending");
    expect(urls[0]).toContain("limit=50");
    expect(urls[0]).toContain("offset=0");
  });

  it("revokeInvitation posts to /admin/invitations/{id}/revoke", async () => {
    const calls: Array<{ url: string; method?: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), method: init?.method });
        return new Response(
          JSON.stringify({ invitation: { ...invitationItem, status: "revoked" } }),
          { status: 200 },
        );
      }),
    );
    const revoked = await revokeInvitation(7);
    expect(revoked.status).toBe("revoked");
    expect(calls.length).toBe(1);
    expect(calls[0].url).toContain("/admin/invitations/7/revoke");
    expect(calls[0].method).toBe("POST");
  });

  it("revokeInvitation surfaces a 409 conflict as an error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("already used", { status: 409 })),
    );
    await expect(revokeInvitation(9)).rejects.toThrow(/409/);
  });
});

describe("register api client with invite token", () => {
  it("posts invite_token in the register body then auto-logins", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("localStorage", makeMemStorage());
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
        if (String(url).includes("/auth/register")) {
          return new Response(
            JSON.stringify({
              id: 5,
              email: "friend@example.com",
              display_name: "Friend",
              role: "user",
              created_at: null,
            }),
            { status: 201 },
          );
        }
        return new Response(
          JSON.stringify({ access_token: "a-1", refresh_token: "r-1" }),
          { status: 200 },
        );
      }),
    );
    const created = await register("friend@example.com", "password123", "Friend", "tok-123");
    expect(created.id).toBe(5);
    expect(calls.length).toBe(2);
    expect(calls[0].url).toContain("/auth/register");
    expect(calls[0].body.invite_token).toBe("tok-123");
    expect(calls[1].url).toContain("/auth/login");
  });

  it("omits invite_token when no token is given so open mode still works", async () => {
    let body: Record<string, unknown> = {};
    vi.stubGlobal("localStorage", makeMemStorage());
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).includes("/auth/register")) {
          body = JSON.parse(String(init?.body ?? "{}"));
          return new Response(
            JSON.stringify({ id: 6, email: "a@b.cz", display_name: "A", role: "user", created_at: null }),
            { status: 201 },
          );
        }
        return new Response(JSON.stringify({ access_token: "a", refresh_token: "r" }), { status: 200 });
      }),
    );
    await register("a@b.cz", "password123", "A");
    expect("invite_token" in body).toBe(false);
  });

  it("surfaces a 410 used invitation as an inline error with no tokens stored", async () => {
    vi.stubGlobal("localStorage", makeMemStorage());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ code: "INVITATION_USED", title: "Gone", detail: "Invitation already used" }),
          { status: 410 },
        ),
      ),
    );
    let msg = "";
    try {
      await register("friend@example.com", "password123", "Friend", "tok-used");
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain("410");
    expect(msg).toContain("INVITATION_USED");
    const store = globalThis as unknown as { localStorage: { getItem: (k: string) => string | null } };
    expect(store.localStorage.getItem("access_token")).toBe(null);
  });
});

describe("invite fragment parsing", () => {
  it("reads the token from #invite=<token>", () => {
    expect(parseInviteToken("#invite=tok-123")).toBe("tok-123");
  });

  it("returns null for empty, missing or malformed fragments", () => {
    expect(parseInviteToken("")).toBe(null);
    expect(parseInviteToken(null)).toBe(null);
    expect(parseInviteToken(undefined)).toBe(null);
    expect(parseInviteToken("#")).toBe(null);
    expect(parseInviteToken("#invite=")).toBe(null);
    expect(parseInviteToken("#invite=%20%20")).toBe(null);
    expect(parseInviteToken("#other=1")).toBe(null);
  });

  it("finds invite among other fragment params and decodes it", () => {
    expect(parseInviteToken("#lang=en&invite=tok-456")).toBe("tok-456");
    expect(parseInviteToken("#invite=a%2Bb%3D")).toBe("a+b=");
  });

  it("trims surrounding whitespace", () => {
    expect(parseInviteToken("#invite=%20tok-789%20")).toBe("tok-789");
  });
});

describe("register route and page", () => {
  it("App registers the /register route", () => {
    const app = read(appPath);
    expect(app).toContain("RegisterPage");
    expect(app).toContain('"/register"');
  });

  it("RegisterPage reads the hash fragment and clears it with replaceState", () => {
    const src = read(registerPath);
    expect(src).toContain("window.location.hash");
    expect(src).toContain("history.replaceState");
    expect(src).toContain("parseInviteToken");
    expect(src).not.toContain("searchParams.get(\"invite\")");
  });

  it("RegisterPage validates the token and submits it through register", () => {
    const src = read(registerPath);
    expect(src).toContain("validateInvitation");
    expect(src).toContain("register(");
    expect(src).toContain("token");
    expect(src).toContain("register-page");
    expect(src).toContain("invite-loading");
    expect(src).toContain("invite-invalid");
    expect(src).toContain("invite-error");
    expect(src).toContain("register-email");
    expect(src).toContain("register-password");
    expect(src).toContain("register-displayname");
    expect(src).toContain("register-submit");
    expect(src).toContain("register-error");
  });

  it("RegisterPage handles invite mode without a token and open mode with the inline form", () => {
    const src = read(registerPath);
    expect(src).toContain("useAuthConfig");
    expect(src).toContain("registrationGate");
    expect(src).toContain("auth.inviteRequired");
    expect(src).toContain("auth.openHint");
  });

  it("RegisterPage prefills and locks the bound email plus shows the expiry", () => {
    const src = read(registerPath);
    expect(src).toContain("validation.email");
    expect(src).toContain("expires_at");
    expect(src).toContain("auth.inviteEmailLocked");
    expect(src).toContain("auth.inviteExpires");
  });

  it("useAuthConfig hook wraps fetchAuthConfig", () => {
    expect(fs.existsSync(hookPath)).toBe(true);
    const src = read(hookPath);
    expect(src).toContain("fetchAuthConfig");
    expect(src).toContain("useQuery");
  });

  it("never puts the invite token in the query string", () => {
    const src = read(registerPath);
    const admin = read(adminPath);
    const api = read(apiPath);
    expect(src).not.toContain("?invite=");
    expect(admin).not.toContain("?invite=");
    expect(api).not.toContain("?invite=");
    expect(src).toContain("#invite=");
  });

  it("has styles for the register page", () => {
    const css = read(cssPath);
    expect(css).toContain(".register-page");
    expect(css).toContain(".register-card");
  });
});

describe("profile registration entry point in invite mode", () => {
  it("links to /register when registration_mode is invite", () => {
    const src = read(profilePath);
    expect(src).toContain("useAuthConfig");
    expect(src).toContain("registrationGate");
    expect(src).toContain('"/register"');
    expect(src).toContain("auth.inviteOnly");
    expect(src).toContain("auth.inviteRegisterLink");
    expect(src).toContain("invite-register-link");
  });

  it("keeps the inline open-mode register form", () => {
    const src = read(profilePath);
    expect(src).toContain("<RegisterForm");
    expect(src).toContain("register-form");
    const loggedOutIdx = src.indexOf("if (!authed)");
    const slice = src.slice(loggedOutIdx, loggedOutIdx + 2000);
    expect(slice.includes("<RegisterForm")).toBe(true);
  });
});

describe("admin invitations section", () => {
  it("wires the invitation api functions", () => {
    const src = read(adminPath);
    for (const fn of ["createInvitation", "listInvitations", "revokeInvitation"]) {
      expect(src).toContain(fn);
    }
  });

  it("renders create fields, the one-time url plus copy and revoke actions", () => {
    const src = read(adminPath);
    for (const id of [
      "invitations-section",
      "invitation-role",
      "invitation-email",
      "invitation-expiry",
      "invitation-note",
      "invitation-create",
      "invitation-url",
      "invitation-copy",
      "invitation-list",
      "invitation-revoke-",
      "invitation-error",
      "invitation-success",
      "invitation-filter",
    ]) {
      expect(src).toContain(id);
    }
    expect(src).toContain("clipboard");
  });

  it("lists status, role, email, created, expires and used by columns", () => {
    const src = read(adminPath);
    for (const key of [
      "admin.invitationStatus",
      "admin.invitationRole",
      "admin.invitationEmail",
      "admin.invitationCreated",
      "admin.invitationExpires",
      "admin.invitationUsedBy",
    ]) {
      expect(src).toContain(key);
    }
  });

  it("loads invitations for admins only", () => {
    const src = read(adminPath);
    const guardIdx = src.indexOf('if (me?.role !== "admin") return;');
    expect(guardIdx).toBeGreaterThan(-1);
    const invokeIdx = src.indexOf("void loadInvitations()", guardIdx);
    expect(invokeIdx).toBeGreaterThan(guardIdx);
  });
});

describe("invite fragment survives a StrictMode effect re-run", () => {
  it("keeps the first token when the mount effect runs again on a cleared fragment", () => {
    const first = readInviteFragmentOnce("#invite=tok-strict", EMPTY_INVITE_READ);
    expect(first.token).toBe("tok-strict");
    // React StrictMode runs mount effects twice. The second run sees the
    // fragment already cleared, and must keep the token from the first run.
    const second = readInviteFragmentOnce("", first);
    expect(second).toBe(first);
    expect(second.token).toBe("tok-strict");
  });

  it("keeps a null token stable when there was no fragment at all", () => {
    const first = readInviteFragmentOnce("", EMPTY_INVITE_READ);
    expect(first.token).toBe(null);
    expect(readInviteFragmentOnce("#invite=tok-late", first).token).toBe(null);
  });

  it("RegisterPage parses in a lazy initializer and guards the clear with a ref", () => {
    const src = read(registerPath);
    expect(src).toContain("useState<InviteReadState>");
    expect(src).toContain("readInviteFragmentOnce");
    expect(src).toContain("useRef(false)");
    expect(src).toContain("clearedRef.current");
  });
});

describe("manual invite code fallback", () => {
  it("normalizes a pasted code, whitespace and a copied invite link", () => {
    expect(normalizeManualInviteCode("  tok-123  ")).toBe("tok-123");
    expect(normalizeManualInviteCode("tok-123")).toBe("tok-123");
    expect(normalizeManualInviteCode("http://localhost:15173/register#invite=tok-456")).toBe("tok-456");
    expect(normalizeManualInviteCode("#invite=tok-789")).toBe("tok-789");
    expect(normalizeManualInviteCode("#lang=en&invite=tok-abc")).toBe("tok-abc");
  });

  it("rejects an empty or unusable manual code", () => {
    expect(normalizeManualInviteCode("")).toBe(null);
    expect(normalizeManualInviteCode("   ")).toBe(null);
    expect(normalizeManualInviteCode("#invite=")).toBe(null);
  });

  it("offers the manual field in invite mode without a token", () => {
    const src = read(registerPath);
    const inviteIdx = src.indexOf('gate === "invite"');
    expect(inviteIdx).toBeGreaterThan(-1);
    const slice = src.slice(inviteIdx, inviteIdx + 700);
    expect(slice).toContain("InviteCodeForm");
    expect(slice).toContain("invite-required");
  });

  it("submits a manual code into the same validation and register path", () => {
    const src = read(registerPath);
    expect(src).toContain("normalizeManualInviteCode");
    expect(src).toContain("invite-code-form");
    expect(src).toContain("invite-code-input");
    expect(src).toContain("invite-code-submit");
    expect(src).toContain("setInvite({ token: next, read: true })");
    expect(src).toContain("register.inviteCodeSubmit");
  });

  it("offers retry plus the manual field after a transient validation failure", () => {
    const src = read(registerPath);
    const errorIdx = src.indexOf('data-testid="invite-error"');
    expect(errorIdx).toBeGreaterThan(-1);
    const slice = src.slice(errorIdx, errorIdx + 900);
    expect(slice).toContain("invite-retry");
    expect(slice).toContain("retryValidation");
    expect(slice).toContain("InviteCodeForm");
  });

  it("re-runs validation for an unchanged in-memory token on retry", () => {
    const src = read(registerPath);
    expect(src).toContain("validationRun");
    expect(src).toContain("setValidationRun((run) => run + 1)");
    expect(src).toContain("}, [token, validationRun, t]);");
  });
});

describe("registration mode gate", () => {
  it("never reports open while the config is loading or failed", () => {
    expect(registrationGate({ isLoading: true, isError: false, data: undefined })).toBe("loading");
    expect(registrationGate({ isLoading: false, isError: true, data: undefined })).toBe("error");
    expect(registrationGate({ isLoading: true, isError: true, data: undefined })).toBe("error");
  });

  it("reports the configured mode once data arrives", () => {
    expect(registrationGate({ isLoading: false, isError: false, data: { registration_mode: "invite" } })).toBe(
      "invite",
    );
    expect(registrationGate({ isLoading: false, isError: false, data: { registration_mode: "open" } })).toBe("open");
  });

  it("keeps data authoritative even when a refetch is loading or failing", () => {
    expect(registrationGate({ isLoading: true, isError: true, data: { registration_mode: "invite" } })).toBe("invite");
  });

  it("RegisterPage renders no form until the mode is known", () => {
    const src = read(registerPath);
    expect(src).toContain("registrationGate");
    expect(src).toContain("config-loading");
    expect(src).toContain("config-error");
    expect(src).toContain("register.configFailed");
    const formIdx = src.indexOf("<RegisterForm onSuccess={handleDone} />");
    expect(formIdx).toBeGreaterThan(-1);
    const gateIdx = src.indexOf('gate === "open"', formIdx - 400);
    expect(gateIdx).toBeGreaterThan(-1);
    expect(gateIdx).toBeLessThan(formIdx);
  });

  it("ProfilePage shows a placeholder instead of the inline form while the mode is unknown", () => {
    const src = read(profilePath);
    expect(src).toContain("registrationGate");
    expect(src).toContain("register-mode-loading");
    expect(src).toContain("register-mode-error");
    expect(src).toContain("register.configFailed");
  });
});

describe("localized invitation status labels", () => {
  it("has status label keys in both languages", () => {
    for (const key of [
      "admin.invitationStatusPending",
      "admin.invitationStatusUsed",
      "admin.invitationStatusRevoked",
      "admin.invitationStatusExpired",
    ]) {
      expect(Object.prototype.hasOwnProperty.call(en, key)).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(cs, key)).toBe(true);
    }
    expect(en["admin.invitationStatusPending"]).toBe("Pending");
    expect(en["admin.invitationStatusUsed"]).toBe("Used");
    expect(en["admin.invitationStatusRevoked"]).toBe("Revoked");
    expect(en["admin.invitationStatusExpired"]).toBe("Expired");
    expect(cs["admin.invitationStatusPending"]).toBe("Ceka");
    expect(cs["admin.invitationStatusUsed"]).toBe("Pouzita");
    expect(cs["admin.invitationStatusRevoked"]).toBe("Zrusena");
    expect(cs["admin.invitationStatusExpired"]).toBe("Vyprsela");
  });

  it("uses the label keys in filter options and table cells", () => {
    const src = read(adminPath);
    for (const key of [
      "admin.invitationStatusPending",
      "admin.invitationStatusUsed",
      "admin.invitationStatusRevoked",
      "admin.invitationStatusExpired",
    ]) {
      expect(src).toContain(key);
    }
    expect(src).toContain("invitationStatusLabel");
    expect(src).not.toContain(">pending<");
    expect(src).not.toContain(">used<");
    expect(src).not.toContain(">revoked<");
    expect(src).not.toContain(">expired<");
  });
});

describe("admin invitation list heading", () => {
  it("uses a proper list heading instead of the refresh label", () => {
    const src = read(adminPath);
    expect(src).toContain("admin.invitationListHeading");
    expect(src).not.toContain("admin.invitationListTitle");
    expect(read(sharedEnPath)).toContain('"admin.invitationListHeading": "Issued invitations"');
    expect(read(sharedCsPath)).toContain('"admin.invitationListHeading": "Vydane pozvanky"');
    expect(en["admin.invitationListHeading"]).toBe("Issued invitations");
    expect(cs["admin.invitationListHeading"]).toBe("Vydane pozvanky");
  });
});

describe("i18n parity for invite registration", () => {
  it("en and cs expose the same key set", () => {
    const enKeys = Object.keys(en).sort();
    const csKeys = Object.keys(cs).sort();
    expect(csKeys).toEqual(enKeys);
  });

  it("has register, invite and admin invitation keys in both languages", () => {
    const required = [
      "register.title",
      "register.subtitle",
      "register.loading",
      "register.invalidTitle",
      "register.reasonInvalid",
      "register.reasonUsed",
      "register.reasonRevoked",
      "register.reasonExpired",
      "register.checkFailed",
      "register.configFailed",
      "register.success",
      "register.goToProfile",
      "register.backHome",
      "register.inviteCodeSubmit",
      "auth.inviteRequired",
      "auth.openHint",
      "auth.inviteOnly",
      "auth.inviteRegisterLink",
      "auth.inviteEmailLocked",
      "auth.inviteExpires",
      "admin.invitationsTitle",
      "admin.invitationsDesc",
      "admin.invitationRole",
      "admin.invitationEmail",
      "admin.invitationExpiry",
      "admin.invitationNote",
      "admin.invitationCreate",
      "admin.invitationCreating",
      "admin.invitationUrl",
      "admin.invitationCopy",
      "admin.invitationCopied",
      "admin.invitationListHeading",
      "admin.invitationRefresh",
      "admin.invitationEmpty",
      "admin.invitationStatus",
      "admin.invitationStatusPending",
      "admin.invitationStatusUsed",
      "admin.invitationStatusRevoked",
      "admin.invitationStatusExpired",
      "admin.invitationCreated",
      "admin.invitationExpires",
      "admin.invitationUsedBy",
      "admin.invitationRevoke",
      "admin.invitationRevoked",
      "admin.invitationCreatedMsg",
      "admin.invitationFilter",
      "admin.invitationRoleUser",
      "admin.invitationRoleAdmin",
      "admin.invitationUrlOnce",
    ];
    for (const key of required) {
      expect(Object.prototype.hasOwnProperty.call(en, key)).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(cs, key)).toBe(true);
      expect(String(en[key]).length).toBeGreaterThan(0);
      expect(String(cs[key]).length).toBeGreaterThan(0);
    }
  });

  it("keeps both dictionaries free of em dashes", () => {
    const enSrc = read(sharedEnPath);
    const csSrc = read(sharedCsPath);
    expect(enSrc.includes("\u2014")).toBe(false);
    expect(csSrc.includes("\u2014")).toBe(false);
  });
});
