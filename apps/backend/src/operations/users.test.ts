import { describe, expect, it, vi } from "vitest";
import type { Client } from "pg";
import { createIdentityCryptography } from "../modules/identity-access/infrastructure/cryptography";
import { createDirectory } from "./user-directory";
import { parseQuery } from "./users";

const key = "1".repeat(64);
const encryption = "2".repeat(64);
const crypto = createIdentityCryptography(key, encryption);
const queryDirectory = createDirectory(key, encryption);
const id = "00000000-0000-4000-8000-000000000001";
const email = "test+ops@example.com";
function row(source = "email") {
  const lookup = crypto.digest(source === "email" ? "email" : "google-email", email);
  return { id, display_name: "旅行者", status: "active", sessions: "1",
    contacts: [{ source, ciphertext: crypto.encrypt(email), lookup, verified: "2026-12-20" }] };
}
function fixture(data: unknown[], enabled = true) {
  const query = vi.fn(async (sql: string, _args?: unknown[]) => {
    if (sql.includes("current_database")) return { rows: [{ name: "test" }] };
    if (sql.includes("pg_catalog.pg_attribute")) return { rows: [{ enabled }] };
    return { rows: data };
  });
  const db = { query } as unknown as Client;
  return { query, db };
}

describe("运维账号查询", () => {
  it("明文和邮箱输入仅限终端，拒绝参数携带邮箱、无效游标和缺失归属", () => {
    for (const args of [["list", "--reveal"], ["find"], ["find", email], ["list", "--after", "bad"], ["routes"], ["shares", id, "--reveal"]]) {
      expect(() => parseQuery(args, false)).toThrow();
    }
    expect(() => parseQuery(["find", email], true)).toThrow();
    expect(parseQuery(["user", id, "--reveal"], true)).toEqual({ action: "user", userId: id, reveal: true });
  });
  it("两种登录身份分别检索，同邮箱不合并，查询参数没有明文", async () => {
    const { query, db } = fixture([row(), { ...row("google"), id: "other" }]);
    const report = await queryDirectory(db, parseQuery(["find"], true), email.toUpperCase());
    expect(report.记录).toHaveLength(2);
    expect(JSON.stringify(report)).toContain("te•••@example.com");
    expect(JSON.stringify([report, query.mock.calls])).not.toContain(email);
    expect(query.mock.calls[0][0]).toContain("READ ONLY");
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
    expect(query.mock.calls.find(([sql]) => sql.includes("WITH selected"))?.[1])
      .toEqual([null, crypto.digest("email", email), crypto.digest("google-email", email)]);
    const full = await queryDirectory(db, parseQuery(["list", "--reveal"], true));
    expect(JSON.stringify(full).split(email)).toHaveLength(3);
  });
  it("校验失败不输出地址、密文或摘要", async () => {
    const user = row("google");
    user.contacts[0].lookup = crypto.digest("email", email);
    const report = JSON.stringify(await queryDirectory(fixture([user]).db, parseQuery(["list", "--reveal"], true)));
    expect(report).toContain("校验失败");
    for (const value of [email, user.contacts[0].lookup, user.contacts[0].ciphertext]) expect(report).not.toContain(value);
  });
  it("旧库精确查找不引用新增列，分页只展示 25 个用户", async () => {
    const { db, query } = fixture(Array.from({ length: 26 }, () => row()), false);
    const result = await queryDirectory(db, parseQuery(["find", "--after", id], true), email);
    expect(result.记录.length).toBe(25);
    expect(result.下一页起点).toBe(id);
    const sql = query.mock.calls.find(([statement]) => statement.includes("WITH selected"))!;
    expect(sql[0]).not.toContain("g.email_");
    expect(sql[1]).toEqual([id, crypto.digest("email", email)]);
  });
  it.each(["routes", "shares"])("限制归属且不读取分享令牌和位置 %s", async action => {
    const { db, query } = fixture([{ id, name: "山路" }]);
    const report = await queryDirectory(db, parseQuery([action, id], false));
    expect(report.记录[0]).toMatchObject({ 路线名称: "山路" });
    const [sql, args] = query.mock.calls.find(([statement]) => statement.includes("FROM planning."))!;
    expect(sql).toContain("owner_id = $1");
    expect(sql).not.toMatch(/token_hash|snapshot|latitude/);
    expect(args).toEqual([id, null]);
  });
});
