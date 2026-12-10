/**
 * Leaflet + OpenStreetMap bridge for the Android WebView map.
 * No Google Maps key and no native map SDK.
 */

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
  opacity: number;
};

export type LeafletUpdate = {
  markers: LeafletMarker[];
  user?: { lat: number; lon: number; accuracy: number | null } | null;
  target?: { lat: number; lon: number; radius: number } | null;
};

export type LeafletMessage =
  | { type: "ready" }
  | { type: "error"; message: string }
  | { type: "region"; region: LeafletRegion }
  | { type: "select"; id: number }
  | { type: "cluster"; id: string };

/** Match a Google-style latitudeDelta to a Leaflet integer zoom. */
export function zoomForLatitudeDelta(latitudeDelta: number): number {
  const delta =
    Number.isFinite(latitudeDelta) && latitudeDelta > 0 ? latitudeDelta : 3.5;
  return Math.max(1, Math.min(19, Math.round(Math.log2(360 / delta))));
}

/** HTML document loaded once by the WebView. */
export function leafletHtml(center: LeafletRegion): string {
  const zoom = zoomForLatitudeDelta(center.latitudeDelta);
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<style>
  html, body, #map { height: 100%; margin: 0; background: #e5e7eb; }
  .pin, .cluster { box-sizing: border-box; border: 2px solid #fff; box-shadow: 0 1px 4px rgba(0,0,0,0.45); }
  .pin { display: block; border-radius: 50%; }
  .cluster { display: block; border-radius: 50%; color: #fff; font: 600 13px/30px system-ui, sans-serif; text-align: center; }
  .leaflet-control-attribution { font-size: 9px; }
</style>
</head>
<body>
<div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
  function post(message) {
    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
    }
  }
  window.addEventListener("error", function (event) {
    post({ type: "error", message: String((event && event.message) || "map failed") });
  }, true);

  var map = L.map("map", { zoomControl: false, preferCanvas: true })
    .setView([${center.latitude},${center.longitude}], ${zoom});
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(map);

  var markerLayer = L.layerGroup().addTo(map);
  var userLayer = L.layerGroup().addTo(map);
  var targetLayer = L.layerGroup().addTo(map);

  map.on("moveend", function () {
    var c = map.getCenter();
    var b = map.getBounds();
    post({
      type: "region",
      latitude: c.lat,
      longitude: c.lng,
      latitudeDelta: b.getNorth() - b.getSouth(),
      longitudeDelta: b.getEast() - b.getWest()
    });
  });

  window.updateMap = function (payload) {
    markerLayer.clearLayers();
    userLayer.clearLayers();
    targetLayer.clearLayers();
    var markers = (payload && payload.markers) || [];
    markers.forEach(function (m) {
      var size = m.kind === "cluster" ? 34 : 18;
      var html = m.kind === "cluster"
        ? '<div class="cluster" style="width:34px;height:34px;line-height:30px;background:' + m.color + ';opacity:' + m.opacity + '">' + (m.count || "") + '</div>'
        : '<div class="pin" style="width:18px;height:18px;background:' + m.color + ';opacity:' + m.opacity + '"></div>';
      var icon = L.divIcon({
        html: html,
        className: "",
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2]
      });
      var marker = L.marker([m.latitude, m.longitude], { icon: icon, title: m.title || "" })
        .addTo(markerLayer);
      marker.on("click", function () {
        post({ type: m.kind === "cluster" ? "cluster" : "select", id: m.id });
      });
    });
    var user = payload && payload.user;
    if (user) {
      if (typeof user.accuracy === "number" && user.accuracy > 0) {
        L.circle([user.lat, user.lon], {
          radius: user.accuracy,
          color: "#3b82f6",
          weight: 1,
          fillColor: "#3b82f6",
          fillOpacity: 0.15
        }).addTo(userLayer);
      }
      L.circleMarker([user.lat, user.lon], {
        radius: 7,
        color: "#ffffff",
        weight: 2,
        fillColor: "#2563eb",
        fillOpacity: 1
      }).addTo(userLayer);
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

  window.flyTo = function (lat, lon, latDelta, duration) {
    var zoom = Math.max(1, Math.min(19, Math.round(Math.log2(360 / Math.max(latDelta, 0.00001)))));
    map.flyTo([lat, lon], zoom, { duration: Math.max(0, duration || 300) / 1000 });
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

/** Command that animates the Leaflet camera to a Google-style region. */
export function leafletFlyToScript(region: LeafletRegion, duration = 300): string {
  return `window.flyTo(${region.latitude},${region.longitude},${region.latitudeDelta},${duration}); true;`;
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
