import type { DrivingRouteLeg } from "./web-types";

// 私人编辑串行。分享预览允许两个在途请求，发起间隔仍由适配器控制。
// 后段先返回时只暂存，始终按连续的起点前缀交给地图。
export async function loadRouteLegs<T>(
  connections: T[],
  load: (connection: T) => Promise<DrivingRouteLeg>,
  { concurrency, onProgress }: { concurrency: 1 | 2; onProgress?: (legs: DrivingRouteLeg[]) => void },
) {
  const legs: DrivingRouteLeg[] = [];
  let next = 0;
  let contiguous = 0;
  let failed = false;
  async function worker() {
    while (!failed && next < connections.length) {
      const index = next++;
      try {
        legs[index] = await load(connections[index]);
        if (failed || index !== contiguous) continue;
        while (legs[contiguous]) contiguous++;
        if (contiguous < connections.length) onProgress?.(legs.slice(0, contiguous));
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return legs;
}
