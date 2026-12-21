import assert from "node:assert/strict";
import test from "node:test";
import { createRouteOcclusion } from "../src/route-occlusion.ts";

test("跨块长线、重复点、线段两端保持严格小于 14 像素的遮挡边界", () => {
  for (const count of [1, 32, 33, 64, 65]) {
    const pixels = Array.from({ length: count }, () => ({ x: -500, y: 20 }));
    pixels.push({ x: 500, y: 20 });
    const covers = createRouteOcclusion(pixels);
    assert.equal(covers({ x: 0, y: 33.99 }), true);
    assert.equal(covers({ x: 0, y: 34 }), false);
    assert.equal(covers({ x: -513, y: 20 }), true);
    assert.equal(covers({ x: 514, y: 20 }), false);
  }
});

test("分块索引与逐段计算在折返、斜线和离屏路径上完全一致", () => {
  const pixels = Array.from({ length: 175 }, (_, i) => ({
    x: Math.sin(i / 21) * 330, y: Math.cos(i / 13) * 200,
  }));
  const covers = createRouteOcclusion(pixels);
  for (let x = -350; x <= 350; x += 17) {
    for (let y = -220; y <= 220; y += 13) {
      const expected = pixels.some((b, i) => {
        if (!i) return false;
        const a = pixels[i - 1];
        const dx = b.x - a.x, dy = b.y - a.y;
        const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
        return (x - a.x - t * dx) ** 2 + (y - a.y - t * dy) ** 2 < 14 ** 2;
      });
      assert.equal(covers({ x, y }), expected);
    }
  }
});
