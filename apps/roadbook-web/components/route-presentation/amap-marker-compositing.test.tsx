import { afterEach, describe, expect, it, vi } from "vitest";
import { bindAmapMarkerCompositing } from "../../../../packages/map/src/amap-marker-compositing";

const disposers: (() => void)[] = [];
afterEach(() => {
  disposers.splice(0).forEach((dispose) => dispose());
  document.body.replaceChildren();
});

function setup() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const dispose = bindAmapMarkerCompositing(container);
  disposers.push(dispose);
  const layer = document.createElement("div");
  layer.className = "amap-markers";
  container.appendChild(layer);
  return { container, layer, dispose };
}

function addMarker(layer: HTMLElement) {
  const marker = document.createElement("div");
  marker.className = "amap-marker";
  marker.style.cssText = "position: absolute; left: 100px; top: 200px; transform: translate(-8px, -52px) rotate(15deg); z-index: 120";
  layer.appendChild(marker);
  return marker;
}

describe("高德标记合成层定位", () => {
  it("接管延迟创建的标记，同时保留 SDK 坐标、锚点、层级和点击处理", async () => {
    const { layer } = setup();
    const marker = addMarker(layer);
    const click = vi.fn();
    marker.addEventListener("click", click);
    await vi.waitFor(() => expect(marker.classList.contains("roadbook-amap-marker-composited")).toBe(true));
    expect(marker.style.left).toBe("100px");
    expect(marker.style.top).toBe("200px");
    expect(marker.style.getPropertyValue("--rb-marker-anchor")).toBe(marker.style.transform);
    expect(marker.style.zIndex).toBe("120");
    marker.click();
    expect(click).toHaveBeenCalledOnce();
  });

  it("跟随连续 SDK 定位与旋转更新，不修改其他图层", async () => {
    const { layer } = setup();
    const marker = addMarker(layer);
    const other = document.createElement("div");
    other.style.left = "40px";
    layer.appendChild(other);
    await vi.waitFor(() => expect(marker.classList.contains("roadbook-amap-marker-composited")).toBe(true));
    marker.style.left = "-12.5px";
    marker.style.top = "80px";
    marker.style.transform = "translate(-8px, -52px) rotate(30deg)";
    await vi.waitFor(() => expect(marker.style.getPropertyValue("--rb-marker-x")).toBe("-12.5px"));
    expect(marker.style.getPropertyValue("--rb-marker-y")).toBe("80px");
    expect(marker.style.getPropertyValue("--rb-marker-anchor")).toBe(marker.style.transform);
    expect(other.style.cssText).toBe("left: 40px;");
    expect(other.className).toBe("");
  });

  it("地图销毁时解除监听和样式，不保留旧供应商的 DOM 副作用", async () => {
    const { container, layer, dispose } = setup();
    const marker = addMarker(layer);
    await vi.waitFor(() => expect(marker.classList.contains("roadbook-amap-marker-composited")).toBe(true));
    dispose();
    marker.style.left = "90px";
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(marker.className).toBe("amap-marker");
    expect(marker.style.getPropertyValue("--rb-marker-x")).toBe("");
    expect(marker.style.left).toBe("90px");
    expect(container.querySelector("style")).toBeNull();
  });
});
