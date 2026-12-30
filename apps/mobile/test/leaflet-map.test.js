import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  leafletCompassHeadingScript,
  leafletCompassModeScript,
  leafletFlyToScript,
  leafletFollowScript,
  leafletHtml,
  leafletNavigationScript,
  leafletUpdateScript,
  leafletUnitsScript,
  leafletUserScript,
  parseLeafletMessage,
  zoomForLatitudeDelta,
} from "../src/lib/leafletMap.ts";
import { SOUTOK_LOGO_SVG } from "../src/lib/soutokLogo.ts";
import { SOUTOK_SPRING_SVG } from "../src/lib/soutokSpring.ts";

describe("leaflet map html", () => {
  it("loads Leaflet inline and OpenStreetMap tiles around the initial center", () => {
    const html = leafletHtml({
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    });

    assert.ok(html.includes("Leaflet 1.9.4"), "missing inlined Leaflet source");
    assert.ok(!html.includes("unpkg.com"), "Leaflet must not depend on a CDN");
    assert.ok(html.includes("tile.openstreetmap.org"), "missing OSM tile layer");
    assert.ok(html.includes("OpenStreetMap"), "missing OSM attribution");
    assert.ok(html.includes("setView([49.8,15.5]"), "missing initial center");
    assert.ok(html.includes("ReactNativeWebView.postMessage"), "missing native bridge");
    assert.ok(html.includes("window.updateMap"), "missing marker update hook");
    assert.ok(html.includes("window.updateUser"), "missing user marker hook");
    assert.ok(html.includes("window.flyTo"), "missing camera hook");
    assert.ok(html.includes("user-heading"), "missing heading marker");
    assert.ok(html.includes("badge-wrap"), "missing brand badge marker");
    assert.ok(html.includes('0 0 1024 1024'), "missing brand logo viewBox");
    assert.ok(html.includes("#bfe3f2"), "missing brand disc color");
    assert.ok(html.includes("grayscale"), "collected markers must turn grey");
    assert.ok(
      html.includes('hasOwnProperty.call(payload, "user")'),
      "marker updates without user must keep the live user pin",
    );
    const updateMap = html.slice(
      html.indexOf("window.updateMap = function"),
      html.indexOf("window.flyTo = function"),
    );
    assert.ok(
      !updateMap.includes("userLayer.clearLayers"),
      "marker refreshes must not clear the live user pin",
    );
  });

  it("uses the pushed brand badge source", () => {
    assert.ok(SOUTOK_LOGO_SVG.includes('viewBox="0 0 1024 1024"'), "wrong logo viewBox");
    assert.ok(SOUTOK_LOGO_SVG.includes("#bfe3f2"), "missing disc field");
    assert.ok(SOUTOK_LOGO_SVG.includes("#0b3352"), "missing water color");
  });

  it("uses the spring badge artwork", () => {
    assert.ok(SOUTOK_SPRING_SVG.includes('viewBox="0 0 1024 1024"'), "wrong spring viewBox");
    assert.ok(SOUTOK_SPRING_SVG.includes("M512 230"), "missing spring droplet");
    assert.ok(SOUTOK_SPRING_SVG.includes("#bfe3f2"), "missing spring disc");
  });

  it("renders side zoom buttons, a slider and double-tap-hold slide zoom", () => {
    const html = leafletHtml({
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    });

    assert.ok(html.includes('id="zoom-panel"'), "missing zoom control panel");
    assert.ok(html.includes('id="zoom-in"'), "missing zoom in button");
    assert.ok(html.includes('id="zoom-out"'), "missing zoom out button");
    assert.ok(html.includes('id="zoom-slider"'), "missing zoom slider");
    assert.ok(html.includes("zoomSnap: 0"), "pinch must keep fractional zoom");
    assert.ok(html.includes("fadeAnimation: true"), "tile fade must stay enabled");
    assert.ok(html.includes("map.setZoom("), "slider must set map zoom");
    assert.ok(html.includes("slideGesture"), "missing double-tap-hold gesture state");
    assert.ok(html.includes("map.dragging.disable()"), "slide zoom must lock map panning");
    assert.ok(html.includes("suppressClickUntil"), "slide zoom must suppress trailing tap");
    assert.ok(html.includes("map._move("), "slide zoom must use pinch-style move");
    assert.ok(html.includes("{ pinch: true, round: false }"), "slide zoom must retain tile levels");
    assert.ok(html.includes("map._animateZoom("), "slide release must settle smoothly");
    assert.ok(
      html.includes("Math.floor(map.getZoom() + 1e-6) + 1"),
      "zoom-in must target next integer",
    );
    assert.ok(
      html.includes("Math.ceil(map.getZoom() - 1e-6) - 1"),
      "zoom-out must target previous integer",
    );
    assert.ok(
      html.includes("zoomSlider.value = String(Math.round(z))"),
      "slider must show rounded zoom",
    );
    assert.ok(!html.includes("Math.round(slideGesture.startZoom"), "slide must not round to integer");
    assert.ok(!html.includes("duration: 0.12"), "slide must not restart short integer animations");
    assert.ok(html.includes("animate: true"), "zoom changes must animate");
    assert.ok(html.includes("duration: 0.2"), "button zoom must use a short animation");
    assert.ok(html.includes("bottom: 76px"), "zoom panel must sit near the locate button");
    assert.ok(html.includes(".zoom-panel.raised"), "zoom panel must lift above the POI sheet");
    assert.ok(
      html.includes('zoomPanel.classList.toggle("raised"'),
      "POI selection must raise the zoom panel",
    );
  });

  it("draws a two-finger distance line and fades it three seconds after release", () => {
    const html = leafletHtml({
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    });

    assert.ok(html.includes('id="measure-overlay"'), "missing measurement overlay");
    assert.ok(html.includes('id="measure-line"'), "missing measurement line");
    assert.ok(html.includes('id="measure-point-1"'), "missing first edge point");
    assert.ok(html.includes('id="measure-point-2"'), "missing second edge point");
    assert.ok(html.includes('id="measure-label"'), "missing distance label");
    assert.ok(html.includes("showMeasure"), "missing two-finger show handler");
    assert.ok(html.includes("startMeasureHold"), "missing two-finger hold gate");
    assert.ok(html.includes("measureHoldTimer"), "missing hold timer");
    assert.ok(html.includes("cancelMeasureHold"), "pinch must cancel measurement");
    assert.ok(html.includes("map.touchZoom.disable()"), "measurement must lock pinch zoom");
    assert.ok(html.includes("scheduleMeasureFade"), "missing release fade handler");
    assert.ok(html.includes("3000"), "fade must wait three seconds after release");
    assert.ok(html.includes("formatMeasureDistance"), "missing distance formatter");
    assert.ok(html.includes("setUnits"), "missing units update hook");
  });

  it("updates measurement units through the bridge", () => {
    assert.equal(leafletUnitsScript("imperial"), 'window.setUnits("imperial"); true;');
    assert.equal(leafletUnitsScript("metric"), 'window.setUnits("metric"); true;');
  });

  it("derives integer zoom from latitude delta", () => {
    assert.equal(zoomForLatitudeDelta(3.5), 7);
    assert.equal(zoomForLatitudeDelta(0.05), 13);
    assert.equal(zoomForLatitudeDelta(1000), 1);
    assert.equal(zoomForLatitudeDelta(0.00001), 19);
  });
});

