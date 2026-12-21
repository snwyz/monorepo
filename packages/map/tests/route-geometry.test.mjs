import assert from "node:assert/strict";
import test from "node:test";
import { loadMapModule } from "./load-map-module.mjs";

const { mergeRoadSections } = loadMapModule("route-geometry");
const { decodeAmapGeometry } = loadMapModule("amap-route-geometry");
const { getTencentRoadPath, decodeTencentGeometry } = loadMapModule("tencent-route-geometry");
const point = (longitude, latitude = 30) => ({ longitude, latitude });
const path = [point(110), point(110.005), point(110.01), point(110.015)];

test("腾讯下标按经纬度数组计算，结束点包含在内，不接受越界范围", () => {
  assert.deepEqual(getTencentRoadPath(path, [2, 7]), path.slice(1, 4));
  for (const range of [undefined, [-2, 3], [1, 3], [0, 8], [0, 6], [4, 3], [0.5, 3]]) {
    assert.equal(getTencentRoadPath(path, range).length, 0);
  }
});
test("只合并首尾相接的同名道路，缺名步骤打断合并且不修改输入", () => {
  const sections = [{ name: " 测试路 ", path: path.slice(0, 2) }, { name: "测试路", path: path.slice(1) }];
  assert.equal(mergeRoadSections(sections).length, 1);
  assert.equal(mergeRoadSections(sections)[0].path.length, 4);
  assert.equal(sections[0].path.length, 2);
  assert.equal(mergeRoadSections([sections[0], { name: [], path }, sections[1]]).length, 2);
  assert.equal(mergeRoadSections([{ name: "无名道路", path }]).length, 0);
});
test("腾讯连续索引的同名步骤不共享端点也合并，保留连接两侧的全部坐标", () => {
  const sections = [
    { name: "青城山路", path: path.slice(0, 2) },
    { name: "青城山路", path: path.slice(2), connectsToPrevious: true },
  ];
  const merged = mergeRoadSections(sections);
  assert.equal(merged.length, 1);
  assert.deepEqual(Array.from(merged[0].path), path);
  assert.equal(sections[0].path.length, 2);
  assert.equal(mergeRoadSections([{ ...sections[0] }, { ...sections[1], connectsToPrevious: false }]).length, 2);
  assert.equal(mergeRoadSections([sections[0], { name: "", path }, sections[1]]).length, 2);
});

test("高德仅去除主路径连续重复点，保留分段点序、无名断点和共享端点", () => {
  const { path, roadSections } = decodeAmapGeometry([
    { road: "甲路", polyline: "110,30;坏值;111,31;111,31" },
    { road: "甲路", polyline: "111,31;112,32" },
    { road: "内部道路", polyline: "112,32;113,33" },
    { road: "甲路", polyline: "113,33;110,30" },
  ]);
  assert.deepEqual(Array.from(path, p => p.longitude), [110, 111, 112, 113, 110]);
  assert.deepEqual(Array.from(roadSections, s => Array.from(s.path, p => p.longitude)),
    [[110, 111, 111, 112], [113, 110]]);
  assert.equal(roadSections[0].path[2], path[1]);
  assert.equal(roadSections[1].path[0], path[3]);
  for (const steps of [undefined, null, [], [{}, { polyline: "0,0;111,91" }]]) {
    assert.equal(decodeAmapGeometry(steps).path.length, 0);
  }
});

test("腾讯按经纬度交替累加，合并连续步骤且不修改原始响应", () => {
  const polyline = Object.freeze([30, 110, 1000000, -2000000, 0, 3000000, -1000000, 0]);
  const { path, roadSections } = decodeTencentGeometry({
    polyline,
    steps: [{ road_name: "甲路", polyline_idx: [0, 3] }, { road_name: "甲路", polyline_idx: [4, 7] }],
  });
  assert.deepEqual(Array.from(path, p => [p.longitude, p.latitude]), [[110, 30], [108, 31], [111, 31], [111, 30]]);
  assert.equal(roadSections.length, 1);
  assert.deepEqual(roadSections[0].path, path);
  for (const invalid of [undefined, [30, 110], [30, 110, 0, 1, 2]]) {
    assert.equal(decodeTencentGeometry({ polyline: invalid }).path.length, 0);
  }
});
