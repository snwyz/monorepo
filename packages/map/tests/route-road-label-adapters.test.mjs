import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

// 独立检查真实画布如何使用两家 SDK，不请求网络、不读取生成产物。
async function setup(provider, zoom = 15) {
  const layers = [];
  const maps = [];
  class Coordinate {
    constructor(latitude, longitude) { this.latitude = latitude; this.longitude = longitude; }
    getLat() { return this.latitude; }
    getLng() { return this.longitude; }
  }
  class Pixel {
    constructor(x, y) { this.x = x; this.y = y; }
    getX() { return this.x; }
    getY() { return this.y; }
  }
  const project = (longitude, latitude) => new Pixel((longitude - 110) * 10000, (30 - latitude) * 10000);
  class SDKMap {
    constructor(container, options) { this.options = options; this.zoom = options.zoom; this.events = new Map(); maps.push(this); }
    on(name, handler) { this.events.set(name, handler); }
    off(name) { this.events.delete(name); }
    add() {}
    setStatus() {}
    setDoubleClickZoom() {}
    setDraggable() {}
    getZoom() { return this.zoom; }
    setZoom(zoom) { this.zoom = zoom; this.events.get(provider === "amap" ? "zoomend" : "idle")?.({}); }
    getCenter() { return new Coordinate(30, 110); }
    lngLatToContainer([longitude, latitude]) { return project(longitude, latitude); }
    projectToContainer(coordinate) { const pixel = project(coordinate.longitude, coordinate.latitude); pixel.x += this.shiftX ?? 0; return pixel; }
    destroy() { this.destroyed = true; }
  }
  class Overlay {
    constructor(options) { this.options = options; this.styles = options.styles; this.geometries = options.geometries; this.active = true; layers.push(this); }
    events = new Map();
    on(name, handler) { this.events.set(name, handler); }
    off(name) { this.events.delete(name); }
    setMap(map) { this.active = map !== null; }
    setOptions(options) { Object.assign(this.options, options); }
    setGeometries(geometries) { this.geometries = geometries; }
    setStyles(styles) { this.styles = styles; }
  }
  class Style { constructor(options) { Object.assign(this, options); } }
  const sdk = { Map: SDKMap, Marker: Overlay, Polyline: Overlay, Pixel,
    LatLng: Coordinate, MarkerStyle: Style, PolylineStyle: Style, MultiMarker: Overlay, MultiPolyline: Overlay };
  const context = vm.createContext({
    console: { debug() {}, warn() {}, error() {} }, setTimeout, clearTimeout, URLSearchParams,
    window: { location: { hostname: "test.invalid", origin: "https://test.invalid" }, [provider === "amap" ? "AMap" : "TMap"]: sdk },
    document: { createElement: () => ({ style: {}, children: [], appendChild(child) { this.children.push(child); } }) },
    fetch: async () => ({ ok: true, json: async () => ({ status: "1", rectangle: "110,30;112,32" }) }),
  });
  const modules = new Map();
  function load(path) {
    if (modules.has(path)) return modules.get(path).exports;
    const module = { exports: {} };
    modules.set(path, module);
    const source = ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.CommonJS },
    }).outputText;
    vm.runInContext(`(function(require,module,exports){${source}\n})`, context)(
      (specifier) => load(resolve(dirname(path), `${specifier}.ts`)), module, module.exports,
    );
    return module.exports;
  }
  const exports = load(fileURLToPath(new URL(`../src/${provider === "amap" ? "amap-web" : "tencent-map-web"}.ts`, import.meta.url)));
  const Adapter = exports[provider === "amap" ? "AmapWebAdapter" : "TencentMapWebAdapter"];
  const adapter = await Adapter.create({ key: "test-key" });
  const selections = [];
  const canvas = adapter.createMap({ clientWidth: 1200, clientHeight: 720 }, {
    ...(zoom === null ? {} : { zoom }), onRouteLegSelect: (id) => selections.push(id),
  });
  return {
    canvas, map: maps[0], layers, selections,
    labels: () => provider === "amap" ? layers.filter((layer) => layer.active && layer.options.zIndex === 79).map((layer) => layer.options)
      : layers.find((layer) => layer.options.zIndex === 79).geometries.map((geometry) => layers.find((layer) => layer.options.zIndex === 79).styles[geometry.styleId]),
    outline: () => layers.filter((layer) => layer.active && layer.options.zIndex === 40),
    core: () => layers.filter((layer) => layer.active && layer.options.zIndex === 65),
  };
}
const path = [{ longitude: 110.01, latitude: 29.99 }, { longitude: 110.05, latitude: 29.95 }];
const leg = { id: "outbound", path, roadSections: [{ name: "107省道", path }] };

