import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChangelogDialog } from "../components/ChangelogDialog";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..", "..");
const settings = fs.readFileSync(
  path.join(webRoot, "src", "components", "SettingsSheet.tsx"),
  "utf8",
);
const changelog = fs.readFileSync(
  path.join(webRoot, "src", "components", "ChangelogDialog.tsx"),
  "utf8",
);
const cs = fs.readFileSync(
  path.join(webRoot, "..", "..", "packages", "shared", "src", "i18n", "cs.ts"),
  "utf8",
);
const en = fs.readFileSync(
  path.join(webRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts"),
  "utf8",
);

describe("web settings version and changelog", () => {
  it("shows version and changelog access in settings", () => {
    expect(settings).toContain('data-testid="settings-changelog"');
    expect(settings).toContain('data-testid="settings-version"');
    expect(settings).toContain("ChangelogDialog");
    expect(settings).toContain("settings.changelog");
    expect(settings).toContain("settings.version");
    expect(settings).toContain("0.1.0");
  });

  it("renders the localized changelog dialog", () => {
    const html = renderToStaticMarkup(
      createElement(ChangelogDialog, { open: true, onClose: () => undefined }),
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Historie změn");
    expect(html).toContain("Verze 0.1.0");
    expect(html).toContain("30. 12. 2026");
    for (const key of [
      "changelog.tips",
      "changelog.rotation",
      "changelog.measure",
      "changelog.locate",
      "changelog.achievements",
      "changelog.offline",
    ]) {
      expect(changelog).toContain(key);
      expect(cs).toContain(`"${key}"`);
      expect(en).toContain(`"${key}"`);
    }
    expect(
      renderToStaticMarkup(createElement(ChangelogDialog, { open: false, onClose: () => undefined })),
    ).toBe("");
  });
});
