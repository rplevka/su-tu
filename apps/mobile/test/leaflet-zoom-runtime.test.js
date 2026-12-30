import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mapPath = path.resolve(here, "..", "src", "lib", "leafletMap.ts");

function generatedHtml() {
  const source = fs.readFileSync(mapPath, "utf8");
  const marker = "return `<!DOCTYPE html>";
  const start = source.indexOf(marker);
  const bodyStart = source.indexOf("`", start) + 1;
  const endMarker = "</html>`;";
  const end = source.indexOf(endMarker, bodyStart);
  if (start < 0 || end < 0) throw new Error("leafletHtml template not found");
  let html = source.slice(bodyStart, end + "</html>".length);
  const replacements = [
    ["${LEAFLET_CSS}", ""],
    ["${LEAFLET_JS}", ""],
    ["${LEAFLET_ROTATE_JS}", ""],
    ["${logoLiteral}", "''"],
    ["${springLiteral}", "''"],
    ["${center.latitude}", "49.8"],
    ["${center.longitude}", "15.5"],
    ["${zoom}", "7"],
    ["${JSON.stringify(units)}", '"metric"'],
  ];
  for (const [token, value] of replacements) {
    html = html.replaceAll(token, value);
  }
  if (html.includes("${")) throw new Error("unresolved template interpolation");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  return scripts[scripts.length - 1];
}

function makeElement(id) {
  const listeners = new Map();
  const classes = new Set();
  return {
    id,
    style: {},
    value: "",
    min: "",
    max: "",
    disabled: false,
    textContent: "",
    children: [],
    listeners,
    classList: {
      add(...names) {
        for (const name of names) classes.add(name);
      },
      remove(...names) {
        for (const name of names) classes.delete(name);
      },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) classes.delete(name);
          else classes.add(name);
        } else if (force) classes.add(name);
        else classes.delete(name);
      },
      contains(name) {
        return classes.has(name);
      },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) ?? []) {
        fn(event);
        if (event.stoppedImmediate) break;
      }
    },
    setAttribute(name, value) {
      this[`attr_${name}`] = value;
    },
    appendChild(child) {
      this.children.push(child);
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 360, height: 640 };
    },
    querySelector() {
      return null;
    },
  };
}

function makeLayerHandler() {
  let active = true;
  return {
    enable() {
      active = true;
    },
    disable() {
      active = false;
    },
    enabled() {
      return active;
    },
  };
}