describe("leaflet marker updates", () => {
  it("serializes POI and cluster markers plus user and target circles", () => {
    const script = leafletUpdateScript({
      markers: [
        {
          id: 7,
          kind: "poi",
          latitude: 50.1,
          longitude: 14.2,
          color: "#1e40af",
          categorySlug: "pramen",
          title: "Soutok",
          opacity: 1,
        },
        {
          id: "cluster-1",
          kind: "cluster",
          latitude: 50.2,
          longitude: 14.3,
          color: "#0f172a",
          count: 12,
          opacity: 0.6,
        },
      ],
      user: { lat: 50.0, lon: 14.0, accuracy: 20 },
      target: { lat: 50.1, lon: 14.2, radius: 50 },
      selectedId: 7,
    });

    assert.ok(script.startsWith("window.updateMap("));
    const payload = JSON.parse(script.slice("window.updateMap(".length, -"); true;".length));
    assert.equal(payload.markers.length, 2);
    assert.deepEqual(payload.markers[0], {
      id: 7,
      kind: "poi",
      latitude: 50.1,
      longitude: 14.2,
      color: "#1e40af",
      categorySlug: "pramen",
      title: "Soutok",
      opacity: 1,
    });
    assert.equal(payload.markers[1].count, 12);
    assert.deepEqual(payload.user, { lat: 50.0, lon: 14.0, accuracy: 20 });
    assert.deepEqual(payload.target, { lat: 50.1, lon: 14.2, radius: 50 });
    assert.equal(payload.selectedId, 7);
  });

  it("builds a fly-to script with coordinates and duration", () => {
    const script = leafletFlyToScript(
      { latitude: 49.2, longitude: 16.6, latitudeDelta: 0.05, longitudeDelta: 0.1 },
      450,
    );

    assert.ok(script.includes("window.flyTo(49.2,16.6,0.05,450)"));
    assert.ok(script.endsWith("true;"));
    const html = leafletHtml({
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    });
    assert.ok(
      html.includes("Math.max(map.getZoom(), zoom)"),
      "flyTo must not zoom out when already zoomed in",
    );
  });

  it("updates only the user marker with heading", () => {
    const script = leafletUserScript({
      lat: 50,
      lon: 14,
      accuracy: 12,
      heading: 45,
    });

    assert.ok(script.startsWith("window.updateUser("));
    const payload = JSON.parse(script.slice("window.updateUser(".length, -"); true;".length));
    assert.deepEqual(payload, { lat: 50, lon: 14, accuracy: 12, heading: 45 });
    assert.equal(leafletUserScript(null), "window.updateUser(null); true;");
  });

  it("builds follow and compass bridge scripts", () => {
    assert.equal(
      leafletFollowScript(50.1, 14.2),
      "window.followUser(50.1,14.2); true;",
    );
    assert.equal(
      leafletCompassModeScript(true),
      "window.setCompassMode(true); true;",
    );
    assert.equal(
      leafletCompassModeScript(false),
      "window.setCompassMode(false); true;",
    );
    assert.equal(
      leafletCompassHeadingScript(123.4),
      "window.setCompassHeading(123.4); true;",
    );
    assert.equal(
      leafletCompassHeadingScript(null),
      "window.setCompassHeading(null); true;",
    );
  });
});

