import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const apiPath = path.join(mobileRoot, "src", "lib", "api.ts");
const appPath = path.join(mobileRoot, "src", "App.tsx");
const sharedRoot = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n");
const enPath = path.join(sharedRoot, "en.ts");
const csPath = path.join(sharedRoot, "cs.ts");

function read(p) {
  return fs.readFileSync(p, "utf-8");
}

function makeMockStore() {
  const m = new Map();
  return {
    async setItemAsync(k, v) {
      m.set(k, v);
    },
    async getItemAsync(k) {
      return m.has(k) ? m.get(k) : null;
    },
    async deleteItemAsync(k) {
      m.delete(k);
    },
  };
}

// Local mirror of src/lib/api.ts fetchAuthConfig so the test proves the
// contract against mocked net without importing expo-secure-store.
async function mockFetchAuthConfig(net, base) {
  const res = await net(`${base}/auth/config`);
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /auth/config failed ${res.status}: ${t.slice(0, 300)}`);
  }
  return await res.json();
}

// Local mirror of src/lib/api.ts register plus login wiring. Keeps the same
// body rules as the shipped function: invite_token only when trimmed token
// is non-empty, then auto-login storing the SecureStore pair.
async function mockRegisterFlow(email, password, displayName, inviteToken, net, store, base) {
  const body = { email, password, display_name: displayName };
  const token = inviteToken?.trim();
  if (token) body.invite_token = token;
  const res = await net(`${base}/auth/register`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Register failed ${res.status} ${t.slice(0, 300)}`);
  }
  const data = await res.json();
  const loginRes = await net(`${base}/auth/login`, {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  if (!loginRes.ok) {
    const t = await loginRes.text().catch(() => "");
    throw new Error(`POST /auth/login failed ${loginRes.status} ${t.slice(0, 300)}`);
  }
  const tokens = await loginRes.json();
  await store.setItemAsync("access_token", tokens.access_token);
  await store.setItemAsync("refresh_token", tokens.refresh_token);
  return data;
}

const BASE = "/api/v1";

describe("mobile auth config helper", () => {
  it("api client exposes fetchAuthConfig plus AuthConfig registration_mode", () => {
    const t = read(apiPath);
    assert.ok(t.includes("export async function fetchAuthConfig"), "missing fetchAuthConfig export");
    assert.ok(t.includes("/auth/config"), "missing GET /auth/config");
    assert.ok(t.includes("AuthConfig"), "missing AuthConfig type");
    assert.ok(t.includes("registration_mode"), "missing registration_mode field");
    assert.ok(t.includes('"open"') && t.includes('"invite"'), "missing open plus invite modes");
    assert.ok(t.includes("RegistrationMode"), "missing RegistrationMode type");
    assert.ok(t.includes("slice(0, 300)"), "config error must include first 300 chars");
  });

  it("returns invite mode from the mocked config endpoint", async () => {
    const calls = [];
    const net = async (url) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ registration_mode: "invite" }), { status: 200 });
    };
    const cfg = await mockFetchAuthConfig(net, BASE);
    assert.equal(cfg.registration_mode, "invite");
    assert.equal(calls.length, 1);
    assert.ok(calls[0].endsWith("/auth/config"), "must call the config endpoint");
  });

  it("returns open mode from the mocked config endpoint", async () => {
    const net = async () =>
      new Response(JSON.stringify({ registration_mode: "open" }), { status: 200 });
    const cfg = await mockFetchAuthConfig(net, BASE);
    assert.equal(cfg.registration_mode, "open");
  });

  it("throws with status when the config endpoint fails", async () => {
    const net = async () => new Response("boom", { status: 503 });
    let msg = "";
    try {
      await mockFetchAuthConfig(net, BASE);
    } catch (e) {
      msg = e.message;
    }
    assert.ok(msg.includes("503"), "config failure must carry the status");
    assert.ok(msg.includes("/auth/config"), "config failure must name the endpoint");
  });
});

