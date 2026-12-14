import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const apiPath = path.join(mobileRoot, "src", "lib", "api.ts");
const pagedPath = path.join(mobileRoot, "src", "lib", "pagedPois.ts");

describe("Expo public API URL inlining", () => {
  it("reads the API URL with dot access in api.ts", () => {
    const t = fs.readFileSync(apiPath, "utf-8");
    assert.ok(
      t.includes("process.env.EXPO_PUBLIC_API_URL"),
      "api.ts must use dot access so babel-preset-expo inlines it",
    );
  });

  it("reads the API URL with dot access in pagedPois.ts", () => {
    const t = fs.readFileSync(pagedPath, "utf-8");
    assert.ok(
      t.includes("process.env.EXPO_PUBLIC_API_URL"),
      "pagedPois.ts must use dot access so babel-preset-expo inlines it",
    );
  });
});
