"use client";
import { useRouteImportVerification } from "@/hooks/use-route-import-verification";

export function RouteImportVerification() {
  const { containerRef, data, ready, error, selectedId, focusVisit, fitRoute } = useRouteImportVerification();
  return <main className="fixed inset-0 bg-stone-100 text-stone-900">
    <div ref={containerRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} role="region" aria-label="导入路线地图" />
    <aside className="absolute right-4 top-4 bottom-4 flex w-[360px] max-w-[calc(100%-32px)] flex-col overflow-hidden rounded-2xl border border-white/80 bg-white/95 shadow-lg max-[760px]:top-auto max-[760px]:h-[280px] max-[760px]:w-[calc(100%-32px)]">
      <header className="shrink-0 border-b border-stone-200 p-4">
        <p className="text-xs text-stone-500">笔记导入 · 本地验证预览</p>
        <h1 className="mt-1 text-lg font-semibold">北疆十二日路线</h1>
        <p className="mt-2 text-sm" aria-live="polite">{error ?? (!data ? "正在读取路线…" : !ready ? "正在加载地图…" : `地图已就绪 · ${data.control_point_count} 次地点经过`)}</p>
        {data && <p className="mt-1 text-sm">路线约 {Math.round(data.driving_distance_meters / 1000)} 公里 · {data.calculated_driving_legs} 段道路 · {data.shuttle_legs} 段区间车</p>}
        <button onClick={fitRoute} disabled={!ready} className="mt-3 rounded-lg bg-stone-900 px-3 py-2 text-sm text-white disabled:opacity-40">查看完整路线</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <p className="mb-3 text-xs leading-5 text-stone-600">按笔记顺序呈现路线。青色为道路形状；灰色虚线为区间车连接示意，不计入自驾里程。地点采用城市、村镇或入口参考落点。</p>
        {data && <ul className="mb-3 rounded-lg bg-stone-100 p-3 text-xs leading-5">
          {data.legs.filter((leg) => leg.road_requirement).map((leg) => <li key={leg.id}>{leg.road_requirement!.name}：{leg.road_requirement!.matched ? "道路已核对" : "道路待核对"}</li>)}
        </ul>}
        <ol aria-label="完整地点顺序">
          {data?.visits.map((visit) => {
            const incoming = data.legs.find((leg) => leg.to_id === visit.id);
            return <li key={visit.id} className="border-b border-stone-100">
              <button className={`flex w-full gap-3 rounded-lg px-2 py-3 text-left ${selectedId === visit.id ? "bg-sky-50" : "hover:bg-stone-50"}`} onClick={() => focusVisit(visit.id)} disabled={!ready}>
                <span className="text-sm text-sky-700">{visit.sequence}</span>
                <span className="min-w-0"><span className="block text-sm font-medium">{visit.source_name}</span><span className="block text-xs leading-5 text-stone-500">{visit.match_name} · 参考落点</span>
                  {incoming?.mode === "shuttle_bus" && <span className="block text-xs text-stone-600">区间车 · 实际线路待确认</span>}
                  {incoming?.status === "road_reference" && <span className="block text-xs text-stone-600">按笔记指定道路呈现</span>}
                  {incoming?.status === "failed" && <span className="block text-xs text-red-700">本段道路计算失败</span>}
                </span>
              </button>
            </li>;
          })}
        </ol>
        {data?.attribution && <p className="mt-3 text-xs text-stone-500">部分道路参考形状 <a href="https://www.openstreetmap.org/copyright" className="underline">© OpenStreetMap contributors</a></p>}
      </div>
    </aside>
  </main>;
}
