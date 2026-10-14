/** 将高德 HTML 标记的屏幕定位交给合成层，保留 SDK 的锚点、旋转与点击命中。 */
export function bindAmapMarkerCompositing(container: HTMLElement): () => void {
  const view = container.ownerDocument?.defaultView;
  if (!view?.MutationObserver) return () => {};
  const className = "roadbook-amap-marker-composited";
  const style = container.ownerDocument.createElement("style");
  style.textContent = `.${className} {
    left: 0 !important;
    top: 0 !important;
    transform: translate3d(var(--rb-marker-x), var(--rb-marker-y), 0) var(--rb-marker-anchor) !important;
  }`;
  container.appendChild(style);

  const synchronize = (marker: Element) => {
    if (!(marker instanceof view.HTMLElement) || !marker.matches(".amap-marker")) return;
    // 保留 SDK 写入的原始内联属性，供其自身的定位、拖动和旋转逻辑继续读取。
    const properties = {
      "--rb-marker-x": marker.style.left || "0px",
      "--rb-marker-y": marker.style.top || "0px",
      "--rb-marker-anchor": marker.style.transform && marker.style.transform !== "none"
        ? marker.style.transform : "translate(0px, 0px)",
    };
    for (const [name, value] of Object.entries(properties)) {
      if (marker.style.getPropertyValue(name) !== value) marker.style.setProperty(name, value);
    }
    marker.classList.add(className);
  };
  const synchronizeTree = (node: Node) => {
    if (!(node instanceof view.Element)) return;
    synchronize(node);
    node.querySelectorAll(".amap-marker").forEach(synchronize);
  };
  const markers = new view.MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") synchronize(record.target as Element);
      else record.addedNodes.forEach(synchronizeTree);
    }
  });
  // 只监听标记层，不扫描瓦片和画布每帧产生的样式更新。
  const attach = () => {
    const layer = container.querySelector(".amap-markers");
    if (!layer) return false;
    synchronizeTree(layer);
    markers.observe(layer, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    return true;
  };
  const discovery = new view.MutationObserver(() => {
    if (attach()) discovery.disconnect();
  });
  if (!attach()) discovery.observe(container, { childList: true, subtree: true });

  return () => {
    discovery.disconnect();
    markers.disconnect();
    container.querySelectorAll<HTMLElement>(`.${className}`).forEach((marker) => {
      marker.classList.remove(className);
      for (const name of ["--rb-marker-x", "--rb-marker-y", "--rb-marker-anchor"]) marker.style.removeProperty(name);
    });
    style.remove();
  };
}