for (const provider of ["amap", "tencent"]) {
  test(`${provider} 未提供视野时以成都中心和层级 11 建图`, async () => {
    const { map } = await setup(provider, null);
    const { center, zoom } = map.options;
    assert.equal(zoom, 11);
    assert.equal(provider === "amap" ? center[0] : center.longitude, 104.063749);
    assert.equal(provider === "amap" ? center[1] : center.latitude, 30.657297);
  });

  test(`${provider}: 高程只读图层独立更新，浏览位置不平移且销毁后释放`, async () => {
    const fixture = await setup(provider);
    fixture.canvas.setRouteLegs([leg]);
    const routeLayers = fixture.outline();
    fixture.canvas.setElevationHighlight([path]);
    fixture.canvas.setElevationPosition(path[0]);
    fixture.canvas.setElevationPosition(path[1]);
    const highlightLayers = fixture.layers.filter((layer) => layer.active && [135, 136].includes(layer.options.zIndex));
    assert.ok(highlightLayers.length > 0);
    assert.deepEqual(fixture.outline(), routeLayers);
    if (provider === "amap") {
      assert.equal(highlightLayers[0].options.clickable, false);
      assert.equal(fixture.layers.filter((layer) => layer.active && layer.options.zIndex === 170).length, 1);
    } else {
      assert.equal(highlightLayers[0].options.disableInteractive, true);
      assert.equal(highlightLayers[0].geometries.length, 2);
    }
    fixture.canvas.setElevationHighlight([]); fixture.canvas.setElevationPosition(null);
    if (provider === "amap") assert.ok(highlightLayers.every((layer) => !layer.active));
    else assert.equal(highlightLayers[0].geometries.length, 0);
    fixture.canvas.destroy();
    assert.ok(fixture.layers.every((layer) => !layer.active));
  });
  test(`${provider}: 实际画布以供应商正确的角度旋转路名，保持固定字号且不参与点击`, async () => {
    const fixture = await setup(provider);
    fixture.canvas.setRouteLegs([leg]);
    const labels = fixture.labels();
    assert.ok(labels.length > 0);
    if (provider === "amap") {
      assert.ok(Math.abs(labels[0].angle - 45) < 0.001);
      assert.equal(labels[0].anchor, "center");
      assert.equal(labels[0].clickable, false);
      assert.equal(labels[0].content.children[0].height, 16);
    } else {
      assert.ok(Math.abs(labels[0].rotate - 315) < 0.001);
      assert.equal(labels[0].height, 16);
      assert.equal(labels[0].anchor.y, 8);
    }
    fixture.canvas.destroy();
    assert.equal(fixture.map.destroyed, true);
    assert.equal(fixture.map.events.size, 0);
  });

  test(`${provider}: 总览保持细线和白边点击，近景恢复路名且不累积图层`, async () => {
    const fixture = await setup(provider);
    fixture.canvas.setRouteLegs([leg]);
    const initialCount = fixture.labels().length;
    assert.ok(initialCount > 0);
    fixture.map.setZoom(14.99);
    assert.equal(fixture.labels().length, 0);
    fixture.map.setZoom(12);
    const outline = fixture.outline()[0];
    const core = fixture.core()[0];
    const coreStyles = () => provider === "amap"
      ? fixture.core().map((item) => ({ width: item.options.strokeWeight, color: item.options.strokeColor }))
      : core.geometries.map((item) => core.styles[item.styleId]);
    const outlineWidth = () => provider === "amap" ? outline.options.strokeWeight : outline.styles.outline.width;
    assert.equal(outlineWidth(), 12);
    assert.equal(provider === "amap" ? outline.options.strokeColor : outline.styles.outline.color, "#ffffff");
    assert.ok(coreStyles().every((style) => style.width === 6));
    assert.equal(coreStyles().length, 72);
    assert.equal(coreStyles()[0].color, "#05bac4");
    assert.ok(coreStyles().some((style) => style.color === "#07efa2"));
    outline.events.get("click")({ geometry: { id: leg.id } });
    assert.deepEqual(fixture.selections, [leg.id]);
    fixture.map.setZoom(15);
    const labelSource = () => {
      const label = fixture.labels()[0];
      return decodeURIComponent(provider === "amap" ? label.content.children[0].src : label.src);
    };
    assert.equal(labelSource().includes('<rect'), false);
    assert.equal(outlineWidth(), 16);
    fixture.map.setZoom(16);
    assert.equal(outlineWidth(), 18);
    assert.ok(coreStyles().every((style) => style.width === 12));
    assert.equal(fixture.core()[0], core);
    if (provider === "amap") {
      fixture.core()[35].events.get("click")({});
      assert.deepEqual(fixture.selections, [leg.id, leg.id]);
    }
    fixture.canvas.setRouteLegs([{ ...leg, selected: true }]);
    assert.equal(labelSource().includes('<rect'), false);
    fixture.canvas.setRouteLegs([{ ...leg, selected: true, isReturn: true }]);
    assert.ok(labelSource().includes('<rect'));
    fixture.canvas.setRouteLegs([leg]);
    assert.equal(labelSource().includes('<rect'), false);
    assert.equal(fixture.labels().length, initialCount);
    fixture.canvas.destroy();
    assert.equal(outline.events.size, 0);
  });

  test(`${provider}: 重合返程路名使用蓝色，旧结果及失败路段不留有效标注`, async () => {
    const fixture = await setup(provider);
    fixture.canvas.setRouteLegs([leg, { ...leg, id: "return", isReturn: true }]);
    const labels = fixture.labels();
    assert.ok(labels.length > 0);
    const source = provider === "amap" ? labels[0].content.children[0].src : labels[0].src;
    assert.ok(decodeURIComponent(source).includes('stroke="#0060b5"'));
    const cores = fixture.core();
    const returnColor = provider === "amap"
      ? cores[cores.length - 1].options.strokeColor
      : cores[0].styles[cores[0].geometries[cores[0].geometries.length - 1].styleId].color;
    assert.equal(returnColor, "#1297ff");
    fixture.canvas.setRouteLegs([{ ...leg, stale: true }, { ...leg, id: "failed", failed: true }]);
    assert.equal(fixture.labels().length, 0);
    if (provider === "amap") assert.equal(fixture.core().length, 0);
    else assert.equal(fixture.core()[0].geometries.length, 0);
    fixture.canvas.destroy();
  });
}

test("tencent: 平移结束不依赖瓦片空闲事件，及时剔除屏幕外路名", async () => {
  const fixture = await setup("tencent");
  fixture.canvas.setRouteLegs([leg]);
  const count = fixture.labels().length;
  assert.ok(count > 0);
  fixture.map.shiftX = 1400;
  fixture.map.events.get("panend")?.({});
  assert.equal(fixture.labels().length, 0);
  fixture.map.shiftX = 0;
  fixture.map.events.get("resize")?.({});
  assert.equal(fixture.labels().length, count);
  fixture.canvas.destroy();
});
