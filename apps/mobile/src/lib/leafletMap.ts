/**
 * Leaflet + OpenStreetMap bridge for the Android WebView map.
 * Leaflet is inlined so the map does not depend on a CDN.
 */

import { LEAFLET_CSS, LEAFLET_JS } from "./leafletAssets.ts";
import { LEAFLET_ROTATE_JS } from "./leafletRotateAsset.ts";
import { SOUTOK_LOGO_SVG } from "./soutokLogo.ts";
import { SOUTOK_SPRING_SVG } from "./soutokSpring.ts";

export type LeafletRegion = {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
};

export type LeafletMarker = {
  id: number | string;
  kind: "poi" | "cluster";
  latitude: number;
  longitude: number;
  color: string;
  title?: string;
  count?: number;
  categorySlug?: string;
  opacity: number;
};

export type LeafletUser = {
  lat: number;
  lon: number;
  accuracy: number | null;
  heading?: number | null;
};

export type LeafletUpdate = {
  markers: LeafletMarker[];
  user?: LeafletUser | null;
  target?: { lat: number; lon: number; radius: number } | null;
  selectedId?: number | string | null;
};

export type LeafletNavigation = {
  from: { lat: number; lon: number };
  to: { lat: number; lon: number };
  fit?: boolean;
};

export type LeafletMessage =
  | { type: "ready" }
  | { type: "error"; message: string }
  | { type: "dismiss" }
  | { type: "region"; region: LeafletRegion }
  | { type: "select"; id: number }
  | { type: "cluster"; id: string }
  | { type: "usermove" }
  | { type: "rotationlock" };

/** Match a Google-style latitudeDelta to a Leaflet integer zoom. */
export function zoomForLatitudeDelta(latitudeDelta: number): number {
  const delta =
    Number.isFinite(latitudeDelta) && latitudeDelta > 0 ? latitudeDelta : 3.5;
  return Math.max(1, Math.min(19, Math.round(Math.log2(360 / delta))));
}

