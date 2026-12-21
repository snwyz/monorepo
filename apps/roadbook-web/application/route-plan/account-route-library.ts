import { hasRouteLeg } from "@/domain/route-planning/model";
import { createStore } from "zustand/vanilla";
import type { WebMapProvider } from "@roadbook/map/web";
import { createRoutePlan, type RoutePlan, type RoutePlanSummary } from "@/domain/route-planning/model";
import { cloudClient, CloudRouteError, type Content, type Saved, type Summary } from "@/infrastructure/route-plan/cloud-routes";
import { legacyReceipt, publicationContent, sameContent } from "@/infrastructure/route-plan/local-route-publication";

interface CachedRoute {
  plan: RoutePlan;
  provider: WebMapProvider;
  includeReturn: boolean;
  remoteId?: string;
  source?: { id: string; updatedAt: string };
  version: number;
  dirty: boolean;
  conflict?: boolean;
  // 未收到回执时，重放原请求。新编辑保留在 plan 中，等上一版确认后再发送。
  attempt?: { key: string; content: Content };
}
type Issue = "retry" | "conflict";
interface LibraryState {
  loading: boolean;
  listError: boolean;
  change: number;
}

function validPoints(points: Content["controlPoints"]) {
  return Array.isArray(points) && points.every(point => point && typeof point.id === "string"
    && typeof point.name === "string" && Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
}

function snapshot(entry: CachedRoute) {
  return publicationContent(entry.plan, entry.provider, entry.includeReturn);
}

function summarize(plan: RoutePlan): RoutePlanSummary {
  return {
    id: plan.id, name: plan.name, updatedAt: plan.updatedAt, schemaVersion: 1, loadable: true,
    controlPointCount: plan.controlPoints.length, startPointName: plan.controlPoints[0]?.name,
    lastControlPointName: plan.controlPoints[plan.controlPoints.length - 1]?.name, thumbnail: plan.thumbnail,
  };
}

export class AccountRouteLibrary {
  readonly state = createStore<LibraryState>(() => ({ loading: true, listError: false, change: 0 }));
  private readonly cache = new Map<string, CachedRoute>();
  private readonly issues = new Map<string, Issue>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly writes = new Map<string, Promise<Saved>>();
  private readonly removed = new Set<string>();
  private readonly removing = new Set<string>();
  private remote = new Map<string, Summary>();
  private generation = 0;
  private request = 0;
  private active = false;
  private readonly prefix: string;

  constructor(readonly owner: string, readonly api = cloudClient(owner, null)) {
    this.prefix = "roadbook:account-routes:v1:" + owner + ":";
  }

  private notify() {
    this.state.setState(s => ({ change: s.change + 1 }));
  }

  start() {
    this.active = true;
    this.generation++;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(this.prefix)) continue;
        try {
          const item: CachedRoute = JSON.parse(localStorage.getItem(key) ?? "null");
          if (item?.plan?.schemaVersion === 1 && validPoints(item.plan.controlPoints)
            && key === this.prefix + item.plan.id && Number.isSafeInteger(item.version) && item.version >= 0
            && (item.version === 0 ? !item.remoteId : typeof item.remoteId === "string" && Boolean(item.remoteId))
            && (item.provider === "amap" || item.provider === "tencent")
            && Number.isFinite(Date.parse(item.plan.updatedAt))) {
            // 检查本机快照和待重放内容，损坏的记录不能阻断目录或进入队列。
            if (item.attempt && (!item.attempt.key || !validPoints(item.attempt.content?.controlPoints))) continue;
            this.cache.set(item.plan.id, item);
            if (item.conflict) this.issues.set(item.plan.id, "conflict");
          }
        } catch { /* 单条损坏不影响其他草稿。 */ }
      }
    } catch { /* 禁用存储时仍可展示账号路线，写入时显式报错。 */ }
    this.notify();
    this.reconnect();
    window.addEventListener("online", this.reconnect);
    return () => {
      this.active = false;
      this.generation++;
      this.request++;
      window.removeEventListener("online", this.reconnect);
      this.timers.forEach(clearTimeout);
      this.timers.clear();
      this.writes.clear();
    };
  }

  private reconnect = () => {
    void this.refresh();
    for (const [id, item] of this.cache) {
      if (item.dirty && this.issues.get(id) !== "conflict") this.schedule(id);
    }
  };

  async refresh() {
    const request = ++this.request;
    const previous = this.remote;
    const rows = new Map<string, Summary>();
    this.state.setState({ loading: true, listError: false });
    try {
      let cursor: string | null = "";
      do {
        const page = await this.api.list(cursor);
        if (!this.active || request !== this.request) return;
        for (const row of page.plans) if (!this.removed.has(row.id)) rows.set(row.id, row);
        cursor = page.before;
      } while (cursor);
      // 拉取期间若已有写回，以本地刚收到的回执为准。
      for (const [id, row] of this.remote) {
        if (previous.get(id) !== row && row.version >= (rows.get(id)?.version ?? 0)) rows.set(id, row);
      }
      for (const id of previous.keys()) if (!this.remote.has(id)) rows.delete(id);
      for (const id of this.removed) rows.delete(id);
      this.remote = rows;
      this.state.setState({ loading: false, listError: false });
    } catch {
      if (this.active && request === this.request) this.state.setState({ loading: false, listError: true });
    }
  }

  owns(id: string) { return this.cache.has(id); }
  sourceId(id: string) { return this.cache.get(id)?.source?.id; }
  issue(id: string) { return this.issues.get(id); }
  bound(id: string) { return Boolean(this.cache.get(id)?.remoteId); }
  syncStatus(id: string) {
    const item = this.cache.get(id);
    if (this.issues.get(id) === "retry" && item?.attempt && typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
    if (this.issues.has(id)) return "failed";
    if (item?.dirty) return "pending";
    return item?.remoteId ? "synced" : undefined;
  }
  isCurrent(id: string, saved: Saved) {
    const item = this.cache.get(id);
    return this.active && !this.removing.has(id) && !item?.dirty && item?.remoteId === saved.id
      && item.version === saved.version && this.remote.get(saved.id)?.version === saved.version
      && sameContent(snapshot(item), saved.content);
  }
  wantsReturn(id: string) { return this.cache.get(id)?.includeReturn ?? false; }
  isAccountRoute(id: string) { return this.owns(id) || this.remote.has(id); }

  catalog(guests: RoutePlanSummary[], state = this.state.getState()) {
    const result = new Map<string, RoutePlanSummary>();
    const linked = new Set<string>();
    const { loading, listError } = state;
    for (const guest of guests) {
      result.set(guest.id, guest);
    }
    for (const [id, item] of this.cache) {
      const remote = item.remoteId && this.remote.get(item.remoteId);
      if (item.remoteId && !remote && !item.dirty && !loading && !listError) continue;
      if (item.source && result.get(item.source.id)?.updatedAt === item.source.updatedAt) result.delete(item.source.id);
      if (item.remoteId) linked.add(item.remoteId);
      const summary = summarize(item.plan);
      if (remote && !item.dirty) {
        summary.updatedAt = remote.updatedAt;
        if (remote.version > item.version) {
          summary.name = remote.name;
          summary.thumbnail = undefined;
          summary.countUnknown = true;
        }
      }
      result.set(id, summary);
    }
    for (const row of this.remote.values()) {
      if (!linked.has(row.id)) result.set(row.id, {
        id: row.id, name: row.name, updatedAt: row.updatedAt, controlPointCount: 0, countUnknown: true,
        schemaVersion: 1, loadable: true,
      });
    }
    return Array.from(result.values()).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  private store(item: CachedRoute) {
    if (!this.active || !hasRouteLeg(item.plan.controlPoints)) throw new Error("账号或路线不可用");
    const id = item.plan.id;
    this.cache.set(id, item);
    try {
      localStorage.setItem(this.prefix + id, JSON.stringify(item));
    } catch {
      this.issues.set(id, "retry");
      throw new Error("本机空间不足，暂时无法缓存路线");
    } finally { this.notify(); }
  }

  register(plan: RoutePlan, provider: WebMapProvider) {
    if (!this.active || !hasRouteLeg(plan.controlPoints)) return;
    this.cache.set(plan.id, { plan, provider, includeReturn: false, dirty: true, version: 0 });
  }

  stage(plan: RoutePlan, provider: WebMapProvider, includeReturn: boolean) {
    const item = this.cache.get(plan.id);
    if (this.removing.has(plan.id) || !item) throw new Error("当前路线不属于此账号");
    const next = { ...item, plan, provider, includeReturn };
    const changed = !sameContent(snapshot(item), snapshot(next));
    if (changed) next.dirty = true;
    this.store(next);
    if (next.dirty && this.issues.get(plan.id) !== "conflict") this.schedule(plan.id);
  }

  private schedule(id: string) {
    clearTimeout(this.timers.get(id));
    if (!this.active || this.removing.has(id)) return;
    this.timers.set(id, setTimeout(() => {
      void this.flush(id).catch(() => { /* 错误已记录在目录及规划页。 */ });
    }, 700));
  }

  flush(id: string): Promise<Saved> {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const current = this.writes.get(id);
    if (current) return current;
    const generation = this.generation;
    const write = this.drain(id, generation).catch(error => {
      if (generation === this.generation) {
        const conflict = error instanceof CloudRouteError && [404, 409].includes(error.status);
        this.issues.set(id, conflict ? "conflict" : "retry");
        const entry = this.cache.get(id);
        if (entry && error instanceof CloudRouteError && [400, 404, 409, 422].includes(error.status)) {
          // 已明确拒绝的内容不必重放。冲突跨刷新保留，等待用户处理。
          this.store({ ...entry, conflict, attempt: undefined });
          if (conflict) void this.refresh();
        } else this.notify();
      }
      throw error;
    }).finally(() => {
      if (this.writes.get(id) === write) this.writes.delete(id);
    });
    this.writes.set(id, write);
    return write;
  }

  private async drain(id: string, generation: number): Promise<Saved> {
    while (this.active && generation === this.generation) {
      const item = this.cache.get(id);
      if (!item || !hasRouteLeg(item.plan.controlPoints)) throw new Error("路线不可用");
      if (!item.dirty && item.remoteId) return { id: item.remoteId, version: item.version, content: snapshot(item) };
      const attempt = item.attempt ?? { key: crypto.randomUUID(), content: snapshot(item) };
      this.store({ ...item, attempt, dirty: true });
      const result = await this.api.save(item.remoteId ?? "", item.version, attempt.content, attempt.key);
      if (!this.active || generation !== this.generation) break;
      const latest = this.cache.get(id);
      if (!latest || latest.attempt?.key !== attempt.key) break;
      const dirty = !sameContent(attempt.content, snapshot(latest));
      this.issues.delete(id);
      this.noteRemote(result.id, result.version, attempt.content.name);
      this.store({ ...latest, remoteId: result.id, version: result.version, attempt: undefined, dirty });
      if (!dirty) return { id: result.id, version: result.version, content: attempt.content };
    }
    throw new Error("账号或路线已切换");
  }

  private noteRemote(id: string, version: number, name: string) {
    this.remote = new Map(this.remote).set(id, { id, version, name, updatedAt: new Date().toISOString() });
  }

  // 在账号空间编辑独立副本。原草稿仍可在退出登录后读取，后续账号编辑不写回游客目录。
  adopt(guest: RoutePlan, provider: WebMapProvider, includeReturn: boolean) {
    const existing = [...this.cache.values()].find(item =>
      item.source?.id === guest.id && item.source.updatedAt === guest.updatedAt);
    // 登录时目录请求可能尚未返回，同一份原稿应复用已缓存的账号版本。
    const { loading, listError } = this.state.getState();
    if (existing && sameContent(snapshot(existing), publicationContent(guest, provider, includeReturn))
      && (existing.dirty || !existing.remoteId || loading || listError || this.remote.get(existing.remoteId)?.version === existing.version)) {
      return existing;
    }
    const receipt = existing ? undefined : legacyReceipt(this.owner, guest.id);
    const plan = { ...guest, id: "plan-" + crypto.randomUUID() };
    const item: CachedRoute = {
      plan, provider, includeReturn, dirty: true, remoteId: receipt?.id, version: receipt?.version ?? 0,
      source: { id: guest.id, updatedAt: guest.updatedAt },
    };
    try {
      this.store(item);
    } catch (error) {
      // 暂存失败仍由游客草稿负责重试，不能留下另一个待上传副本。
      this.cache.delete(plan.id);
      this.issues.delete(plan.id);
      this.notify();
      throw error;
    }
    this.schedule(plan.id);
    return item;
  }

  async publish(plan: RoutePlan, provider: WebMapProvider, includeReturn: boolean, asCopy = false) {
    if (this.removing.has(plan.id) || !this.owns(plan.id)) throw new Error("当前路线暂时无法同步，请重试");
    if (asCopy) {
      this.issues.delete(plan.id);
      this.store({ plan, provider, includeReturn, version: 0, dirty: true, source: this.cache.get(plan.id)?.source });
    } else {
      this.stage(plan, provider, includeReturn);
    }
    return this.flush(plan.id);
  }

  accept(id: string, saved: Saved, updatedAt = new Date().toISOString()) {
    if (this.removed.has(saved.id)) throw new Error("路线已删除");
    const { provider, scope, ...fields } = saved.content;
    const plan = { ...createRoutePlan(id), ...fields, updatedAt, revision: saved.version };
    const item = { plan, provider, source: this.cache.get(id)?.source, includeReturn: scope === "round-trip", remoteId: saved.id, version: saved.version, dirty: false };
    this.issues.delete(id);
    this.remote = new Map(this.remote).set(saved.id, { id: saved.id, name: plan.name, version: saved.version, updatedAt });
    this.store(item);
    return item;
  }

  async open(id: string) {
    const cached = this.cache.get(id) ?? [...this.cache.values()].find(item => item.remoteId === id);
    if (cached?.dirty || (cached && !cached.remoteId)) return cached;
    const remoteId = cached?.remoteId ?? id;
    // 本机活动标识与云端主键分开，冲突另存后原路线仍能独立显示。
    const defaultId = "remote-" + remoteId;
    const localId = cached?.plan.id ?? (this.owns(defaultId) ? "plan-" + crypto.randomUUID() : defaultId);
    const row = this.remote.get(remoteId);
    if (cached && row?.version === cached.version) return cached;
    const generation = this.generation;
    const saved = await this.api.open(remoteId);
    if (!this.active || generation !== this.generation || this.removing.has(id)
      || this.removed.has(remoteId) || (row && !this.remote.has(remoteId))) throw new Error("路线已切换");
    const latest = [...this.cache.values()].find(item => item.remoteId === remoteId);
    if (latest && latest !== cached) return latest;
    if (this.cache.get(localId) !== cached) throw new Error("路线已切换");
    return this.accept(localId, saved, row?.updatedAt);
  }

  async remove(id: string) {
    if (this.removing.has(id)) throw new Error("正在删除");
    const generation = this.generation;
    this.removing.add(id);
    clearTimeout(this.timers.get(id));
    try {
      const initial = this.cache.get(id);
      if (initial?.attempt || this.writes.has(id)) await this.flush(id);
      const item = this.cache.get(id);
      const row = this.remote.get(item?.remoteId ?? id);
      const remoteId = item?.remoteId ?? row?.id;
      if (!this.active || generation !== this.generation) throw new Error("账号已切换");
      if (remoteId) {
        const version = item?.version ?? row!.version;
        try { await this.api.remove(remoteId, version); }
        catch (error) {
          if (!(error instanceof CloudRouteError) || error.status !== 404) {
            if (error instanceof CloudRouteError && error.status === 409) await this.refresh();
            throw error;
          }
        }
      }
      if (!this.active || generation !== this.generation) throw new Error("账号已切换");
      if (remoteId) {
        this.remote = new Map(this.remote);
        this.removed.add(remoteId);
        this.remote.delete(remoteId);
      }
      this.cache.delete(id);
      this.issues.delete(id);
      localStorage.removeItem(this.prefix + id);
      this.notify();
    } finally {
      this.removing.delete(id);
      if (this.cache.get(id)?.dirty && !this.issues.has(id)) this.schedule(id);
    }
  }
}
