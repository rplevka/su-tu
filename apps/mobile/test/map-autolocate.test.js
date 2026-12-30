import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = fs.readFileSync(path.join(here, "../src/App.tsx"), "utf8");
const mapScreen = fs.readFileSync(
  path.join(here, "../src/screens/MapScreen.tsx"),
  "utf8",
);

describe("mobile startup auto-locate", () => {
  it("requests location once on app startup without entering follow mode", () => {
    assert.ok(app.includes("autoLocatedRef"), "missing one-shot auto-locate ref");
    assert.ok(app.includes("if (autoLocatedRef.current) return;"), "missing one-shot guard");
    assert.ok(app.includes("autoLocatedRef.current = true;"), "missing one-shot mark");
    assert.ok(app.includes("void locate();"), "missing auto locate call");
    const start = app.indexOf("autoLocatedRef.current = true;");
    assert.ok(start >= 0);
    const block = app.slice(start, start + 260);
    assert.ok(!block.includes("setFollowing"), "auto locate must not enable follow");
  });

  it("centers the mobile map once on the first position without follow mode", () => {
    assert.ok(mapScreen.includes("autoCenteredRef"), "missing auto-center ref");
    assert.ok(
      mapScreen.includes("if (autoCenteredRef.current) return;"),
      "missing auto-center one-shot guard",
    );
    assert.ok(mapScreen.includes("autoCenteredRef.current = true;"), "missing auto-center mark");
    assert.ok(
      mapScreen.includes("if (following || mapTouchedRef.current) return;"),
      "auto-center must skip follow mode and user interaction",
    );
    assert.ok(
      mapScreen.includes("latitude: userLocation.lat") &&
        mapScreen.includes("longitude: userLocation.lon"),
      "auto-center must use the live user location",
    );
  });

  it("marks the map as touched before auto-center when selection or region wins", () => {
    assert.ok(mapScreen.includes("mapTouchedRef"), "missing map-touched ref");
    const marks = mapScreen.split("mapTouchedRef.current = true;").length - 1;
    assert.ok(marks >= 3, `expected selection/spring/cluster touch marks, got ${marks}`);
    const spring = mapScreen.slice(
      mapScreen.indexOf("const handleOpenSpring"),
      mapScreen.indexOf("const handleOpenSpring") + 500,
    );
    assert.ok(spring.includes("mapTouchedRef.current = true;"), "spring focus must block auto-center");
    const cluster = mapScreen.slice(
      mapScreen.indexOf("const handleClusterPress"),
      mapScreen.indexOf("const handleClusterPress") + 400,
    );
    assert.ok(cluster.includes("mapTouchedRef.current = true;"), "cluster zoom must block auto-center");
  });
});
