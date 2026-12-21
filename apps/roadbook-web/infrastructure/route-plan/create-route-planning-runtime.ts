import { AmapWebAdapter, TencentMapWebAdapter } from "@roadbook/map/web";
import { hasRouteLeg } from "@/domain/route-planning/model";
import { createMapConnection } from "@/application/map-platform/map-connection";
import { createRouteCalculationActor, queryRouteCalculation } from "@/application/route-calculation/route-calculation-actor";
import { createRoutePlanPersistence } from "@/application/route-plan/route-plan-persistence";
import { createRoutePlanSession } from "@/application/route-plan/route-plan-session";
import type { AccountRouteLibrary } from "@/application/route-plan/account-route-library";
import { LocalRoutePlanRepository } from "./local-route-plan-repository";

// 装配只连接能力，不承载编辑、保存或算路规则。
export function createRoutePlanningRuntime() {
  const repository = new LocalRoutePlanRepository();
  let planningOwner: AccountRouteLibrary | undefined;
  let library: AccountRouteLibrary | undefined;
  const persistence = createRoutePlanPersistence({
    list: () => repository.list(), load: id => repository.load(id),
    delete: id => repository.delete(id), clearAll: () => repository.clearAll(),
    save(plan) {
      if (!library) return repository.save(plan);
      if (library.owns(plan.id)) return library.stage(plan, plan.provider!, Boolean(plan.includeReturn));
      if (session.state.getState().activePlan?.id !== plan.id) throw new Error("当前路线已切换");
      const item = library.adopt(plan, plan.provider!, Boolean(plan.includeReturn));
      session.attachAccountPlan(item.plan);
    },
  }, 360, plan => ({ ...plan, provider: map.state.getState().provider, includeReturn: actor.getSnapshot().context.wantsReturn }));
  const session = createRoutePlanSession(repository, persistence);
  function syncActiveGuestPlan() {
    const plan = session.state.getState().activePlan;
    if (!library || !plan || library.owns(plan.id) || !hasRouteLeg(plan.controlPoints)) return;
    persistence.schedule(plan);
    persistence.flush(plan.id);
  }
  const map = createMapConnection((provider) => provider === "amap"
    ? AmapWebAdapter.create({ key: process.env.NEXT_PUBLIC_AMAP_KEY ?? "" })
    : TencentMapWebAdapter.create({ key: process.env.NEXT_PUBLIC_TENCENT_MAP_KEY ?? "" }));
  let actor = createRouteCalculationActor();
  const listeners = new Set<() => void>();
  let cleanup = () => {};
  const calculation = {
    getSnapshot: () => actor.getSnapshot(),
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    send: (event: Parameters<typeof actor.send>[0]) => actor.send(event),
  };
  return {
    session, persistence, map, calculation, syncActiveGuestPlan,
    beginPlanning(plan: Parameters<typeof session.beginPlanning>[0]) {
      if (!session.beginPlanning(plan, first => {
        library?.register(first, map.state.getState().provider);
        planningOwner = undefined;
      })) return false;
      planningOwner = library;
      return true;
    },
    get library() { return library; },
    bindLibrary(next: AccountRouteLibrary) {
      const current = session.state.getState().activePlan;
      if (current) persistence.flush(current.id);
      library = next;
      if (current && !hasRouteLeg(current.controlPoints)) planningOwner = next;
      syncActiveGuestPlan();
      return () => {
        const plan = session.state.getState().activePlan;
        if (plan && (next.owns(plan.id) || planningOwner === next && plan.controlPoints.length < 2)) {
          planningOwner = undefined;
          persistence.flush(plan.id);
          persistence.discard(plan.id);
          session.reset();
          map.state.getState().adapter?.clearRouteCache?.();
        }
        library = undefined;
      };
    },
    saveSettings() {
      const plan = session.state.getState().activePlan;
      if (plan) persistence.schedule(plan);
    },
    async exportRoutes() {
      const { exportLocalRoutes } = await import("@/application/route-plan/route-plan-archive");
      const plan = session.state.getState().activePlan;
      if (plan && !persistence.flush(plan.id)) throw new Error("当前路线尚未保存，请先重试保存");
      return exportLocalRoutes(repository);
    },
    async importRoutes(source: string) {
      const { importLocalRoutes } = await import("@/application/route-plan/route-plan-archive");
      const plan = session.state.getState().activePlan;
      if (plan && !persistence.flush(plan.id)) throw new Error("当前路线尚未保存，请先重试保存");
      const count = importLocalRoutes(repository, source, () => crypto.randomUUID());
      session.refreshCatalog();
      return count;
    },
    start() {
      // Effect 重挂载创建新流程，避免复用已经停止的 actor。
      actor = createRouteCalculationActor();
      const observer = actor.subscribe((snapshot) => {
        session.captureThumbnail(queryRouteCalculation(snapshot).published);
        listeners.forEach((listener) => listener());
      });
      actor.start();
      const syncInput = () => {
        const { activePlan, activation } = session.state.getState();
        const { provider, adapter, status } = map.state.getState();
        actor.send({ type: "INPUT", input: { plan: activePlan, activation, provider, adapter, connection: status,
          restoreReturn: activePlan ? library?.owns(activePlan.id) ? library.wantsReturn(activePlan.id) : activePlan.includeReturn : false } });
      };
      const unsubscribePlan = session.state.subscribe((next, previous) => {
        if (next.activePlan !== previous.activePlan || next.activation !== previous.activation) syncInput();
      });
      const unsubscribeMap = map.state.subscribe((next, prev) => {
        if (next.adapter !== prev.adapter) prev.adapter?.clearRouteCache?.();
        syncInput();
      });
      const unsubscribeSave = persistence.state.subscribe((receipt) => {
        if (receipt.status === "saved") session.refreshCatalog();
      });
      session.refreshCatalog();
      syncInput();
      map.select(map.state.getState().provider);
      const flushActive = () => {
        const plan = session.state.getState().activePlan;
        if (plan) persistence.flush(plan.id);
      };
      window.addEventListener("pagehide", flushActive);
      cleanup = () => {
        window.removeEventListener("pagehide", flushActive);
        persistence.dispose();
        unsubscribePlan(); unsubscribeMap(); unsubscribeSave();
        observer.unsubscribe(); actor.stop(); map.state.getState().adapter?.clearRouteCache?.(); map.dispose();
      };
    },
    dispose: () => cleanup(),
  };
}
