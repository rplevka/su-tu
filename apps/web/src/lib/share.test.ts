import { describe, expect, it } from "vitest";
import { buildPoiShareUrl } from "./share";

describe("web POI share URL", () => {
  it("builds the canonical POI deep link", () => {
    expect(buildPoiShareUrl(42, "https://su-tu.plevka.cz")).toBe("https://su-tu.plevka.cz/?poi=42");
    expect(buildPoiShareUrl(7, "http://nas.lan:15173/")).toBe("http://nas.lan:15173/?poi=7");
  });
});