/** HTML document loaded once by the WebView. */
export function leafletHtml(
  center: LeafletRegion,
  units: "metric" | "imperial" = "metric",
): string {
  const zoom = zoomForLatitudeDelta(center.latitudeDelta);
  const logoLiteral = JSON.stringify(SOUTOK_LOGO_SVG);
  const springLiteral = JSON.stringify(SOUTOK_SPRING_SVG);
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<style>${LEAFLET_CSS}</style>
<style>
  html, body, #map { height: 100%; margin: 0; background: #e5e7eb; }
  .pin-wrap, .cluster { box-sizing: border-box; }
  .badge-wrap { line-height: 0; border-radius: 50%; filter: drop-shadow(0 1px 2px rgba(0,0,0,0.45)); }
  .badge-wrap svg { width: 40px; height: 40px; display: block; }
  .badge-wrap.collected { filter: grayscale(1) drop-shadow(0 1px 3px rgba(0,0,0,0.35)); opacity: 0.82; }
  .badge-wrap.selected { filter: drop-shadow(0 0 6px #f59e0b) drop-shadow(0 1px 3px rgba(0,0,0,0.4)); }
  .user-heading { line-height: 0; }
  .user-heading svg { transition: transform 250ms linear; }
  .cluster { display: block; border: 2px solid #fff; border-radius: 50%; color: #fff; font: 600 14px/38px system-ui, sans-serif; text-align: center; box-shadow: 0 1px 4px rgba(0,0,0,0.45); }
  .leaflet-control-attribution { font-size: 9px; }
  .zoom-panel { position: absolute; right: 10px; bottom: 76px; z-index: 1000; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 4px; border-radius: 24px; background: rgba(255,255,255,0.94); box-shadow: 0 2px 8px rgba(0,0,0,0.28); transition: bottom 160ms ease; }
  .zoom-panel.raised { bottom: 280px; }
  .zoom-btn { width: 40px; height: 40px; padding: 0; border: none; border-radius: 50%; background: #fff; color: #1e293b; font: 600 24px/1 system-ui, sans-serif; box-shadow: 0 1px 2px rgba(0,0,0,0.18); touch-action: manipulation; }
  .zoom-btn:active { background: #e2e8f0; }
  .zoom-btn:disabled { opacity: 0.35; }
  .compass-lock-btn { display: flex; align-items: center; justify-content: center; padding: 0; }
  .compass-lock-btn svg { width: 15px; height: 15px; display: block; }
  .compass-lock-btn.active { background: #dbeafe; color: #1e40af; }
  .zoom-slider { writing-mode: vertical-lr; direction: rtl; width: 28px; height: 112px; margin: 0; accent-color: #1e40af; touch-action: none; }
  .measure-overlay { position: absolute; inset: 0; z-index: 950; pointer-events: none; opacity: 0; transition: opacity 500ms ease; }
  .measure-overlay.active { opacity: 1; transition: none; }
  .measure-overlay.fading { opacity: 0; transition: opacity 500ms ease; }
  #measure-svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  .measure-point { fill: #f59e0b; stroke: #fff; stroke-width: 2; }
  .measure-label { position: absolute; transform: translate(-50%, -50%); padding: 3px 8px; border-radius: 10px; background: rgba(15,23,42,0.82); color: #fff; font: 600 12px/1.2 system-ui, sans-serif; white-space: nowrap; box-shadow: 0 1px 4px rgba(0,0,0,0.3); }
</style>
</head>
<body>
<div id="map"></div>
<div class="zoom-panel" id="zoom-panel">
  <button type="button" class="zoom-btn" id="zoom-in" aria-label="Zoom in">+</button>
  <input type="range" class="zoom-slider" id="zoom-slider" min="1" max="19" step="1" aria-label="Zoom">
  <button type="button" class="zoom-btn" id="zoom-out" aria-label="Zoom out">-</button>
  <button type="button" class="zoom-btn compass-lock-btn" id="rotation-lock" aria-label="Lock rotation" aria-pressed="false" title="Lock rotation"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M15 9l-2 5-4 1 2-5 4-1z" fill="currentColor" stroke="none"></path></svg></button>
</div>
<div id="measure-overlay" class="measure-overlay">
  <svg id="measure-svg"><line id="measure-line" stroke="#f59e0b" stroke-width="3" stroke-dasharray="7 5" stroke-linecap="round"></line><circle id="measure-point-1" class="measure-point" r="5"></circle><circle id="measure-point-2" class="measure-point" r="5"></circle></svg>
  <div id="measure-label" class="measure-label"></div>
</div>
<script>${LEAFLET_JS}</script>
<script>${LEAFLET_ROTATE_JS}</script>
<script>
  function post(message) {
    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
    }
  }
  window.addEventListener("error", function (event) {
    post({ type: "error", message: String((event && event.message) || "map failed") });
  }, true);

  var map = L.map("map", {
    zoomControl: false,
    preferCanvas: false,
    minZoom: 1,
    maxZoom: 19,
    zoomSnap: 0,
    zoomAnimation: true,
    fadeAnimation: true,
    rotate: true,
    rotateControl: false,
    dragRotate: true,
    touchRotate: true,
    shiftKeyRotate: false,
    preventPageGestures: false
  }).setView([${center.latitude},${center.longitude}], ${zoom});
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(map);

  var markerLayer = L.layerGroup().addTo(map);
  var userLayer = L.layerGroup().addTo(map);
  var targetLayer = L.layerGroup().addTo(map);
  var navLayer = L.layerGroup().addTo(map);
  var logoSvg = ${logoLiteral};
  var springSvg = ${springLiteral};

  var zoomPanel = document.getElementById("zoom-panel");
  var zoomInBtn = document.getElementById("zoom-in");
  var zoomOutBtn = document.getElementById("zoom-out");
  var zoomSlider = document.getElementById("zoom-slider");
  var rotationLockBtn = document.getElementById("rotation-lock");
  var rotationLocked = false;
  var suppressClickUntil = 0;
  var compassMode = false;
  var compassHeading = null;
  var lastUser = null;
  var userAccuracyCircle = null;
  var userMarker = null;
  var userMarkerHeadingMode = false;
  var markerObjects = {};

  function syncZoomControls() {
    var z = map.getZoom();
    zoomSlider.value = String(Math.round(z));
    zoomInBtn.disabled = z >= map.getMaxZoom();
    zoomOutBtn.disabled = z <= map.getMinZoom();
  }
  function nextZoomStep(increase) {
    if (increase) {
      return Math.min(map.getMaxZoom(), Math.floor(map.getZoom() + 1e-6) + 1);
    }
    return Math.max(map.getMinZoom(), Math.ceil(map.getZoom() - 1e-6) - 1);
  }
  zoomSlider.min = String(map.getMinZoom());
  zoomSlider.max = String(map.getMaxZoom());
  zoomInBtn.addEventListener("click", function (e) {
    e.stopPropagation();
    var target = nextZoomStep(true);
    if (target !== map.getZoom()) map.setZoom(target, { animate: true, duration: 0.2 });
  });
  zoomOutBtn.addEventListener("click", function (e) {
    e.stopPropagation();
    var target = nextZoomStep(false);
    if (target !== map.getZoom()) map.setZoom(target, { animate: true, duration: 0.2 });
  });
  zoomSlider.addEventListener("input", function (e) { map.setZoom(Number(e.target.value), { animate: true, duration: 0.18 }); });
  zoomPanel.addEventListener("click", function (e) { e.stopPropagation(); });
  zoomPanel.addEventListener("touchstart", function (e) { e.stopPropagation(); }, { passive: true });
  rotationLockBtn.addEventListener("click", function () {
    post({ type: "rotationlock" });
  });
  map.on("zoom", syncZoomControls);
  map.on("zoomend", syncZoomControls);
  syncZoomControls();

  var mapContainer = map.getContainer();
  var lastTapAt = 0;
  var lastTapX = 0;
  var lastTapY = 0;
  var holdTimer = null;
  var slideGesture = null;

  function findTouch(list, id) {
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].identifier === id) return list[i];
    }
    return null;
  }
  function clampZoom(value) {
    return Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), value));
  }
  function cancelSlideFrame() {
    if (slideGesture && slideGesture.frame != null) {
      cancelAnimationFrame(slideGesture.frame);
      slideGesture.frame = null;
    }
  }
  function finishSlideZoom() {
    if (!slideGesture || !slideGesture.zooming) return;
    cancelSlideFrame();
    slideGesture.zooming = false;
    var center = slideGesture.center;
    var zoom = clampZoom(slideGesture.targetZoom);
    if (map.options.zoomAnimation) {
      map._animateZoom(center, zoom, true, map.options.zoomSnap);
    } else {
      map._resetView(center, zoom);
    }
  }
  function scheduleSlideZoom(nextZoom) {
    if (!slideGesture) return;
    if (!slideGesture.zooming) {
      slideGesture.zooming = true;
      map._stop();
      slideGesture.center = map.getCenter();
      slideGesture.targetZoom = map.getZoom();
      map._moveStart(true, false);
    }
    slideGesture.targetZoom = nextZoom;
    if (slideGesture.frame != null) return;
    slideGesture.frame = requestAnimationFrame(function () {
      if (!slideGesture) return;
      slideGesture.frame = null;
      if (!slideGesture.zooming) return;
      map._move(slideGesture.center, clampZoom(slideGesture.targetZoom), { pinch: true, round: false });
    });
  }
  function endSlideGesture(event) {
    if (!slideGesture) return;
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    if (slideGesture.active) {
      if (event) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      finishSlideZoom();
      if (slideGesture && slideGesture.draggingWasEnabled) map.dragging.enable();
      suppressClickUntil = Date.now() + 400;
    }
    slideGesture = null;
  }
  mapContainer.addEventListener("touchstart", function (event) {
    if (event.touches.length !== 1) {
      endSlideGesture();
      return;
    }
    var touch = event.touches[0];
    var now = Date.now();
    if (now - lastTapAt < 350 && Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY) < 32) {
      slideGesture = {
        id: touch.identifier,
        startY: touch.clientY,
        startZoom: map.getZoom(),
        active: false,
        zooming: false,
        center: null,
        targetZoom: map.getZoom(),
        frame: null,
        draggingWasEnabled: map.dragging.enabled()
      };
      holdTimer = setTimeout(function () {
        if (!slideGesture) return;
        slideGesture.active = true;
        map._stop();
        map.dragging.disable();
      }, 220);
    }
    lastTapAt = now;
    lastTapX = touch.clientX;
    lastTapY = touch.clientY;
  }, { passive: false, capture: true });
  mapContainer.addEventListener("touchmove", function (event) {
    if (!slideGesture) return;
    var touch = findTouch(event.touches, slideGesture.id);
    if (!touch) return;
    var dy = slideGesture.startY - touch.clientY;
    if (!slideGesture.active && Math.abs(dy) > 10) {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      slideGesture.active = true;
      map.dragging.disable();
    }
    if (slideGesture.active) {
      event.preventDefault();
      event.stopImmediatePropagation();
      var nextZoom = clampZoom(slideGesture.startZoom + dy / 45);
      if (Math.abs(nextZoom - slideGesture.targetZoom) > 1e-6) {
        scheduleSlideZoom(nextZoom);
      }
    }
  }, { passive: false, capture: true });
  mapContainer.addEventListener("touchend", function (event) {
    if (!slideGesture) return;
    if (!findTouch(event.touches, slideGesture.id)) endSlideGesture(event);
  }, { passive: false, capture: true });
  mapContainer.addEventListener("touchcancel", function (event) {
    endSlideGesture(event);
  }, { passive: false, capture: true });

  var measureOverlay = document.getElementById("measure-overlay");
  var measureLine = document.getElementById("measure-line");
  var measurePoint1 = document.getElementById("measure-point-1");
  var measurePoint2 = document.getElementById("measure-point-2");
  var measureLabel = document.getElementById("measure-label");
  var measureUnits = ${JSON.stringify(units)};
  var measureActive = false;
  var measureLastMeters = null;
  var measureHideTimer = null;
  var measureCleanupTimer = null;
  var measureHoldTimer = null;
  var measurePending = null;
  var measureTouchZoomWasEnabled = false;
  var measureTouchGesturesWasEnabled = false;

  function clearMeasureTimers() {
    if (measureHideTimer) { clearTimeout(measureHideTimer); measureHideTimer = null; }
    if (measureCleanupTimer) { clearTimeout(measureCleanupTimer); measureCleanupTimer = null; }
  }
  function cancelMeasureHold() {
    if (measureHoldTimer) { clearTimeout(measureHoldTimer); measureHoldTimer = null; }
    measurePending = null;
  }
  function restoreMeasureTouchZoom() {
    if (measureTouchZoomWasEnabled) {
      map.touchZoom.enable();
      measureTouchZoomWasEnabled = false;
    }
    if (measureTouchGesturesWasEnabled && map.touchGestures) {
      map.touchGestures.enable();
      measureTouchGesturesWasEnabled = false;
    }
  }
  function trimMeasureZero(value) {
    return value.replace(/\.0$/, "");
  }
  function formatMeasureDistance(meters) {
    if (!isFinite(meters) || meters < 0) return "";
    if (measureUnits === "imperial") {
      var feet = meters * 3.28084;
      if (feet < 1000) return Math.round(feet) + " ft";
      return trimMeasureZero((meters / 1609.344).toFixed(1)) + " mi";
    }
    if (meters < 1000) return Math.round(meters) + " m";
    var km = meters / 1000;
    return trimMeasureZero(km.toFixed(km < 10 ? 1 : 0)) + " km";
  }
  function haversineMeasure(a, b) {
    var toRad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toRad;
    var dLng = (b.lng - a.lng) * toRad;
    var lat1 = a.lat * toRad;
    var lat2 = b.lat * toRad;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }
  function updateMeasurePair(t1, t2) {
    var rect = mapContainer.getBoundingClientRect();
    var x1 = t1.clientX - rect.left;
    var y1 = t1.clientY - rect.top;
    var x2 = t2.clientX - rect.left;
    var y2 = t2.clientY - rect.top;
    measureLine.setAttribute("x1", String(x1));
    measureLine.setAttribute("y1", String(y1));
    measureLine.setAttribute("x2", String(x2));
    measureLine.setAttribute("y2", String(y2));
    measurePoint1.setAttribute("cx", String(x1));
    measurePoint1.setAttribute("cy", String(y1));
    measurePoint2.setAttribute("cx", String(x2));
    measurePoint2.setAttribute("cy", String(y2));
    measureLabel.style.left = ((x1 + x2) / 2) + "px";
    measureLabel.style.top = ((y1 + y2) / 2) + "px";
    var p1 = map.containerPointToLatLng(L.point(x1, y1));
    var p2 = map.containerPointToLatLng(L.point(x2, y2));
    measureLastMeters = haversineMeasure(p1, p2);
    measureLabel.textContent = formatMeasureDistance(measureLastMeters);
  }
  function showMeasure(t1, t2) {
    cancelMeasureHold();
    clearMeasureTimers();
    updateMeasurePair(t1, t2);
    measureOverlay.classList.remove("fading");
    measureOverlay.classList.add("active");
    if (!measureActive) {
      measureTouchZoomWasEnabled = !!(map.touchZoom && map.touchZoom.enabled());
      if (measureTouchZoomWasEnabled) map.touchZoom.disable();
      measureTouchGesturesWasEnabled = !!(map.touchGestures && map.touchGestures.enabled());
      if (measureTouchGesturesWasEnabled) map.touchGestures.disable();
    }
    measureActive = true;
  }
  function startMeasureHold(t1, t2) {
    cancelMeasureHold();
    clearMeasureTimers();
    if (measureActive) {
      measureActive = false;
      restoreMeasureTouchZoom();
    }
    measureOverlay.classList.remove("active", "fading");
    measurePending = {
      id1: t1.identifier,
      id2: t2.identifier,
      startX1: t1.clientX,
      startY1: t1.clientY,
      startX2: t2.clientX,
      startY2: t2.clientY,
      t1: t1,
      t2: t2
    };
    measureHoldTimer = setTimeout(function () {
      measureHoldTimer = null;
      if (!measurePending) return;
      var pending = measurePending;
      measurePending = null;
      showMeasure(pending.t1, pending.t2);
    }, 280);
  }
  function scheduleMeasureFade() {
    if (!measureActive) return;
    measureActive = false;
    restoreMeasureTouchZoom();
    if (measureHideTimer) clearTimeout(measureHideTimer);
    measureHideTimer = setTimeout(function () {
      measureHideTimer = null;
      measureOverlay.classList.remove("active");
      measureOverlay.classList.add("fading");
      measureCleanupTimer = setTimeout(function () {
        measureCleanupTimer = null;
        measureOverlay.classList.remove("fading");
      }, 550);
    }, 3000);
  }
  window.setUnits = function (units) {
    measureUnits = units === "imperial" ? "imperial" : "metric";
    if (measureLastMeters != null) measureLabel.textContent = formatMeasureDistance(measureLastMeters);
  };
  mapContainer.addEventListener("touchstart", function (event) {
    if (event.touches.length === 2) startMeasureHold(event.touches[0], event.touches[1]);
  }, { passive: true, capture: true });
  mapContainer.addEventListener("touchmove", function (event) {
    if (event.touches.length !== 2) return;
    if (measurePending) {
      var first = findTouch(event.touches, measurePending.id1);
      var second = findTouch(event.touches, measurePending.id2);
      if (!first || !second) { cancelMeasureHold(); return; }
      var moved1 = Math.hypot(first.clientX - measurePending.startX1, first.clientY - measurePending.startY1);
      var moved2 = Math.hypot(second.clientX - measurePending.startX2, second.clientY - measurePending.startY2);
      if (moved1 > 12 || moved2 > 12) {
        cancelMeasureHold();
        return;
      }
      measurePending.t1 = first;
      measurePending.t2 = second;
    } else if (measureActive) {
      event.stopPropagation();
      updateMeasurePair(event.touches[0], event.touches[1]);
    }
  }, { passive: true, capture: true });
  mapContainer.addEventListener("touchend", function (event) {
    if (measurePending && event.touches.length < 2) cancelMeasureHold();
    if (event.touches.length === 0) scheduleMeasureFade();
  }, { passive: true, capture: true });
  mapContainer.addEventListener("touchcancel", function (event) {
    if (measurePending && event.touches.length < 2) cancelMeasureHold();
    if (event.touches.length === 0) scheduleMeasureFade();
  }, { passive: true, capture: true });

  function postRegion() {
    var c = map.getCenter();
    var b = map.getBounds();
    post({
      type: "region",
      latitude: c.lat,
      longitude: c.lng,
      latitudeDelta: b.getNorth() - b.getSouth(),
      longitudeDelta: b.getEast() - b.getWest()
    });
  }
  var rotateRegionTimer = null;
  map.on("moveend", postRegion);
  map.on("rotate", function () {
    if (rotateRegionTimer) clearTimeout(rotateRegionTimer);
    rotateRegionTimer = setTimeout(function () {
      rotateRegionTimer = null;
      postRegion();
    }, 350);
  });

  map.on("dragstart", function (event) {
    var touches = event && event.originalEvent && event.originalEvent.touches;
    if (touches && touches.length > 1) return;
    post({ type: "usermove" });
  });

  map.on("click", function () {
    if (Date.now() < suppressClickUntil) return;
    post({ type: "dismiss" });
  });

  window.updateUser = function (user) {
    lastUser = user || null;
    if (!user) {
      userLayer.clearLayers();
      userAccuracyCircle = null;
      userMarker = null;
      userMarkerHeadingMode = false;
      return;
    }
    if (typeof user.accuracy === "number" && user.accuracy > 0) {
      if (!userAccuracyCircle) {
        userAccuracyCircle = L.circle([user.lat, user.lon], {
          radius: user.accuracy,
          color: "#3b82f6",
          weight: 1,
          fillColor: "#3b82f6",
          fillOpacity: 0.15
        }).addTo(userLayer);
      } else {
        userAccuracyCircle.setLatLng([user.lat, user.lon]);
        userAccuracyCircle.setRadius(user.accuracy);
      }
    } else if (userAccuracyCircle) {
      userLayer.removeLayer(userAccuracyCircle);
      userAccuracyCircle = null;
    }
    var hasHeading = typeof user.heading === "number" && isFinite(user.heading);
    if (hasHeading) {
      var screenHeading = compassMode ? 0 : user.heading;
      if (!userMarker || !userMarkerHeadingMode) {
        if (userMarker) userLayer.removeLayer(userMarker);
        var arrow =
          '<svg width="36" height="36" viewBox="0 0 36 36" xmlns="http://www.w3.org/2000/svg" style="transform:rotate(' + screenHeading + 'deg);transform-origin:18px 18px">' +
          '<path d="M18 1 L23 17 L18 14 L13 17 Z" fill="#2563eb" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>' +
          '<circle cx="18" cy="18" r="6" fill="#2563eb" stroke="#fff" stroke-width="2"/>' +
          '</svg>';
        var headingIcon = L.divIcon({
          html: '<div class="user-heading">' + arrow + '</div>',
          className: "",
          iconSize: [36, 36],
          iconAnchor: [18, 18]
        });
        userMarker = L.marker([user.lat, user.lon], { icon: headingIcon, interactive: false, keyboard: false })
          .addTo(userLayer);
        userMarkerHeadingMode = true;
      } else {
        userMarker.setLatLng([user.lat, user.lon]);
        var markerElement = userMarker.getElement();
        var svg = markerElement ? markerElement.querySelector("svg") : null;
        if (svg) svg.style.transform = "rotate(" + screenHeading + "deg)";
      }
    } else {
      if (!userMarker || userMarkerHeadingMode) {
        if (userMarker) userLayer.removeLayer(userMarker);
        userMarker = L.circleMarker([user.lat, user.lon], {
          radius: 7,
          color: "#ffffff",
          weight: 2,
          fillColor: "#2563eb",
          fillOpacity: 1
        }).addTo(userLayer);
        userMarkerHeadingMode = false;
      } else {
        userMarker.setLatLng([user.lat, user.lon]);
      }
    }
  };

  function makeMarkerIcon(m, html) {
    var size = m.kind === "cluster" ? 42 : 40;
    var height = m.kind === "cluster" ? 42 : 40;
    return L.divIcon({
      html: html,
      className: "",
      iconSize: [size, height],
      iconAnchor: m.kind === "cluster" ? [21, 21] : [20, 20]
    });
  }

  window.updateMap = function (payload) {
    targetLayer.clearLayers();
    zoomPanel.classList.toggle("raised", !!(payload && payload.selectedId));
    var markers = (payload && payload.markers) || [];
    var nextKeys = {};
    markers.forEach(function (m) {
      var key = (m.kind === "cluster" ? "c-" : "p-") + String(m.id);
      nextKeys[key] = true;
      var selected = payload && String(payload.selectedId) === String(m.id);
      var html;
      if (m.kind === "cluster") {
        html = '<div class="cluster" style="width:42px;height:42px;line-height:38px;background:' + m.color + ';opacity:' + m.opacity + '">' + (m.count || "") + '</div>';
      } else {
        var state = m.opacity < 1 ? " collected" : "";
        if (selected) state += " selected";
        var markerLogo = m.categorySlug === "pramen" ? springSvg : logoSvg;
        html = '<div class="badge-wrap' + state + '">' + markerLogo + '</div>';
      }
      var existing = markerObjects[key];
      if (existing) {
        existing.marker.setLatLng([m.latitude, m.longitude]);
        if (existing.html !== html) {
          existing.marker.setIcon(makeMarkerIcon(m, html));
          existing.html = html;
        }
        var nextTitle = m.title || "";
        if (existing.title !== nextTitle) {
          existing.marker.options.title = nextTitle;
          var el = existing.marker.getElement();
          if (el) el.title = nextTitle;
          existing.title = nextTitle;
        }
      } else {
        var marker = L.marker([m.latitude, m.longitude], {
          icon: makeMarkerIcon(m, html),
          title: m.title || ""
        }).addTo(markerLayer);
        marker.on("click", function (event) {
          if (event) L.DomEvent.stopPropagation(event);
          post({ type: m.kind === "cluster" ? "cluster" : "select", id: m.id });
        });
        markerObjects[key] = { marker: marker, html: html, title: m.title || "" };
      }
    });
    Object.keys(markerObjects).forEach(function (key) {
      if (!nextKeys[key]) {
        markerLayer.removeLayer(markerObjects[key].marker);
        delete markerObjects[key];
      }
    });
    if (payload && Object.prototype.hasOwnProperty.call(payload, "user")) {
      window.updateUser(payload.user);
    }
    var target = payload && payload.target;
    if (target) {
      L.circle([target.lat, target.lon], {
        radius: target.radius,
        color: "#f59e0b",
        weight: 2,
        fillColor: "#f59e0b",
        fillOpacity: 0.12
      }).addTo(targetLayer);
    }
  };

  window.setNavigation = function (payload) {
    navLayer.clearLayers();
    if (!payload || !payload.from || !payload.to) return;
    var from = [payload.from.lat, payload.from.lon];
    var to = [payload.to.lat, payload.to.lon];
    L.polyline([from, to], {
      color: "#1e40af",
      weight: 3,
      opacity: 0.9,
      dashArray: "10 8",
      lineCap: "round",
      interactive: false
    }).addTo(navLayer);
    if (payload.fit) {
      var bounds = L.latLngBounds([from, to]);
      if (!map.getBounds().contains(bounds)) {
        map.fitBounds(bounds, { padding: [56, 56], maxZoom: 16, animate: true });
      }
    }
  };

  window.flyTo = function (lat, lon, latDelta, duration) {
    var zoom = Math.max(1, Math.min(19, Math.round(Math.log2(360 / Math.max(latDelta, 0.00001)))));
    zoom = Math.max(map.getZoom(), zoom);
    map.flyTo([lat, lon], zoom, { duration: Math.max(0, duration || 300) / 1000 });
  };

  window.followUser = function (lat, lon) {
    map.panTo([lat, lon], { animate: true, duration: 0.9, easeLinearity: 1 });
  };

  window.setCompassMode = function (enabled) {
    compassMode = !rotationLocked && !!enabled;
    if (compassMode) {
      if (
        typeof compassHeading === "number" &&
        isFinite(compassHeading) &&
        typeof map.setHeading === "function"
      ) {
        map.setHeading(compassHeading);
      }
    } else {
      if (typeof map.stopHeadingUp === "function") map.stopHeadingUp();
      if (typeof map.setBearing === "function") map.setBearing(0);
    }
    if (lastUser) window.updateUser(lastUser);
  };

  window.setCompassHeading = function (heading) {
    compassHeading = (typeof heading === "number" && isFinite(heading)) ? heading : null;
    if (
      compassMode &&
      !rotationLocked &&
      compassHeading != null &&
      typeof map.setHeading === "function"
    ) {
      map.setHeading(compassHeading);
    }
  };

  window.setRotationLock = function (locked, label) {
    rotationLocked = !!locked;
    map.options.touchRotate = !rotationLocked;
    if (map.dragRotate) {
      if (rotationLocked) map.dragRotate.disable();
      else if (map.options.dragRotate) map.dragRotate.enable();
    }
    if (rotationLockBtn) {
      rotationLockBtn.classList.toggle("active", rotationLocked);
      rotationLockBtn.setAttribute("aria-pressed", rotationLocked ? "true" : "false");
      if (label) {
        rotationLockBtn.setAttribute("aria-label", label);
        rotationLockBtn.title = label;
      }
    }
    if (rotationLocked) {
      compassMode = false;
      if (typeof map.stopHeadingUp === "function") map.stopHeadingUp();
      if (typeof map.setBearing === "function") map.setBearing(0);
      if (typeof map.setHeading === "function") map.setHeading(0);
    }
    if (lastUser) window.updateUser(lastUser);
  };

  post({ type: "ready" });
</script>
</body>
</html>`;
}

/** Command sent to the WebView whenever visible data changes. */
export function leafletUpdateScript(payload: LeafletUpdate): string {
  return `window.updateMap(${JSON.stringify(payload)}); true;`;
}

/** Update only the user dot, accuracy ring, and heading arrow. */
export function leafletUserScript(user: LeafletUser | null): string {
  return `window.updateUser(${JSON.stringify(user)}); true;`;
}

/** Draw or clear the in-app line-of-sight navigation line. */
export function leafletNavigationScript(
  navigation: LeafletNavigation | null,
): string {
  return `window.setNavigation(${JSON.stringify(navigation)}); true;`;
}

/** Command that animates the Leaflet camera to a Google-style region. */
export function leafletFlyToScript(region: LeafletRegion, duration = 300): string {
  return `window.flyTo(${region.latitude},${region.longitude},${region.latitudeDelta},${duration}); true;`;
}

/** Command that pans the Leaflet camera to the live user position without changing zoom. */
export function leafletFollowScript(lat: number, lon: number): string {
  return `window.followUser(${lat},${lon}); true;`;
}

/** Toggle between north-up azimuth display and compass-driven map rotation. */
export function leafletCompassModeScript(enabled: boolean): string {
  return `window.setCompassMode(${JSON.stringify(enabled)}); true;`;
}

/** Lock or unlock map rotation with a localized button label. */
export function leafletRotationLockScript(locked: boolean, label: string): string {
  return `window.setRotationLock(${JSON.stringify(locked)},${JSON.stringify(label)}); true;`;
}

/** Feed the current compass heading to the rotated Leaflet map. */
export function leafletCompassHeadingScript(heading: number | null): string {
  return `window.setCompassHeading(${JSON.stringify(heading)}); true;`;
}

/** Update the distance units used by the two-finger measurement overlay. */
export function leafletUnitsScript(units: "metric" | "imperial"): string {
  return `window.setUnits(${JSON.stringify(units)}); true;`;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function parseLeafletMessage(raw: string): LeafletMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const message = value as Record<string, unknown>;
  if (message.type === "ready") return { type: "ready" };
  if (message.type === "dismiss") return { type: "dismiss" };
  if (message.type === "usermove") return { type: "usermove" };
  if (message.type === "rotationlock") return { type: "rotationlock" };
  if (message.type === "error" && typeof message.message === "string") {
    return { type: "error", message: message.message };
  }
  if (
    message.type === "region" &&
    finiteNumber(message.latitude) &&
    finiteNumber(message.longitude) &&
    finiteNumber(message.latitudeDelta) &&
    finiteNumber(message.longitudeDelta) &&
    Math.abs(message.latitude) <= 90 &&
    Math.abs(message.longitude) <= 360 &&
    message.latitudeDelta > 0 &&
    message.longitudeDelta > 0
  ) {
    return {
      type: "region",
      region: {
        latitude: message.latitude,
        longitude: message.longitude,
        latitudeDelta: message.latitudeDelta,
        longitudeDelta: message.longitudeDelta,
      },
    };
  }
  if (
    message.type === "select" &&
    typeof message.id === "number" &&
    Number.isInteger(message.id)
  ) {
    return { type: "select", id: message.id };
  }
  if (message.type === "cluster" && typeof message.id === "string") {
    return { type: "cluster", id: message.id };
  }
  return null;
}
