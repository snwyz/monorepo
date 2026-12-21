import assert from "node:assert/strict";
import test from "node:test";
import { loadMapModule } from "./load-map-module.mjs";

const { RouteLegCache } = loadMapModule("route-leg-cache");
const { routePayloadBytes } = loadMapModule("route-payload-size");
const key = '腾讯:方案"🌄';
const path = [
  { latitude: 30, longitude: 110.123456 },
  { longitude: 120, latitude: -0 },
  { latitude: -1.23e-8, longitude: 111 },
];
const leg = {
  id: "起点到终点", travelMode: "walking", distanceMeters: 1234,
  path, roadSections: [
    { name: '路名含"引号"和换行\n', path: path.slice(0, 2) },
    { name: "另一条路", path: [path[1], path[1], path[2]] },
  ],
};
const exactSize = value => new TextEncoder().encode(key + JSON.stringify(value)).byteLength;

test("逐项比对 UTF-8 序列化体积，包含反向分段、扩展坐标和无效数字", () => {
  for (const value of [
    leg, { path }, { path: [] }, { path, roadSections: [] },
    { path, roadSections: [{ name: "支路", path: [] }, { name: "逆向", path: [...path].reverse() }] },
    { ...leg, path: path.map(p => ({ ...p })) },
    { path: [{ ...path[0], altitude: 300 }] },
    { path: [{ latitude: NaN, longitude: Infinity }] },
    { path: [{ ...path[1], toJSON() { return "自定义"; } }] },
    { path, roadSections: Object.assign([], { toJSON: () => "路段" }) },
    { path, roadSections: [null] },
    { path, roadSections: null },
  ]) {
    assert.equal(routePayloadBytes(key, value), exactSize(value));
  }
});

test("同一载荷预算刚好足够时命中，差一个字节时拒绝", () => {
  const bytes = exactSize(leg);
  for (const budget of [bytes, bytes - 1]) {
    const cache = new RouteLegCache(budget);
    try {
      cache.put(key, leg);
      assert.equal(cache.get(key), budget === bytes ? leg : null);
    } finally {
      cache.clear();
    }
  }
});
