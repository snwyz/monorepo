import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { hash, parseRoute } from "../domain/route";
import { isRouteShareCode, routeShareCode } from "../domain/route-share-code";
import { routes, type Context } from "./routes";
import { matchLeg, sharedLegRequest } from "./shared-leg";
import { save } from "../infrastructure/route-repository";

const from = { id: "a", name: "成都", address: "", latitude: 30, longitude: 103 };
const to = { id: "b", name: "康定", address: "", latitude: 31, longitude: 104 };
const content = { name: "川西", strategy: "highway", provider: "tencent", controlPoints: [from, to],
  legTravelModes: { "a:b": "cycling" }, scope: "one-way" };
const actor = { id: randomUUID(), sessionHash: "s" };
const plan = randomUUID(), revision = randomUUID(), token = "aB_0-zXY1234567890cdeQ";
const request = (path: string, method = "GET") => new Request("https://example.org/api/" + path,
  { method, headers: { "x-route-share": token, "idempotency-key": randomUUID() } });
const tokenFor = (id: string) => routeShareCode(id, (purpose, value) => hash(purpose + ":" + value));
function harness() {
  const query = vi.fn(async (_sql: string, _args?: unknown[]) => ({ rows: [] as Record<string, unknown>[], rowCount: 0 }));
  const tx = { query, release: vi.fn() };
  const ctx: Context = { db: { query, connect: async () => tx } as unknown as Pool, actor, tokenFor };
  return { ctx, query, tx };
}
async function fixture(allow = true, revoked = false, firstMode = "cycling") {
  const h = harness();
  const row = { plan_id: plan, revision_id: revision, version: 3, allow_fork: allow, sharer_id: actor.id,
    snapshot: { name: content.name, strategy: content.strategy, provider: content.provider, scope: content.scope, ownerId: "secret" } };
  h.query.mockImplementation(async sql => {
    let rows: Record<string,unknown>[] = [];
    if (sql.includes("FROM planning.planning_route_share")) rows = revoked && sql.includes("FOR SHARE") ? [] : [row];
    if (sql.includes("FROM planning.planning_control_point")) rows = [{ ...from, mode: firstMode }, { ...to, mode: "driving" }];
    if (sql.includes("FROM identity.identity_user")) rows = [{ id: randomUUID() }];
    return { rows, rowCount: rows.length };
  });
  return h;
}
describe("私人路线版本与分享", () => {
  it("同一分享稳定生成 16 字节的无填充短码，保留大小写和 URL 安全字符", () => {
    const digest = vi.fn(() => "fbff".repeat(16));
    const code = routeShareCode(plan, digest);
    expect(digest).toHaveBeenCalledWith("route-share-v2", plan);
    expect(isRouteShareCode(code)).toBe(true);
    expect(Buffer.from(code, "base64url").toString("hex")).toBe("fbff".repeat(8));
    expect(routeShareCode(plan, digest)).toBe(code);
  });
  it("预览、保存与路段校验在查询前拒绝旧令牌和非规范短码", async () => {
    const { ctx, query } = harness();
    for (const value of ["a".repeat(64), token.slice(1), token + "=", token.slice(0, 21) + "B", "!" + token.slice(1)]) {
      for (const req of [request("shared-routes"), request("shared-routes/fork", "POST")]) {
        req.headers.set("x-route-share", value);
        await expect(routes(ctx, req, {})).rejects.toMatchObject({status:404});
      }
      await expect(sharedLegRequest(ctx.db,"test",{token:value})).rejects.toMatchObject({status:400});
    }
    expect(query).not.toHaveBeenCalled();
  });
  it("拒绝上传轨迹、非法范围、重复点和非法坐标，空草稿、单点与重合坐标", () => {
    for (const raw of [{route: { legs: [] }}, {scope:"other"}, {controlPoints:[from,from]},
      {controlPoints:[{ ...from,latitude:91 },to]}, {scope:"round-trip",controlPoints:[from]}]) {
      expect(() => parseRoute({ ...content, ...raw })).toThrow();
    }
    for (const controlPoints of [[], [from], [from, { ...from, id: "b", latitude: from.latitude + 1e-8 }]])
      expect(() => parseRoute({ ...content, controlPoints })).toThrow();
  });
  it("校验固定版本的有向路段、方式、供应商、策略和返程范围", () => {
    const parsed = parseRoute(content);
    const leg = {provider:"tencent",mode:"cycling",policy:null,from:"30,103",to:"31,104"};
    expect(matchLeg(parsed,leg)).toBe(0);
    for (const raw of [{provider:"amap"}, {mode:"driving"}, {policy:"13"}, {from:"30,105"}])
      expect(() => matchLeg(parsed,{ ...leg,...raw })).toThrow();
    const back = { ...leg, from:leg.to, to:leg.from, mode:"walking" };
    expect(() => matchLeg(parsed,back)).toThrow();
    expect(matchLeg(parseRoute({ ...content,scope:"round-trip",legTravelModes:{"b:a":"walking"} }),back)).toBe(1);
    expect(matchLeg(parseRoute({ ...content, strategy:"avoid-highway", legTravelModes:{} }),{ ...leg, mode:"driving", policy:"LEAST_TIME,AVOID_HIGHWAY" })).toBe(0);
    expect(() => matchLeg(parseRoute({ ...content, legTravelModes:{} }),{ ...leg, mode:"driving", policy:"LEAST_TIME,REAL_TRAFFIC" })).toThrow();
    const drive = parseRoute({ ...content,provider:"amap",legTravelModes:{} });
    expect(matchLeg(drive,{ ...leg,mode:"driving",policy:"19",provider:"amap" })).toBe(0);
    expect(() => matchLeg(drive,{ ...leg,mode:"driving",policy:"13",provider:"amap" })).toThrow();
  });
  it("腾讯高速优先只匹配固定版本的驾车段，混合方式返程独立校验", () => {
    const leg = { provider:"tencent", mode:"driving", policy:"LEAST_TIME,HIGHWAY_FIRST", from:"30,103", to:"31,104" };
    const drive = parseRoute({ ...content, legTravelModes:{} });
    expect(matchLeg(drive, leg)).toBe(0);
    const back = { ...leg, from:leg.to, to:leg.from };
    expect(() => matchLeg(drive, back)).toThrow();
    expect(() => matchLeg(parseRoute({ ...drive, strategy:"avoid-highway" }), leg)).toThrow();
    const mixed = parseRoute({ ...content, scope:"round-trip" });
    expect(matchLeg(mixed, back)).toBe(1);
    expect(() => matchLeg(mixed, leg)).toThrow();
    expect(() => matchLeg(mixed, { ...leg, mode:"cycling" })).toThrow();
  });
  it("腾讯高速优先分享复核成功，错误策略在缓存读取和回填前被拒绝", async () => {
    const { ctx } = await fixture(true, false, "driving");
    const leg = { token, provider:"tencent", mode:"driving", from:"30,103", to:"31,104" };
    await expect(sharedLegRequest(ctx.db, "test", {
      ...leg, policy:"LEAST_TIME,HIGHWAY_FIRST", verifyOnly:true,
    })).resolves.toEqual({status:"verified"});
    for (const policy of ["LEAST_TIME,REAL_TRAFFIC", "LEAST_TIME,AVOID_HIGHWAY", "19", null]) {
      for (const lease of [undefined, randomUUID()]) {
        await expect(sharedLegRequest(ctx.db, "test", { ...leg, policy, lease }))
          .rejects.toMatchObject({status:404});
      }
    }
  });
  it("分享已撤销时先拒绝读取与回填，禁止绕过权限命中缓存", async () => {
    const {ctx} = harness();
    await expect(sharedLegRequest(ctx.db,"test",{token})).rejects.toMatchObject({status:404});
    for (const lease of [undefined,randomUUID()])
      await expect(sharedLegRequest(ctx.db,"test",{token,lease})).rejects.toMatchObject({status:404});
  });
  it("游客凭有效链接只读固定版本，私人目录和保存仍须登录", async () => {
    const { ctx, query } = await fixture();
    await expect(routes({ ...ctx, actor: null }, request("route-plans"), {})).rejects.toMatchObject({ status:401 });
    await expect(routes({ ...ctx, actor: null }, new Request("https://example.org/api/shared-routes"), {})).rejects.toMatchObject({ status:404 });
    expect(query).not.toHaveBeenCalled();
    const result = await routes({ ...ctx, actor: null }, request("shared-routes"), {});
    expect(result).toEqual({ content: parseRoute(content), version: 3, allowFork: true,
      sharerAlias: expect.stringMatching(/^旅行者 [A-F0-9]{6}$/) });
    expect(JSON.stringify(result)).not.toContain(actor.id);
    expect(query.mock.calls[0][0]).toContain("s.owner_id AS sharer_id");
    expect(query.mock.calls[0][0]).not.toContain("display_name");
    expect(query.mock.calls[0][1]).toEqual([hash(token)]);
    expect(query.mock.calls[0][0]).toContain("s.revoked_at IS NULL");
    expect(query.mock.calls[0][0]).toContain("p.deleted_at IS NULL");
    await expect(routes({ ...ctx, actor: null }, request("shared-routes/fork","POST"), {})).rejects.toMatchObject({ status: 401 });
  });
  it("署名跟随分享者，不随链接、接收账号或版本变化", async () => {
    const { ctx, query } = await fixture();
    const read = query.getMockImplementation()!;
    let sharer = "11111111-1111-4111-8111-111111111111";
    let version = 1;
    query.mockImplementation(async (sql, args) => {
      const result = await read(sql, args);
      if (sql.includes("AS sharer_id")) Object.assign(result.rows[0], {sharer_id: sharer, version});
      return result;
    });
    const preview = async (key: string, viewer: Context["actor"]) => {
      const req = request("shared-routes");
      req.headers.set("x-route-share", key.repeat(21) + "A");
      return routes({ ...ctx, actor: viewer }, req, {});
    };
    const first = await preview("a", null);
    version++;
    const second = await preview("b", actor);
    sharer = "22222222-2222-4222-8222-222222222222";
    const third = await preview("c", actor);
    expect(first).toHaveProperty("sharerAlias");
    expect(second).toEqual({ ...first, version:2 });
    expect(third).not.toEqual(second);
  });
  it("仅查看链接不允许复制", async () => {
    const { ctx } = await fixture(false);
    await expect(routes(ctx,request("shared-routes/fork","POST"),{})).rejects.toMatchObject({ status: 403 });
  });
  it("复制独立控制点，创建目标首版且保留来源", async () => {
    const { ctx, query } = await fixture();
    const result = await routes(ctx, request("shared-routes/fork","POST"), { ownerId: "伪造" });
    expect(result).toMatchObject({ version: 1 });
    const args = query.mock.calls.find(([sql]) => sql.includes("INSERT INTO planning.planning_route_plan"))![1]!;
    expect(args.slice(1)).toEqual([actor.id,"川西","highway",plan,revision]);
    const points = query.mock.calls.find(([sql]) => sql.includes("INSERT INTO planning.planning_control_point"))![1]!;
    expect(points[0]).toBe(args[0]);
    expect(points[0]).not.toBe(plan);
    expect(JSON.parse(String(points[2]))[0].mode).toBe("cycling");
    expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
  });
  it("复制期间撤销分享会回滚，不写入新路线", async () => {
    const { ctx, query } = await fixture(true,true);
    await expect(routes(ctx, request("shared-routes/fork","POST"),{})).rejects.toMatchObject({status:404});
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
    expect(query.mock.calls.some(([sql]) => sql.startsWith("INSERT"))).toBe(false);
  });
  it("旧版本更新失败且不写入子记录", async () => {
    const { ctx, query } = harness();
    const tx = await ctx.db.connect();
    await expect(save(tx,actor.id,plan,2,parseRoute(content))).rejects.toMatchObject({status:409});
    expect(query).toHaveBeenCalledTimes(1);
  });
  it("相同操作复用回执，不同内容复用同一键被拒绝", async () => {
    const { ctx, query } = harness();
    const req = request("route-plans","POST");
    const receipt = { id: plan, version: 1 };
    query.mockResolvedValue({ rows: [{ valid: true, request_hash: hash(JSON.stringify(["/api/route-plans",token,{content}])), result_ref: receipt }], rowCount: 1 });
    expect(await routes(ctx, req, {content})).toEqual(receipt);
    await expect(routes(ctx,req, {})).rejects.toMatchObject({status:409});
    expect(query.mock.calls.some(([sql]) => sql.startsWith("INSERT"))).toBe(false);
  });
});