describe("leaflet rotation and follow mode", () => {
  it("inlines the rotation plugin and exposes compass plus follow hooks", () => {
    const html = leafletHtml({
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    });

    assert.ok(
      html.includes("@tomickigrzegorz/leaflet-rotate"),
      "missing inlined rotation plugin",
    );
    assert.ok(html.includes("rotate: true"), "map rotation must be enabled");
    assert.ok(html.includes("window.followUser"), "missing follow hook");
    assert.ok(html.includes("window.setCompassMode"), "missing compass mode hook");
    assert.ok(
      html.includes("window.setCompassHeading"),
      "missing compass heading hook",
    );
    assert.ok(html.includes("map.panTo("), "follow must pan without changing zoom");
    assert.ok(html.includes("map.setHeading("), "compass mode must rotate map heading-up");
    assert.ok(html.includes("map.setBearing(0)"), "azimuth mode must restore north");
    assert.ok(
      html.includes("compassMode ? 0 : user.heading"),
      "user heading arrow must align with the rotated map",
    );
  });

  it("smooths follow pans and reuses user and marker layers", () => {
    const html = leafletHtml({
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    });

    assert.ok(html.includes("duration: 0.9"), "follow pan must span the GPS interval");
    assert.ok(html.includes("easeLinearity: 1"), "follow pan should be linear");
    assert.ok(html.includes("if (!userAccuracyCircle)"), "accuracy circle should be reused");
    assert.ok(html.includes("userMarker.setLatLng"), "user marker should be moved in place");
    assert.ok(html.includes("markerObjects"), "map markers should be diffed by key");
    assert.ok(
      html.includes("markerLayer.removeLayer(markerObjects[key].marker)"),
      "stale markers must be removed individually",
    );
  });

  it("draws and clears the in-app line-of-sight navigation line", () => {
    const html = leafletHtml({
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    });

    assert.ok(html.includes("var navLayer = L.layerGroup().addTo(map);"));
    assert.ok(html.includes("window.setNavigation = function"));
    assert.ok(html.includes("L.polyline([from, to]"));
    assert.ok(html.includes('dashArray: "10 8"'));
    assert.ok(html.includes("map.fitBounds(bounds"));
    assert.ok(html.includes("maxZoom: 16"));

    const script = leafletNavigationScript({
      from: { lat: 50, lon: 14 },
      to: { lat: 50.1, lon: 14.1 },
      fit: true,
    });
    assert.ok(script.startsWith("window.setNavigation("));
    assert.deepEqual(
      JSON.parse(script.slice("window.setNavigation(".length, -"); true;".length)),
      {
        from: { lat: 50, lon: 14 },
        to: { lat: 50.1, lon: 14.1 },
        fit: true,
      },
    );
    assert.equal(leafletNavigationScript(null), "window.setNavigation(null); true;");
  });

  it("reports user drags so the native follow mode can release", () => {
    const html = leafletHtml({
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    });

    assert.ok(html.includes('map.on("dragstart"'), "missing dragstart listener");
    assert.ok(
      html.includes('post({ type: "usermove" })'),
      "drag must report usermove",
    );
    assert.deepEqual(
      parseLeafletMessage(JSON.stringify({ type: "usermove" })),
      { type: "usermove" },
    );
  });
});