describe("mobile register with an invite token", () => {
  it("api client accepts inviteToken and sends trimmed invite_token", () => {
    const t = read(apiPath);
    assert.ok(t.includes("inviteToken?"), "register must accept inviteToken?");
    assert.ok(t.includes("invite_token"), "missing invite_token payload");
    assert.ok(t.includes(".trim()"), "invite token must be trimmed");
    assert.ok(t.includes("inviteToken?.trim()"), "must trim the optional token");
  });

  it("invite mode posts invite_token then auto-logins and stores the pair", async () => {
    const calls = [];
    const net = async (url, init) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      if (u.includes("/auth/register")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        assert.equal(body.email, "invited@example.com");
        assert.equal(body.display_name, "Invited User");
        assert.equal(body.invite_token, "tok-123");
        assert.equal(init?.method, "POST");
        return new Response(
          JSON.stringify({
            id: 21,
            email: "invited@example.com",
            display_name: "Invited User",
            role: "user",
            created_at: null,
          }),
          { status: 201 },
        );
      }
      if (u.includes("/auth/login")) {
        return new Response(
          JSON.stringify({ access_token: "invite-access", refresh_token: "invite-refresh" }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };
    const store = makeMockStore();
    const data = await mockRegisterFlow(
      "invited@example.com",
      "password123",
      "Invited User",
      "  tok-123  ",
      net,
      store,
      BASE,
    );
    assert.equal(data.email, "invited@example.com");
    assert.equal(calls.length, 2);
    assert.ok(calls[0].url.includes("/auth/register"), "first call must be register");
    assert.ok(calls[1].url.includes("/auth/login"), "second call must auto-login");
    assert.equal(await store.getItemAsync("access_token"), "invite-access");
    assert.equal(await store.getItemAsync("refresh_token"), "invite-refresh");
  });

  it("open mode omits invite_token entirely", async () => {
    const bodies = [];
    const net = async (url, init) => {
      if (String(url).includes("/auth/register")) {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ id: 22, email: "open@example.com" }), {
          status: 201,
        });
      }
      return new Response(
        JSON.stringify({ access_token: "a", refresh_token: "r" }),
        { status: 200 },
      );
    };
    await mockRegisterFlow("open@example.com", "password123", "Open User", undefined, net, makeMockStore(), BASE);
    assert.equal(bodies.length, 1);
    assert.equal("invite_token" in bodies[0], false, "open mode must not send invite_token");
    assert.equal(bodies[0].display_name, "Open User");
  });

  it("blank invite code is omitted so the server decides the mode", async () => {
    const bodies = [];
    const net = async (url, init) => {
      if (String(url).includes("/auth/register")) {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ id: 23 }), { status: 201 });
      }
      return new Response(
        JSON.stringify({ access_token: "a", refresh_token: "r" }),
        { status: 200 },
      );
    };
    await mockRegisterFlow("blank@example.com", "password123", "Blank", "   ", net, makeMockStore(), BASE);
    assert.equal("invite_token" in bodies[0], false, "blank code must be omitted");
  });

  it("unusable invite yields 403 inline error with no token and no auto-login", async () => {
    const calls = [];
    const net = async (url) => {
      calls.push(String(url));
      return new Response(
        JSON.stringify({
          code: "INVITE_REQUIRED",
          title: "Forbidden",
          detail: "An invitation is required to register",
        }),
        { status: 403 },
      );
    };
    const store = makeMockStore();
    let msg = "";
    try {
      await mockRegisterFlow("x@example.com", "password123", "X", "", net, store, BASE);
    } catch (e) {
      msg = e.message;
    }
    assert.ok(msg.includes("403"), "invite failure must carry 403");
    assert.ok(msg.includes("INVITE_REQUIRED"), "invite failure must carry INVITE_REQUIRED");
    assert.equal(calls.length, 1);
    assert.equal(await store.getItemAsync("access_token"), null);
    assert.equal(await store.getItemAsync("refresh_token"), null);
  });
});

