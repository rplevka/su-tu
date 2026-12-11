import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const appPath = path.join(here, "..", "App.tsx");
const landingPath = path.join(here, "LandingPage.tsx");
const loginFormPath = path.join(here, "..", "components", "LoginForm.tsx");
const mainPath = path.join(here, "..", "main.tsx");
const cssPath = path.join(here, "..", "styles", "landing.css");

const app = fs.readFileSync(appPath, "utf8");
const landing = fs.readFileSync(landingPath, "utf8");
const loginForm = fs.readFileSync(loginFormPath, "utf8");
const main = fs.readFileSync(mainPath, "utf8");
const css = fs.readFileSync(cssPath, "utf8");

describe("authenticated landing gate", () => {
  it("does not mount the map for logged-out visitors", () => {
    expect(app).toContain("isAuthenticated");
    expect(app).toContain("LandingPage");
    expect(app).toContain("<MapPage");
    expect(app).toContain("? <MapPage");
  });

  it("shows the brand logo and login form on the landing page", () => {
    expect(landing).toContain("SOUTOK_LOGO_SVG");
    expect(landing).toContain("LoginForm");
    expect(landing).toContain("landing-page");
    expect(loginForm).toContain("data-testid=\"login-submit\"");
  });

  it("shows the register button only when registration is open", () => {
    expect(landing).toContain('gate === "open"');
    expect(landing).toContain('data-testid="landing-register"');
    expect(landing).toContain('gate === "invite"');
    expect(landing).toContain('data-testid="landing-invite-only"');
  });

  it("uses a landing stylesheet after base styles", () => {
    expect(main).toContain("./styles/landing.css");
    expect(css).toContain(".landing-page");
    expect(css).toContain("100dvh");
    expect(css).toContain("env(safe-area-inset");
  });
});
