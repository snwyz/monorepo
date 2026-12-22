import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { Command, Edit, Environment, Point } from "../src/contracts";
import { localIdentityKeys } from "../server/local-identity-keys";
import { directory } from "../server/directory";
import { createIdentityCryptography } from "../server/backend";
import { adminServer } from "../server/http";
import { content, editRecord } from "../server/edit";
import { worker } from "../server/transport";
import { execFileSync } from "node:child_process";

const actor = randomUUID(),
  id = randomUUID();
const user: Edit = { entity: "user", id: actor, stamp: "1", values: { name: "新昵称", status: "suspended" } };
const points: Point[] = [
  { id: "a", name: "甲", address: "", latitude: 31, longitude: 120, mode: "cycling" },
  { id: "b", name: "乙", address: "", latitude: 32, longitude: 121, mode: "driving" },
];
const snapshot = { name: "旧路线", strategy: "highway", scope: "one-way", provider: "amap" };
const edit: Edit = {
  entity: "plan",
  id,
  stamp: "1",
  values: { name: "新路线", strategy: "avoid-highway", points },
};
function fixture(editable = true) {
  const query = vi.fn(async (sql: string, _args?: unknown[]) => {
    let rows: unknown[] = [];
    if (sql.includes("FROM identity.identity_user"))
      rows = [{ name: "原昵称", status: "active", stamp: "1" }];
    if (sql.includes("SELECT owner_id,version")) rows = [{ owner_id: actor, stamp: "1" }];
    if (sql.includes("FROM planning.planning_route_revision")) rows = [{ snapshot, version: 1, plan_id: id }];
    if (sql.includes("FROM planning.planning_control_point")) rows = points;
    if (sql.includes("has_column_privilege"))
      rows = [{ stamp: "1", owner_id: actor, allow_fork: true, expires_at: null, editable }];
    return { rows, rowCount: 1 };
  });
  return { query, db: { query } as unknown as PoolClient };
}

describe("管理端写入边界", () => {
  it("预览只查询，停用同时撤销会话并写入操作标识", async () => {
    const { db, query } = fixture();
    await editRecord(db, user, randomUUID(), false);
    expect(query.mock.calls.every(([sql]) => sql.startsWith("SELECT"))).toBe(true);
    await editRecord(db, user, randomUUID(), true);
    const statements = query.mock.calls.map(([s]) => s).join(" ");
    expect(statements).toContain("UPDATE identity.identity_auth_session");
    expect(statements).toContain("INSERT INTO platform.platform_idempotency_record");
    expect(statements).not.toContain("新昵称");
  });
  it.each([edit, user, { entity: "share", id, values: { copy: false, expires: null } }] as Edit[])(
    "旧版本拒绝覆盖 $entity",
    async (item) => {
      const { db, query } = fixture();
      await expect(editRecord(db, { ...item, stamp: "9" }, randomUUID(), true)).rejects.toMatchObject({
        status: 409,
      });
      expect(query.mock.calls.some(([sql]) => /^(UPDATE|INSERT)/.test(sql))).toBe(false);
    },
  );
  it("控制点顺序、路段方式、版本和修订一起保存", async () => {
    const { db, query } = fixture();
    await editRecord(db, edit, randomUUID(), true);
    const calls = query.mock.calls;
    expect(calls.find(([sql]) => sql.includes("UPDATE planning.planning_route_plan"))?.[1]).toEqual([
      id,
      actor,
      "新路线",
      "avoid-highway",
      1,
    ]);
    expect(
      calls.find(([sql]) => sql.includes("INSERT INTO planning.planning_route_revision"))?.[1]?.[3],
    ).toBe(2);
    const args = calls.find(([sql]) => sql.includes("INSERT INTO planning.planning_control_point"))![1]!;
    expect(JSON.parse(String(args[2]))[0]).toMatchObject({ position: 0, id: "a", mode: "cycling" });
  });
  it("拒绝单点、重复坐标、越界坐标、无效交通方式和重复标识", () => {
    for (const list of [
      [points[0]],
      ...[{ latitude: 31, longitude: 120 }, { latitude: -100 }, { mode: "bus" }, { id: "a" }].map(
        (change) => [points[0], { ...points[1], ...change }],
      ),
    ]) {
      expect(() => content(snapshot, { ...edit.values, points: list })).toThrow();
    }
  });
  it("分享列权限不足时阻止写入，已授权时限制更新字段", async () => {
    const share: Edit = { entity: "share", id, stamp: "1", values: { copy: false, expires: null } };
    await expect(editRecord(fixture(false).db, share, randomUUID(), true)).rejects.toMatchObject({
      status: 403,
    });
    const { db, query } = fixture();
    await editRecord(db, share, randomUUID(), true);
    expect(
      query.mock.calls.find(([sql]) => sql.startsWith("UPDATE planning.planning_route_share"))?.[1],
    ).toEqual([id, false, null, true]);
  });
  it("生产执行程序可在无连接配置的隔离进程启动并安全拒绝", async () => {
    const js = await worker();
    const response = execFileSync(process.execPath, ["-e", js], {
      input: '{"action":"overview"}',
      env: {},
      encoding: "utf8",
    });
    expect(JSON.parse(response)).toMatchObject({ status: 400 });
  });
});

