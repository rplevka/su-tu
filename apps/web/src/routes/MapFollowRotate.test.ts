// @ts-nocheck
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..", "..");
const mapPage = fs.readFileSync(path.join(webRoot, "src", "routes", "MapPage.tsx"), "utf8");
const mapView = fs.readFileSync(path.join(webRoot, "src", "components", "MapView.tsx"), "utf8");
const main = fs.readFileSync(path.join(webRoot, "src", "main.tsx"), "utf8");
const maplibreWorker = fs.readFileSync(
  path.join(webRoot, "src", "lib", "maplibreWorker.ts"),
  "utf8"
);
const nginxConf = fs.readFileSync(path.join(webRoot, "nginx.conf"), "utf8");
const bottomSheet = fs.readFileSync(
  path.join(webRoot, "src", "components", "BottomSheet.tsx"),
  "utf8"
);
const headingHook = fs.readFileSync(
  path.join(webRoot, "src", "hooks", "useDeviceHeading.ts"),
  "utf8"
);
const en = fs.readFileSync(
  path.join(webRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts"),
  "utf8"
);
const cs = fs.readFileSync(
  path.join(webRoot, "..", "..", "packages", "shared", "src", "i18n", "cs.ts"),
  "utf8"
);

describe("web follow-location mode", () => {
  it("toggles follow mode from the locate control", () => {
    expect(mapPage).toContain("const [following, setFollowing] = useState(false)");
    expect(mapPage).toContain("handleLocatePress");
    expect(mapPage).toContain('testId="locate-btn"');
    expect(mapPage).toContain("pressed={following}");
    expect(mapPage).toContain("if (following)");
    expect(mapPage).toContain("setFollowing(true)");
  });

  it("passes follow state to the map and releases it on drag or selection", () => {
    expect(mapPage).toContain("following={following}");
    expect(mapPage).toContain("onUserDragStart={stopFollowing}");
    expect(mapPage).toContain("setFollowing(false)");
    expect(mapView).toContain("following");
    expect(mapView).toContain('map.on("dragstart"');
    expect(mapView).toContain("map.easeTo");
    expect(mapView).toContain("zoomOnNextFollowRef");
  });
});

describe("web rotate-map mode", () => {
  it("has a rotate toggle, azimuth badge and heading hook", () => {
    expect(mapPage).toContain("useState<RotationLockState>");
    expect(mapPage).toContain("rotateMap={rotation.rotateMap}");
    expect(mapPage).toContain("handleRotatePress");
    expect(mapPage).toContain('testId="rotate-map-button"');
    expect(mapPage).toContain('data-testid="azimuth-badge"');
    expect(mapPage).toContain('t("map.rotateMap")');
    expect(mapPage).toContain('t("map.azimuth"');
    expect(mapPage).toContain("useDeviceHeading");
    expect(headingHook).toContain("deviceorientationabsolute");
    expect(headingHook).toContain("webkitCompassHeading");
    expect(headingHook).toContain("requestPermission");
    expect(mapView).toContain("heading");
    expect(mapView).toContain("rotateMap");
    expect(mapView).toContain("setBearing");
  });

  it("shows a location pointer with a heading arrow synced to rotate mode", () => {
    expect(mapView).toContain("user-heading-arrow");
    expect(mapView).toContain("userMarkerArrowRef");
    expect(mapView).toContain("userPointerRotation");
    expect(mapView).toContain(
      "const rotation = userPointerRotation(heading, rotateMap && !rotationLocked) ?? 0;",
    );
    expect(mapView).not.toContain('arrow.style.display = "none"');
    expect(mapView).toContain("user-heading-pointer");
    expect(mapView).toContain("arrow.style.transform = `rotate(${rotation}deg)`");
    expect(mapView).not.toContain("isStyleLoaded");
  });

  it("points MapLibre at the bundled worker asset", () => {
    expect(main).toContain("configureMaplibreWorker");
    expect(maplibreWorker).toContain("setWorkerUrl(workerUrl)");
    expect(maplibreWorker).toContain("maplibre-gl/dist/maplibre-gl-worker.mjs?url");
    expect(nginxConf).toContain("application/javascript mjs;");
  });

  it("defines rotate and azimuth copy in both locales", () => {
    for (const src of [en, cs]) {
      expect(src).toContain('"map.rotateMap"');
      expect(src).toContain('"map.azimuth"');
    }
  });
});

describe("web POI share button", () => {
  it("shares the canonical POI deep link from the detail sheet", () => {
    expect(bottomSheet).toContain('data-testid="share-poi-button"');
    expect(bottomSheet).toContain("buildPoiShareUrl");
    expect(bottomSheet).toContain("navigator.share");
    expect(bottomSheet).toContain('t("detail.shareFailed")');
    expect(bottomSheet).toContain('data-testid="share-error"');
  });
});
