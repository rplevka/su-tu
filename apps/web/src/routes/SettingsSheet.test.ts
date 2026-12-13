// @ts-nocheck
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const components = path.join(here, "..", "components");
const routes = path.join(here);
const settingsSrc = fs.readFileSync(path.join(components, "SettingsSheet.tsx"), "utf8");
const profileSrc = fs.readFileSync(path.join(routes, "ProfilePage.tsx"), "utf8");
const adminSrc = fs.readFileSync(path.join(routes, "AdminPage.tsx"), "utf8");
const otherPages = [
  "LandingPage.tsx",
  "AboutPage.tsx",
  "LeaderboardPage.tsx",
  "RegisterPage.tsx",
  "RulesPage.tsx",
];

describe("language picker placement", () => {
  it("keeps the language picker on the profile page", () => {
    expect(profileSrc).toContain("LanguageToggle");
  });

  it("removes the language picker from the settings sheet", () => {
    expect(settingsSrc).not.toContain("LanguageToggle");
    expect(settingsSrc).not.toContain("settings-lang-");
    expect(settingsSrc).not.toContain("onLocaleChange");
  });

  it("removes the language picker from the admin page", () => {
    expect(adminSrc).not.toContain("LanguageToggle");
  });

  it("removes the language picker from every other page", () => {
    for (const page of otherPages) {
      const src = fs.readFileSync(path.join(routes, page), "utf8");
      expect(src, page).not.toContain("LanguageToggle");
    }
  });
});