const closing: Array<() => void> = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});
async function setup() {
  const run = vi.fn(async (_env: Environment, _cmd: Command) => ({ changes: [] }));
  const { server } = adminServer(new Map(), run);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  const base = "http://127.0.0.1:" + address.port;
  const pageId = randomUUID();
  async function send(data: object, origin = base) {
    const response = await fetch(base + "/api", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ pageId, environment: "local", epoch: 0, ...data }),
    });
    const result = (await response.json()) as { ticket?: string };
    return { ...result, status: response.status };
  }
  return { run, send };
}
describe("本机管理入口", () => {
  it("同源直接访问，拒绝跨来源和旧登录接口", async () => {
    const { send, run } = await setup();
    expect((await send({ action: "overview" }, "https://example.invalid")).status).toBe(403);
    expect((await send({ action: "login" })).status).toBe(400);
    expect((await send({ action: "overview" })).status).toBe(200);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("新页面默认访问本地库，不能挪用另一页的生产确认单", async () => {
    const { send } = await setup();
    await send({ action: "switch", target: "production" });
    const prod = { environment: "production", epoch: 1 };
    const { ticket } = await send({ ...prod, action: "preview", edit });
    const pageId = randomUUID();
    expect((await send({ action: "overview", pageId })).status).toBe(200);
    expect((await send({ ...prod, action: "overview", pageId })).status).toBe(409);
    await send({ action: "switch", target: "production", pageId });
    expect((await send({ ...prod, action: "commit", pageId, ticket, confirmation: "确认生产" })).status).toBe(
      400,
    );
  });
  it("切换环境清除待保存内容，生产确认绑定预览内容且仅能使用一次", async () => {
    const { send, run } = await setup();
    const local = await send({ action: "preview", edit });
    await send({ action: "switch", target: "production" });
    const prod = { environment: "production", epoch: 1 };
    expect((await send({ action: "overview" })).status).toBe(409);
    expect(
      (await send({ ...prod, action: "commit", ticket: local.ticket, confirmation: "确认生产" })).status,
    ).toBe(400);
    const { ticket } = await send({ ...prod, action: "preview", edit });
    const commit = { ...prod, action: "commit", ticket, edit: user };
    expect((await send(commit)).status).toBe(400);
    expect((await send({ ...commit, confirmation: "确认生产" })).status).toBe(200);
    expect((await send({ ...commit, confirmation: "确认生产" })).status).toBe(400);
    expect(run).toHaveBeenLastCalledWith("production", expect.objectContaining({ action: "commit", edit }));
    expect(run.mock.calls.filter(([, c]) => c.action === "commit")).toHaveLength(1);
  });
});

describe("管理端邮箱展示", () => {
  it.each(["users", "user"] as const)("查询 %s 直接返回经校验的完整地址，隐藏密文和摘要", async action => {
    const hmac = "a".repeat(64), key = "b".repeat(64);
    const crypto = createIdentityCryptography(hmac, key);
    const address = "traveler@example.invalid";
    const ciphertext = crypto.encrypt(address);
    const contacts = [
      { source: "email", ciphertext, lookup: crypto.digest("email", address) },
      { source: "google", ciphertext, lookup: crypto.digest("google-email", address) },
      { source: "email", ciphertext, lookup: "a".repeat(64) },
      { source: "google", ciphertext: null, lookup: null },
    ];
    const db = { query: vi.fn().mockResolvedValueOnce({ rows: [{ enabled: true }] })
      .mockResolvedValueOnce({ rows: [{ devices: true }] })
      .mockResolvedValueOnce({ rows: [{ total: 1 }] })
      .mockResolvedValueOnce({ rows: [{ name: "旅行者", contacts }] }) } as unknown as PoolClient;
    const result = await directory(db, { action, id: action === "user" ? id : undefined }, 0, hmac, key);
    const user = result && "rows" in result ? result.rows[0] : result;
    expect(user?.contacts.map(c => c.address)).toEqual([address, address, "邮箱校验失败", "未保存邮箱"]);
    expect(JSON.stringify(result)).not.toContain(ciphertext);
    expect(JSON.stringify(result)).not.toContain(contacts[0].lookup);
  });
});

describe("本机后台身份配置", () => {
  it("普通启动不读取私有文件", async () => {
    const read = vi.fn();
    expect(await localIdentityKeys(false, read)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });
  it("显式配置只提取两把密钥，缺失时不退回开发默认值", async () => {
    const hmac = "a".repeat(64), encryption = "b".repeat(64);
    const source = ["AUTH_DATABASE_URL=unused", "AUTH_HMAC_KEY=" + hmac, "AUTH_ENCRYPTION_KEY=" + encryption];
    expect(await localIdentityKeys(true, async () => source.join("\n"))).toEqual({ hmac, encryption });
    await expect(localIdentityKeys(true, async () => source[1])).rejects.toThrow("密钥");
  });
});
