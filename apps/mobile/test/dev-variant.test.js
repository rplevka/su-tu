import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const appJsonPath = path.join(mobileRoot, "app.json");
const pluginPath = path.join(mobileRoot, "plugins", "withDevVariant.js");
const keystorePath = path.join(mobileRoot, "plugins", "dev.keystore");
const readmePath = path.join(mobileRoot, "README.md");

describe("dev build variant", () => {
  it("registers the dev variant config plugin", () => {
    const appJson = JSON.parse(fs.readFileSync(appJsonPath, "utf8"));
    assert.ok(
      appJson.expo.plugins.some(
        (entry) => entry === "./plugins/withDevVariant" || (Array.isArray(entry) && entry[0] === "./plugins/withDevVariant"),
      ),
      "app.json must register ./plugins/withDevVariant",
    );
  });

  it("patches Android with a coexisting dev package, label, and signing key", () => {
    assert.ok(fs.existsSync(pluginPath), "missing withDevVariant plugin");
    const source = fs.readFileSync(pluginPath, "utf8");
    assert.ok(source.includes('applicationIdSuffix ".dev"'));
    assert.ok(source.includes('versionNameSuffix "-dev"'));
    assert.ok(source.includes('resValue "string", "app_name", "su-tu dev"'));
    assert.ok(source.includes("signingConfigs.dev"));
    assert.ok(source.includes("rootProject.file('../plugins/dev.keystore')"));
    assert.ok(source.includes("matchingFallbacks = ['debug']"));
    assert.ok(source.includes("withAppBuildGradle"));
    assert.ok(fs.existsSync(keystorePath), "missing tracked dev keystore");
    assert.ok(fs.statSync(keystorePath).size > 0);
    assert.ok(fs.readFileSync(readmePath, "utf8").includes("assembleDev"));
  });
});