it("恢复历史创建新版本，删除同时关闭旧分享且不物理删除记录", async () => {
  const h = await fixture();
  const query = h.query.getMockImplementation()!;
  h.query.mockImplementation(async (sql, args) => {
    if (sql.includes("WHERE r.plan_id=$1 AND p.owner_id=$2")) {
      const original = await query("FROM planning.planning_route_share");
      original.rows[0].version = args?.[2] ?? 3;
      return original;
    }
    if (sql.startsWith("UPDATE planning.planning_route_plan")) return {rowCount:1,rows:[]};
    return query(sql,args);
  });
  expect(await routes(h.ctx, request("route-plans/" + plan + "/restore","POST"), {baseVersion:3, version:1}))
    .toEqual({id:plan, version:4});
  const insert = h.query.mock.calls.find(([sql]) => sql.startsWith("INSERT INTO planning.planning_route_revision"));
  expect(insert?.[1]?.[4]).toEqual({ name:content.name, strategy:content.strategy, provider:content.provider, scope:"one-way" });
  expect(insert?.[1]?.at(-1)).toBe("restore");
  expect(await routes(h.ctx,request("route-plans/" + plan, "DELETE"),{baseVersion:3})).toEqual({id:plan,version:4});
  expect(h.query.mock.calls.some(([sql]) => sql.startsWith("UPDATE planning.planning_route_share SET revoked_at"))).toBe(true);
  expect(h.query.mock.calls.some(([sql]) => sql.includes("DELETE FROM"))).toBe(false);
});

