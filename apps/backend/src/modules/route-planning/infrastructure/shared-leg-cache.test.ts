import { expect, it, vi } from "vitest";
import { sharedLegCache, purgeSharedLegs } from "./shared-leg-cache";

it.each([["192", 192], ["32", 32], ["999", 64]] as const)("路段缓存按配置 %s 限制正文总字节", async (value, mib) => {
  vi.stubEnv("ROUTE_CACHE_MIB", value);
  try {
    vi.resetModules();
    const cache = await import("./shared-leg-cache");
    const run = vi.fn().mockResolvedValue(["miss"]);
    await cache.sharedLegCache("test", {planId:"a", revisionId:"b", provider:"amap", index:0},
      undefined, undefined, async () => ({eval:run}));
    expect(run.mock.calls[0].slice(-2)).toEqual([mib * 1024 * 1024, 1024]);
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});

it("路段按环境、修订和序号隔离，获取短锁后有界回填，再次访问命中", async () => {
  const run = vi.fn().mockResolvedValueOnce(["miss"]).mockResolvedValueOnce(1)
    .mockResolvedValueOnce(["hit",'{"distance":2}',45000]).mockResolvedValueOnce(["busy"])
    .mockResolvedValueOnce(["miss"]);
  const connect = async () => ({ eval: run });
  const scope = (revisionId: string) => ({ planId:"plan", revisionId, provider:"amap",index:0 });
  const lookup = (version: string) => sharedLegCache("preview",scope(version),undefined,undefined,connect);
  const first = await lookup("private-revision");
  if (first.status !== "miss") throw new Error("未获得回填许可");
  await sharedLegCache("preview",scope("private-revision"),first.lease,{distance:2},connect);
  const args = run.mock.calls[1];
  expect(args[0]).toContain("~= token");
  expect(args.slice(-5)).toEqual([first.lease,'{"distance":2}',1800000,67108864,1024]);
  expect(await lookup("private-revision")).toEqual({status:"hit",data:{distance:2},ttlMs:45000});
  expect(await lookup("other")).toEqual({status:"busy"});
  expect(run.mock.calls[0][9]).not.toContain("private-revision");
  expect(run.mock.calls[2][9]).not.toEqual(run.mock.calls[3][9]);
  expect((await lookup("private-revision")).status).toBe("miss");
  expect(run.mock.calls[0][0]).toContain("12000");
});
it("超大值只释放锁，缓存服务故障时可绕过", async () => {
  const run = vi.fn();
  const input={planId:"plan",revisionId:"rev",provider:"amap",index:1};
  await sharedLegCache("test",input,"locked","x".repeat(524288),async () => ({eval:run}));
  expect(run.mock.calls[0].slice(-4)[0]).toBe("");
  expect(await sharedLegCache("test",input,undefined,undefined,async () => { throw new Error(); })).toEqual({status:"bypass"});
});

it("撤销按版本清理，删路线按整条路线清理",async()=>{
  const run=vi.fn();
  const connect=async()=>({eval:run});
  await purgeSharedLegs("test","plan","rev",connect);
  await purgeSharedLegs("test","plan",undefined,connect);
  expect(run.mock.calls[0][8]).toBe("purge");
  expect(run.mock.calls[0][9].startsWith(run.mock.calls[1][9])).toBe(true);
  expect(run.mock.calls[0][9]).not.toBe(run.mock.calls[1][9]);
});
