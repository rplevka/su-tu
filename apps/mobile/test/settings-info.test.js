import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = fs.readFileSync(path.join(here, "../src/App.tsx"), "utf8");
const modalPath = path.join(here, "../src/components/ChangelogModal.tsx");
const cs = fs.readFileSync(
  path.join(here, "../../../packages/shared/src/i18n/cs.ts"),
  "utf8",
);
const en = fs.readFileSync(
  path.join(here, "../../../packages/shared/src/i18n/en.ts"),
  "utf8",
);

describe("mobile settings version and changelog", () => {
  it("shows version and changelog row in settings modal", () => {
    assert.ok(app.includes('testID="settings-version"'));
    assert.ok(app.includes('testID="settings-changelog"'));
    assert.ok(app.includes('t("settings.version")'));
    assert.ok(app.includes('t("settings.changelog")'));
    assert.ok(app.includes("ChangelogModal"));
    assert.ok(app.includes("changelogOpen"));
    assert.ok(app.includes("setChangelogOpen(true)"));
    assert.ok(app.includes("0.1.0"));
  });

  it("renders a scrollable localized changelog modal", () => {
    assert.ok(fs.existsSync(modalPath), "missing ChangelogModal");
    const modal = fs.readFileSync(modalPath, "utf8");
    assert.ok(modal.includes("ScrollView"));
    assert.ok(modal.includes('testID="changelog-modal"'));
    assert.ok(modal.includes('testID="changelog-close"'));
    assert.ok(modal.includes("changelog.title"));
    assert.ok(modal.includes("changelog.version"));
    assert.ok(modal.includes("changelog.releaseDate"));
    assert.ok(modal.includes("0.1.0"));
    for (const key of [
      "changelog.tips",
      "changelog.rotation",
      "changelog.measure",
      "changelog.locate",
      "changelog.achievements",
      "changelog.offline",
    ]) {
      assert.ok(modal.includes(key), `modal missing ${key}`);
      assert.ok(cs.includes(`"${key}"`), `cs missing ${key}`);
      assert.ok(en.includes(`"${key}"`), `en missing ${key}`);
    }
    for (const key of ["settings.changelog", "changelog.title"]) {
      assert.ok(cs.includes(`"${key}"`), `cs missing ${key}`);
      assert.ok(en.includes(`"${key}"`), `en missing ${key}`);
    }
  });
});