describe("leaflet messages from the webview", () => {
  it("parses ready", () => {
    assert.deepEqual(parseLeafletMessage(JSON.stringify({ type: "ready" })), {
      type: "ready",
    });
    assert.deepEqual(parseLeafletMessage(JSON.stringify({ type: "dismiss" })), {
      type: "dismiss",
    });
  });

  it("parses region", () => {
    assert.deepEqual(
      parseLeafletMessage(
        JSON.stringify({
          type: "region",
          latitude: 50,
          longitude: 15,
          latitudeDelta: 1,
          longitudeDelta: 2,
        }),
      ),
      {
        type: "region",
        region: {
          latitude: 50,
          longitude: 15,
          latitudeDelta: 1,
          longitudeDelta: 2,
        },
      },
    );
  });

  it("parses POI and cluster taps", () => {
    assert.deepEqual(parseLeafletMessage(JSON.stringify({ type: "select", id: 42 })), {
      type: "select",
      id: 42,
    });
    assert.deepEqual(parseLeafletMessage(JSON.stringify({ type: "cluster", id: "c-1" })), {
      type: "cluster",
      id: "c-1",
    });
  });

  it("rejects invalid or incomplete messages", () => {
    assert.equal(parseLeafletMessage("not json"), null);
    assert.equal(parseLeafletMessage(JSON.stringify({ type: "region", latitude: "x" })), null);
    assert.equal(parseLeafletMessage(JSON.stringify({ type: "select", id: "42" })), null);
    assert.equal(parseLeafletMessage(JSON.stringify({ type: "unknown" })), null);
  });
});