describe("mobile profile invite code field", () => {
  it("loads auth config when the profile tab opens", () => {
    const t = read(appPath);
    assert.ok(t.includes("fetchAuthConfig"), "App must call fetchAuthConfig");
    const hookIdx = t.indexOf("fetchAuthConfig()");
    assert.ok(hookIdx >= 0, "App must invoke fetchAuthConfig()");
    const slice = t.slice(Math.max(0, hookIdx - 800), hookIdx + 800);
    assert.ok(slice.includes("activeTab"), "config load must be gated on the profile tab");
    assert.ok(slice.includes("profile"), "config load must reference the profile tab");
    assert.ok(t.includes("setRegistrationMode"), "must store the registration mode");
    assert.ok(t.includes("RegistrationMode"), "must type the registration mode");
  });

  it("keeps register state plus submit wiring for the invite code", () => {
    const t = read(appPath);
    assert.ok(t.includes("registerInviteCode"), "missing registerInviteCode state");
    assert.ok(t.includes("setRegisterInviteCode"), "missing registerInviteCode setter");
    const regIdx = t.indexOf("const handleRegister");
    assert.ok(regIdx >= 0, "missing handleRegister");
    const regSlice = t.slice(regIdx, regIdx + 1400);
    assert.ok(regSlice.includes("registerInviteCode.trim()"), "must pass the trimmed invite code");
    assert.ok(regSlice.includes("register("), "must call register(");
    assert.ok(t.includes("register-invite-code"), "missing register-invite-code field");
    assert.ok(t.includes("register-invite-hint"), "missing register-invite-hint copy");
  });

  it("never forwards a leftover invite code in open mode", () => {
    const t = read(appPath);
    const regIdx = t.indexOf("const handleRegister");
    assert.ok(regIdx >= 0, "missing handleRegister");
    const regSlice = t.slice(regIdx, regIdx + 1400);
    assert.ok(
      regSlice.includes('registrationMode === "invite" ? registerInviteCode.trim() : ""'),
      "register payload must gate the invite code on invite mode",
    );
    const hookIdx = t.indexOf("fetchAuthConfig()");
    const hookSlice = t.slice(Math.max(0, hookIdx - 400), hookIdx + 900);
    assert.ok(
      hookSlice.includes('cfg.registration_mode !== "invite"') &&
        hookSlice.includes("setRegisterInviteCode(\"\")"),
      "leaving invite mode must clear the hidden code",
    );
  });

  it("offers a retry control for a failed config load", () => {
    const t = read(appPath);
    assert.ok(t.includes("register-config-retry"), "missing register-config-retry");
    const errIdx = t.indexOf("register-config-error");
    const errSlice = t.slice(errIdx, errIdx + 900);
    assert.ok(errSlice.includes("setConfigRefresh"), "retry must bump configRefresh");
    assert.ok(errSlice.includes("registrationModeLoading"), "retry must show its loading state");
    const hookIdx = t.indexOf("fetchAuthConfig()");
    const hookSlice = t.slice(Math.max(0, hookIdx - 700), hookIdx + 700);
    assert.ok(
      hookSlice.includes("activeTab, configRefresh"),
      "config effect must refetch when retry bumps configRefresh",
    );
  });

  it("shows the invite code field only in invite mode", () => {
    const t = read(appPath);
    const fieldIdx = t.indexOf("register-invite-code");
    assert.ok(fieldIdx >= 0, "missing invite code field");
    const before = t.slice(Math.max(0, fieldIdx - 900), fieldIdx);
    assert.ok(
      before.includes('registrationMode === "invite"'),
      "invite field must be guarded by invite mode",
    );
    assert.ok(t.includes("register-form"), "register form must stay");
  });

  it("keeps the open-mode form unchanged", () => {
    const t = read(appPath);
    assert.ok(t.includes("register-email"), "missing register-email");
    assert.ok(t.includes("register-password"), "missing register-password");
    assert.ok(t.includes("register-displayname"), "missing register-displayname");
    assert.ok(t.includes("register-submit"), "missing register-submit");
    assert.ok(t.includes("handleRegister"), "missing handleRegister");
    assert.ok(t.includes("register("), "missing register call");
    assert.ok(t.includes("fetchMyVisits"), "register must still refetch visits");
    assert.ok(t.includes("fetchStats"), "register must still refetch stats");
    assert.ok(t.includes("register-error"), "must keep inline register-error");
  });

  it("shows a config failure message instead of guessing a mode", () => {
    const t = read(appPath);
    assert.ok(t.includes("register-config-error"), "missing register-config-error");
    assert.ok(
      t.includes("register.configFailed"),
      "config failure must use the register.configFailed i18n key",
    );
  });

  it("clears the invite code on logout", () => {
    const t = read(appPath);
    const logoutIdx = t.indexOf("const handleLogout");
    assert.ok(logoutIdx >= 0, "missing handleLogout");
    const slice = t.slice(logoutIdx, logoutIdx + 1200);
    assert.ok(slice.includes("setRegisterInviteCode"), "logout must clear the invite code");
  });
});

describe("mobile invite i18n keys", () => {
  it("has invite code keys in English and Czech", () => {
    const en = read(enPath);
    const cs = read(csPath);
    for (const key of ["auth.inviteCode", "auth.inviteCodeHint"]) {
      assert.ok(en.includes(`"${key}"`), `en missing ${key}`);
      assert.ok(cs.includes(`"${key}"`), `cs missing ${key}`);
    }
    assert.ok(en.includes("auth.inviteRequired"), "en must keep the invite required copy");
    assert.ok(cs.includes("auth.inviteRequired"), "cs must keep the invite required copy");
  });

  it("keeps en and cs invite key sets aligned", () => {
    const readKeys = (p) =>
      [...read(p).matchAll(/"([^"]+)":/g)]
        .map((m) => m[1])
        .filter((k) => k.startsWith("auth.invite") || k === "register.configFailed");
    assert.deepEqual(readKeys(enPath), readKeys(csPath));
  });

  it("has retry copy in English and Czech to match the retry control", () => {
    const en = read(enPath);
    const cs = read(csPath);
    for (const key of ["auth.configRetry", "auth.configRetrying"]) {
      assert.ok(en.includes(`"${key}"`), `en missing ${key}`);
      assert.ok(cs.includes(`"${key}"`), `cs missing ${key}`);
    }
  });
});