it("其他用户无权更新或创建分享", async () => {
  const { ctx } = harness();
  await expect(routes(ctx,request("route-plans/" + plan,"PUT"),{ baseVersion:1,content })).rejects.toMatchObject({ status:404 });
  await expect(routes({ ...ctx, actor:null },request("route-plans/" + plan + "/shares","POST"),{})).rejects.toMatchObject({status:401});
});

it("同一修订再次分享复用可保存的有效链接，撤销后生成新链接", async () => {
  const h = await fixture();
  const query = h.query.getMockImplementation()!;
  let activeId: string | undefined;
  h.query.mockImplementation(async (sql, args) => {
    if (sql.includes("FOR UPDATE OF p")) return query("FROM planning.planning_route_share");
    if (sql.startsWith("SELECT id,token_hash FROM planning.planning_route_share")) {
      expect(args).toEqual([plan, actor.id, revision]);
      expect(sql).toContain("AND allow_fork");
      expect(sql).toContain("revoked_at IS NULL");
      expect(sql).toContain("expires_at>clock_timestamp()");
      return { rows: activeId ? [{id:activeId,token_hash:hash(tokenFor(activeId))}] : [], rowCount: activeId ? 1 : 0 };
    }
    if (sql.startsWith("INSERT INTO planning.planning_route_share")) {
      activeId = String(args?.[0]);
      expect(args?.[4]).toBe(hash(tokenFor(activeId)));
      expect(args?.[5]).toBe(true);
    }
    return query(sql, args);
  });
  const share = () => routes(h.ctx, request("route-plans/" + plan + "/shares","POST"), {baseVersion:3});
  const first = await share();
  expect(first).toMatchObject({ shareId: activeId, token: tokenFor(activeId!) });
  expect(await share()).toEqual(first);
  activeId = undefined;
  expect(await share()).not.toEqual(first);
});
