import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..", "..");
const mapPage = fs.readFileSync(path.join(webRoot, "src", "routes", "MapPage.tsx"), "utf8");
const mapView = fs.readFileSync(
  path.join(webRoot, "src", "components", "MapView.tsx"),
  "utf8",
);

describe("web startup auto-locate", () => {
  it("requests location once on map startup without entering follow mode", () => {
    expect(mapPage).toContain("autoLocateRanRef");
    expect(mapPage).toContain("if (autoLocateRanRef.current) return;");
    expect(mapPage).toContain("autoLocateRanRef.current = true;");
    expect(mapPage).toContain("locate();");
    const autoEffect = mapPage.slice(
      mapPage.indexOf("autoLocateRanRef"),
      mapPage.indexOf("autoLocateRanRef") + 400,
    );
    expect(autoEffect).not.toContain("setFollowing(true)");
  });

  it("centers the map once when the first position arrives without follow mode", () => {
    expect(mapView).toContain("autoCenteredRef");
    expect(mapView).toContain("if (autoCenteredRef.current) return;");
    expect(mapView).toContain("autoCenteredRef.current = true;");
    expect(mapView).toContain("if (following) return;");
    expect(mapView).toContain("center: [userPosition.lon, userPosition.lat]");
  });
});
