export type Pixel = { x: number; y: number };

const COVER_RADIUS = 14;
const BLOCK_SEGMENTS = 32;

function coversPoint(pixels: Pixel[], point: Pixel, start: number, end: number) {
  for (let index = start; index <= end; index++) {
    const from = pixels[index - 1];
    const to = pixels[index];
    if (
      point.x < Math.min(from.x, to.x) - COVER_RADIUS ||
      point.x > Math.max(from.x, to.x) + COVER_RADIUS ||
      point.y < Math.min(from.y, to.y) - COVER_RADIUS ||
      point.y > Math.max(from.y, to.y) + COVER_RADIUS
    ) continue;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const ratio = Math.max(
      0,
      Math.min(
        1,
        ((point.x - from.x) * dx + (point.y - from.y) * dy) /
          (dx * dx + dy * dy || 1),
      ),
    );
    if (
      Math.hypot(point.x - from.x - dx * ratio, point.y - from.y - dy * ratio) <
      COVER_RADIUS
    )
      return true;
  }
  return false;
}

// 每块包含连续线段，边界顶点归两侧共享。只筛除不可能命中的块，最终仍按点线距离判定。
function indexSegments(pixels: Pixel[]) {
  const blocks = [];
  for (let start = 1; start < pixels.length; start += BLOCK_SEGMENTS) {
    const end = Math.min(start + BLOCK_SEGMENTS - 1, pixels.length - 1);
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (let i = start - 1; i <= end; i++) {
      const { x, y } = pixels[i];
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    blocks.push({ start, end, left, right, top, bottom });
  }
  return blocks;
}

// 只在当前视口内复用。没有下层路名需要避让时，不构建索引。
export function createRouteOcclusion(pixels: Pixel[]) {
  let blocks: ReturnType<typeof indexSegments> | undefined;
  return (point: Pixel) => {
    if (pixels.length <= BLOCK_SEGMENTS + 1) {
      return coversPoint(pixels, point, 1, pixels.length - 1);
    }
    blocks ??= indexSegments(pixels);
    for (const block of blocks) {
      if (
        point.x < block.left - COVER_RADIUS || point.x > block.right + COVER_RADIUS ||
        point.y < block.top - COVER_RADIUS || point.y > block.bottom + COVER_RADIUS
      ) continue;
      if (coversPoint(pixels, point, block.start, block.end)) return true;
    }
    return false;
  };
}
