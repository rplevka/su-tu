import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildPoiShareUrl, webOriginFromApiBase } from "../src/lib/share.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const map = fs.readFileSync(
  path.join(mobileRoot, "src", "screens", "MapScreen.tsx"),
  "utf8",
);
const mapIcons = fs.readFileSync(
  path.join(mobileRoot, "src", "components", "MapIcons.tsx"),
  "utf8",
);
const cs = fs.readFileSync(
  path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "cs.ts"),
  "utf8",
);
const en = fs.readFileSync(
  path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts"),
  "utf8",
);

describe("POI share URL helpers", () => {
  it("strips the API suffix and keeps the web origin", () => {
    assert.equal(
      webOriginFromApiBase("https://su-tu.lan.plevka.cz/api/v1"),
      "https://su-tu.lan.plevka.cz",
    );
    assert.equal(
      webOriginFromApiBase("https://su-tu.lan.plevka.cz/api/v1/"),
      "https://su-tu.lan.plevka.cz",
    );
    assert.equal(
      webOriginFromApiBase("http://localhost:8000/api/v1"),
      "http://localhost:8000",
    );
    assert.equal(
      webOriginFromApiBase("https://example.test/prefix/api/v1"),
      "https://example.test/prefix",
    );
  });

  it("falls back to the production web origin for invalid API bases", () => {
    assert.equal(
      webOriginFromApiBase("not a url"),
      "https://su-tu.lan.plevka.cz",
    );
    assert.equal(
      webOriginFromApiBase("ftp://example.test"),
      "https://su-tu.lan.plevka.cz",
    );
  });

  it("builds the same ?poi=<id> link the web map handles", () => {
    assert.equal(
      buildPoiShareUrl(42, "https://su-tu.lan.plevka.cz/api/v1"),
      "https://su-tu.lan.plevka.cz/?poi=42",
    );
    assert.equal(
      buildPoiShareUrl(7, "http://localhost:8000/api/v1/"),
      "http://localhost:8000/?poi=7",
    );
  });
});

describe("mobile POI detail share button", () => {
  it("uses the native share sheet with the POI web URL", () => {
    assert.ok(map.includes("Share,"), "missing Share import");
    assert.ok(map.includes("getApiBase"));
    assert.ok(map.includes("buildPoiShareUrl"));
    assert.ok(map.includes("handleSharePoi(selected)"));
    assert.ok(map.includes("Share.share("));
    assert.ok(map.includes("message: url"));
    assert.ok(map.includes("dialogTitle: t(\"detail.share\")"));
    assert.ok(map.includes('testID="share-poi-button"'));
    assert.ok(map.includes('testID="share-error"'));
    assert.ok(map.includes('t("detail.shareFailed")'));
  });

  it("renders the share icon next to the navigation buttons", () => {
    assert.ok(map.includes("ShareIcon"));
    assert.ok(map.includes("styles.shareIconButton"));
    assert.ok(map.includes("<ShareIcon color=\"#1e40af\" size={22} />"));
    assert.ok(!map.includes("styles.shareButtonText"));
    const navStart = map.indexOf("styles.navActions");
    const navEnd = map.indexOf("{externalNavError", navStart);
    const navBlock = navStart >= 0 && navEnd > navStart ? map.slice(navStart, navEnd) : "";
    assert.ok(
      navBlock.includes('testID="navigate-external-button"') &&
        navBlock.includes('testID="share-poi-button"'),
      "share icon should sit in the navigation button row",
    );
    assert.ok(mapIcons.includes("ICON_PATHS.share"));
    assert.ok(mapIcons.includes("export function ShareIcon"));
  });

  it("defines share error copy in both locales", () => {
    assert.ok(cs.includes('"detail.shareFailed"'));
    assert.ok(en.includes('"detail.shareFailed"'));
  });
});