function harness() {
  const code = generatedHtml();
  const elements = new Map();
  for (const id of [
    "map",
    "zoom-panel",
    "zoom-in",
    "zoom-out",
    "zoom-slider",
    "rotation-lock",
    "measure-overlay",
    "measure-line",
    "measure-point-1",
    "measure-point-2",
    "measure-label",
  ]) {
    elements.set(id, makeElement(id));
  }
  const messages = [];
  let map = null;
  const tileOptions = [];
  const timers = new Map();
  let nextTimer = 1;
  const frames = new Map();
  let nextFrame = 1;

  function createMap(element, options) {
    const listeners = new Map();
    const order = [];
    const mapObj = {
      options: { ...options },
      _zoom: 7,
      _center: { lat: 49.8, lng: 15.5 },
      order,
      _stopCalls: [],
      _moveStartCalls: [],
      _moveCalls: [],
      _moveEndCalls: [],
      _animateZoomCalls: [],
      _resetViewCalls: [],
      setZoomCalls: [],
      getCenterCalls: 0,
      dragging: makeLayerHandler(),
      touchZoom: makeLayerHandler(),
      on(types, fn) {
        for (const type of types.split(" ")) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        }
        return mapObj;
      },
      off(types, fn) {
        for (const type of types.split(" ")) {
          const list = listeners.get(type) ?? [];
          listeners.set(type, list.filter((item) => item !== fn));
        }
        return mapObj;
      },
      fire(type, data = {}) {
        for (const fn of [...(listeners.get(type) ?? [])]) {
          fn({ type, ...data });
        }
        return mapObj;
      },
      getZoom() {
        return mapObj._zoom;
      },
      getMinZoom() {
        return 1;
      },
      getMaxZoom() {
        return 19;
      },
      getCenter() {
        mapObj.getCenterCalls += 1;
        order.push("center");
        return mapObj._center;
      },
      getBounds() {
        return {
          getNorth() {
            return 50;
          },
          getSouth() {
            return 49;
          },
          getEast() {
            return 16;
          },
          getWest() {
            return 15;
          },
        };
      },
      getContainer() {
        return element;
      },
      getSize() {
        return { x: 360, y: 640 };
      },
      containerPointToLatLng(point) {
        return { lat: 49.8 + point.y / 1000, lng: 15.5 + point.x / 1000 };
      },
      setView(center, zoom) {
        mapObj._zoom = zoom;
        if (center) mapObj._center = center;
        return mapObj;
      },
      setZoom(zoom, opts) {
        mapObj.setZoomCalls.push({ zoom, opts });
        mapObj._zoom = zoom;
        mapObj.fire("zoom");
        mapObj.fire("zoomend");
        return mapObj;
      },
      zoomIn(delta, opts) {
        return mapObj.setZoom(mapObj._zoom + delta, opts);
      },
      zoomOut(delta, opts) {
        return mapObj.setZoom(mapObj._zoom - delta, opts);
      },
      panTo(center) {
        mapObj._center = center;
        mapObj.fire("movestart");
        mapObj.fire("moveend");
        return mapObj;
      },
      flyTo() {
        return mapObj;
      },
      fitBounds() {
        return mapObj;
      },
      setHeading() {
        return mapObj;
      },
      stopHeadingUp() {
        return mapObj;
      },
      setBearing() {
        return mapObj;
      },
      _stop() {
        mapObj._stopCalls.push({
          moveStarts: mapObj._moveStartCalls.length,
          zoom: mapObj._zoom,
          center: mapObj._center,
        });
        order.push("stop");
        return mapObj;
      },
      _moveStart(zoom, noMove) {
        mapObj._moveStartCalls.push({ zoom, noMove });
        order.push("moveStart");
        mapObj.fire("zoomstart");
        mapObj.fire("movestart");
        return mapObj;
      },
      _move(center, zoom, data, noUpdate) {
        mapObj._moveCalls.push({ center, zoom, data, noUpdate });
        order.push("move");
        mapObj._zoom = zoom;
        if (center) mapObj._center = center;
        mapObj.fire("zoom", data);
        mapObj.fire("move", data);
        return mapObj;
      },
      _moveEnd(zoom) {
        mapObj._moveEndCalls.push(zoom);
        mapObj.fire("zoomend");
        mapObj.fire("moveend");
        return mapObj;
      },
      _animateZoom(center, zoom, animated, noUpdate) {
        mapObj._animateZoomCalls.push({ center, zoom, animated, noUpdate });
        mapObj._zoom = zoom;
        if (center) mapObj._center = center;
        mapObj.fire("zoomanim", { center, zoom, noUpdate });
        mapObj.fire("zoomend");
        mapObj.fire("moveend");
        return mapObj;
      },
      _resetView(center, zoom) {
        mapObj._resetViewCalls.push({ center, zoom });
        mapObj._zoom = zoom;
        if (center) mapObj._center = center;
        mapObj.fire("viewreset");
        return mapObj;
      },
    };
    return mapObj;
  }

  const layer = () => {
    const obj = {
      addTo() {
        return obj;
      },
      clearLayers() {},
      addLayer() {
        return obj;
      },
      removeLayer() {
        return obj;
      },
    };
    return obj;
  };
  const L = {
    map(id, options) {
      map = createMap(elements.get(id), options);
      return map;
    },
    tileLayer(url, options) {
      tileOptions.push({ url, options });
      return { addTo() { return this; } };
    },
    layerGroup: layer,
    divIcon(options) {
      return { options };
    },
    marker() {
      return {
        addTo() {
          return this;
        },
        setLatLng() {
          return this;
        },
        setIcon() {
          return this;
        },
        getElement() {
          return null;
        },
        on() {
          return this;
        },
      };
    },
    circle() {
      return {
        addTo() {
          return this;
        },
        setLatLng() {
          return this;
        },
        setRadius() {
          return this;
        },
      };
    },
    circleMarker() {
      return this.circle();
    },
    polyline() {
      return {
        addTo() {
          return this;
        },
      };
    },
    latLngBounds() {
      return { contains: () => true };
    },
    point(x, y) {
      return { x, y };
    },
    DomEvent: { stopPropagation() {} },
  };
  const sandbox = {
    L,
    console,
    document: {
      getElementById(id) {
        if (!elements.has(id)) throw new Error(`missing element ${id}`);
        return elements.get(id);
      },
    },
    window: {
      ReactNativeWebView: {
        postMessage(raw) {
          messages.push(JSON.parse(raw));
        },
      },
      addEventListener() {},
    },
    setTimeout(fn, ms) {
      const id = nextTimer++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    requestAnimationFrame(fn) {
      const id = nextFrame++;
      frames.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      frames.delete(id);
    },
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  const mapContainer = elements.get("map");

  function touch(type, touches) {
    const event = {
      type,
      touches,
      changedTouches: touches,
      defaultPrevented: false,
      stoppedImmediate: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopImmediatePropagation() {
        this.stoppedImmediate = true;
      },
      stopPropagation() {},
    };
    mapContainer.dispatchEvent(event);
    return event;
  }
  function point(identifier, clientX, clientY) {
    return { identifier, clientX, clientY };
  }
  function runTimers(ms) {
    for (const [id, timer] of [...timers.entries()]) {
      if (ms === undefined || timer.ms === ms) {
        timers.delete(id);
        timer.fn();
      }
    }
  }
  function runFrames() {
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback(Date.now());
  }
  function click(id) {
    elements.get(id).dispatchEvent({
      type: "click",
      stopPropagation() {},
      preventDefault() {},
    });
  }
  function inputZoom(id, value) {
    const element = elements.get(id);
    element.value = String(value);
    element.dispatchEvent({ type: "input", target: element });
  }
  function doubleTapAt(x, y) {
    const first = point(1, x, y);
    touch("touchstart", [first]);
    touch("touchend", []);
    const second = point(1, x, y);
    touch("touchstart", [second]);
    return second;
  }

  return {
    map,
    elements,
    messages,
    tileOptions,
    touch,
    point,
    runTimers,
    runFrames,
    click,
    inputZoom,
    doubleTapAt,
  };
}

describe("leaflet zoom runtime behavior", () => {
  it("stops active map animations before starting slide zoom", () => {
    const h = harness();
    h.map._zoom = 7.4;
    const finger = h.doubleTapAt(100, 100);
    h.touch("touchmove", [h.point(finger.identifier, 100, 50)]);
    h.runFrames();

    assert.equal(h.map._stopCalls.length, 1, "slide start must stop active pan/fly animations");
    assert.equal(h.map._moveStartCalls.length, 1);
    const order = h.map.order;
    const stop = order.indexOf("stop");
    const center = order.indexOf("center");
    const moveStart = order.indexOf("moveStart");
    const move = order.indexOf("move");
    assert.ok(stop >= 0 && center >= 0 && moveStart >= 0 && move >= 0);
    assert.ok(stop < center, "stop animation before capturing the slide center");
    assert.ok(center < moveStart, "capture center before starting zoom events");
    assert.ok(moveStart < move, "start zoom events before moving");
  });

  it("keeps fractional pinch/slide zoom and settles without integer snap", () => {
    const h = harness();
    h.map._zoom = 7.4;
    const finger = h.doubleTapAt(100, 100);
    h.touch("touchmove", [h.point(finger.identifier, 100, 50)]);
    h.runFrames();

    const moved = h.map._moveCalls.at(-1);
    assert.ok(moved, "slide must call Leaflet _move");
    assert.equal(moved.data.pinch, true);
    assert.equal(moved.data.round, false);
    assert.ok(moved.zoom > 8.4 && moved.zoom < 8.6, "slide must keep fractional target zoom");

    h.touch("touchend", []);
    const settled = h.map._animateZoomCalls.at(-1);
    assert.ok(settled, "slide release must settle through Leaflet");
    assert.ok(Math.abs(settled.zoom - moved.zoom) < 1e-9, "release must not snap to integer");
    assert.equal(h.map.setZoomCalls.length, 0, "slide must not call integer setZoom");
    assert.equal(h.map.dragging.enabled(), true, "dragging must restore after release");
  });

  it("clamps slide zoom at min and max limits", () => {
    const high = harness();
    high.map._zoom = 18.7;
    const highFinger = high.doubleTapAt(100, 100);
    high.touch("touchmove", [high.point(highFinger.identifier, 100, -200)]);
    high.runFrames();
    assert.equal(high.map._moveCalls.at(-1).zoom, 19);

    const low = harness();
    low.map._zoom = 1.2;
    const lowFinger = low.doubleTapAt(100, 100);
    low.touch("touchmove", [low.point(lowFinger.identifier, 100, 400)]);
    low.runFrames();
    assert.equal(low.map._moveCalls.at(-1).zoom, 1);
  });

  it("releases a no-movement hold cleanly without zoom animation", () => {
    const h = harness();
    h.doubleTapAt(100, 100);
    h.runTimers(220);
    assert.equal(h.map._stopCalls.length, 1, "hold activation must stop active animations");
    assert.equal(h.map.dragging.enabled(), false);
    h.touch("touchend", []);

    assert.equal(h.map._moveStartCalls.length, 0);
    assert.equal(h.map._animateZoomCalls.length, 0);
    assert.equal(h.map._resetViewCalls.length, 0);
    assert.equal(h.map.dragging.enabled(), true);
  });

  it("steps buttons and slider to integers from fractional zoom", () => {
    const h = harness();
    h.map._zoom = 7.4;
    h.map.fire("zoom");

    assert.equal(h.elements.get("zoom-slider").value, "7");
    h.click("zoom-in");
    assert.equal(h.map.setZoomCalls.at(-1).zoom, 8);
    assert.equal(h.map.setZoomCalls.at(-1).opts.animate, true);

    h.map._zoom = 7.4;
    h.map.fire("zoom");
    h.click("zoom-out");
    assert.equal(h.map.setZoomCalls.at(-1).zoom, 7);

    h.inputZoom("zoom-slider", 12);
    assert.equal(h.map.setZoomCalls.at(-1).zoom, 12);

    h.map._zoom = 19;
    h.map.fire("zoom");
    assert.equal(h.elements.get("zoom-in").disabled, true);
    assert.equal(h.elements.get("zoom-out").disabled, false);

    h.map._zoom = 1;
    h.map.fire("zoom");
    assert.equal(h.elements.get("zoom-out").disabled, true);
  });

  it("posts rotation lock taps from grouped compass control", () => {
    const h = harness();
    h.click("rotation-lock");
    assert.equal(h.messages.at(-1).type, "rotationlock");
  });

  it("locks pinch during two-finger measure and restores it on release", () => {
    const h = harness();
    const first = h.point(1, 100, 100);
    const second = h.point(2, 200, 200);
    h.touch("touchstart", [first, second]);
    h.runTimers(280);
    assert.equal(h.map.touchZoom.enabled(), false, "measurement hold must disable pinch zoom");
    h.touch("touchend", []);
    assert.equal(h.map.touchZoom.enabled(), true, "measurement release must restore pinch zoom");
  });
});
