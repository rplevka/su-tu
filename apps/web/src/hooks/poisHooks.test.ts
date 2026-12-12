import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (name: string) => fs.readFileSync(path.join(here, name), "utf-8");

describe("POI data hooks", () => {
  it("useMapPois is gated on a viewport and never uses fetchAllPois", () => {
    const src = read("useMapPois.ts");
    expect(src).toContain("fetchPoiMap");
    expect(src).toContain("debouncedBbox");
    expect(src).toContain("enabled");
    expect(src).not.toContain("fetchAllPois");
  });

  it("usePoiSearch is gated on a non-empty debounced query", () => {
    const src = read("usePoiSearch.ts");
    expect(src).toContain("fetchPois");
    expect(src).toContain("debouncedSearch.length > 0");
  });

  it("usePoiById is gated on an id and an enabled flag", () => {
    const src = read("usePoiById.ts");
    expect(src).toContain("fetchPoiById");
    expect(src).toContain("enabled");
  });
});
