import { describe, expect, it, vi } from "vitest";
import { createIdentityCryptography } from "./cryptography";
import type { Pool } from "pg";
import { createPostgresIdentityRepository } from "./postgres-identity-repository";

const crypto = createIdentityCryptography("1".repeat(64), "2".repeat(64));
const email = "yang@example.com";
const credential = { email_ciphertext: crypto.encrypt(email), email_lookup_hmac: crypto.digest("email", email) };

function fixture(challenge: Record<string, unknown>, emailFields: Partial<typeof credential> = credential) {
  const statements: { sql: string; args?: unknown[] }[] = [];
  const query = vi.fn(async (sql: string, args?: unknown[]) => {
    statements.push({ sql, args });
    if (sql.includes("AS devices")) return { rows: [{ devices: true }], rowCount: 1 };
    if (sql.includes("SELECT email_lookup_hmac")) return { rows: [challenge], rowCount: 1 };
    if (sql.includes("SELECT user_id FROM identity.identity_email_credential")) return { rows: [{ user_id: "existing-user" }], rowCount: 1 };
    if (sql.includes("SELECT u.id, u.display_name")) return { rows: [{ id: "existing-user", display_name: "旅行者", status: "active", ...emailFields }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
  const connection = { query, release: vi.fn() };
  return { repository: createPostgresIdentityRepository({ connect: vi.fn().mockResolvedValue(connection), query } as unknown as Pool, crypto.readMaskedEmail), statements, query, connection };
}
const validChallenge = { email_lookup_hmac: "email", email_ciphertext: "encrypted", browser_hash: "browser", code_digest: "correct", status: "sent", attempt_count: 0, expired: false };
const proof = { tokenHash: "token-hash", proofHash: "proof", expiresAt: new Date(Date.now() + 100000) };
describe("PostgreSQL 事务边界", () => {
  it("错误次数必须提交，第五次锁定；返回错误不回滚计数", async () => {
    const f = fixture({ ...validChallenge, attempt_count: 4 });
    await expect(f.repository.consumeEmailChallenge("id", "browser", "wrong", proof)).rejects.toMatchObject({ code: "attempt-limit" });
    expect(f.statements.find(item => item.sql.includes("SET attempt_count"))?.args).toEqual(["id", 5, 5]);
    expect(f.statements.map(item => item.sql)).toContain("COMMIT");
    expect(f.statements.map(item => item.sql)).not.toContain("ROLLBACK");
    expect(f.statements.some(item => item.sql.includes("INSERT INTO identity.identity_auth_session"))).toBe(false);
  });
  it.each([{ status: "consumed" }, { status: "superseded" }, { expired: true }, { browser_hash: "another-browser" }])("已消费、旧码、过期或别的浏览器不能签发会话：%s", async update => {
    const f = fixture({ ...validChallenge, ...update });
    await expect(f.repository.consumeEmailChallenge("id", "browser", "correct", proof)).rejects.toThrow();
    expect(f.statements.some(item => item.sql.includes("INSERT INTO"))).toBe(false);
  });
  it.each([true, false])("设备字段启用=%s 时按库能力签发，旧库不引用新列", async enabled => {
    const f = fixture(validChallenge);
    const original = f.query.getMockImplementation()!;
    f.query.mockImplementation(async (sql, args) => sql.includes("AS devices")
      ? { rows: [{ devices: enabled }], rowCount: 1 } : original(sql, args));
    const device = { hashFor: (user: string) => "hash:" + user, label: "iPhone · Safari" };
    await f.repository.consumeEmailChallenge("id", "browser", "correct", { ...proof, device });
    const insert = f.statements.find(s => s.sql.includes("INSERT INTO identity.identity_auth_session"))!;
    expect(insert.sql.includes("device_hash")).toBe(enabled);
    expect(insert.args?.slice(5)).toEqual(enabled ? ["hash:existing-user", device.label] : []);
    await f.repository.findSession(proof.tokenHash);
    expect(f.statements.at(-1)?.sql.includes("last_seen_at")).toBe(enabled);
  });
  it("已有邮箱复用用户，创建会话与消费验证码在一次提交中", async () => {
    const f = fixture(validChallenge);
    const account = await f.repository.consumeEmailChallenge("id", "browser", "correct", proof);
    expect(account).toEqual({ id: "existing-user", displayName: "旅行者", maskedEmail: "ya•••@example.com" });
    const sql = f.statements.map(item => item.sql);
    expect(sql.filter(item => item === "COMMIT")).toHaveLength(1);
    expect(sql.some(item => item.includes("INSERT INTO identity.identity_user"))).toBe(false);
    expect(sql.some(item => item.includes("status = 'consumed'"))).toBe(true);
    expect(sql[sql.length - 1]).toBe("COMMIT");
    expect(await f.repository.findSession(proof.tokenHash)).toEqual(account);
  });
  it("会话落库失败必须回滚验证码消费和建号", async () => {
    const f = fixture(validChallenge);
    const original = f.query.getMockImplementation()!;
    f.query.mockImplementation(async (sql, args) => { if (sql.includes("INSERT INTO identity.identity_auth_session")) throw new Error("db unavailable"); return original(sql, args); });
    await expect(f.repository.consumeEmailChallenge("id", "browser", "correct", proof)).rejects.toThrow();
    expect(f.statements.map(item => item.sql)).toContain("ROLLBACK");
    expect(f.statements.map(item => item.sql)).not.toContain("COMMIT");
    expect(f.connection.release).toHaveBeenCalled();
  });
});

describe("账号邮箱投影", () => {
  it.each([["a", "•••"], ["ab", "a•••"], ["abc", "ab•••"], ["abc+tag", "ab•••"]])(
    "只展示安全长度的前缀 %s", (local, prefix) => {
      const value = local + "@example.com";
      expect(crypto.readMaskedEmail(crypto.encrypt(value), crypto.digest("email", value))).toBe(prefix + "@example.com");
    },
  );

  it("首次验证自动建号，新凭据与会话使用同一用户 ID", async () => {
    const f = fixture(validChallenge);
    const original = f.query.getMockImplementation()!;
    f.query.mockImplementation(async (sql, args) => {
      const result = await original(sql, args);
      if (sql.includes("SELECT user_id FROM identity.identity_email_credential")) return { rows: [], rowCount: 0 };
      if (sql.includes("SELECT u.id, u.display_name")) {
        return { rows: [{ id: String(args?.[0]), display_name: "旅行者", status: "active", ...credential }], rowCount: 1 };
      }
      return result;
    });
    const account = await f.repository.consumeEmailChallenge("id", "browser", "correct", proof);
    const inserted = (table: string) => f.statements.find(({ sql }) => sql.includes("INSERT INTO identity." + table))?.args;
    expect(account.maskedEmail).toBe("ya•••@example.com");
    expect(inserted("identity_user")?.[0]).toBe(account.id);
    expect(inserted("identity_email_credential")).toEqual([expect.any(String), account.id, "email", "encrypted"]);
    expect(inserted("identity_auth_session")?.[1]).toBe(account.id);
    expect(f.statements.at(-1)?.sql).toBe("COMMIT");
  });

  it("凭据缺失、认证标签损坏或摘要不符时只返回昵称与 ID", async () => {
    for (const fields of [
      {},
      { ...credential, email_ciphertext: credential.email_ciphertext.split(".").slice(0, 3).join(".") + ".invalid" },
      { ...credential, email_lookup_hmac: crypto.digest("email", "other@example.com") },
    ]) {
      const f = fixture(validChallenge, fields);
      expect(await f.repository.findSession(proof.tokenHash)).toEqual({ id: "existing-user", displayName: "旅行者" });
    }
  });
});

describe("Google 已验证邮箱补存", () => {
  const contact = { credentialHash: "email", gmail: true, lookup: "a".repeat(64), ciphertext: "v1.synthetic" };
  function googleFixture(existing: boolean, enabled: boolean, rejectProof = false) {
    const f = fixture(validChallenge, {});
    const original = f.query.getMockImplementation()!;
    f.query.mockImplementation(async (sql, args) => {
      const result = await original(sql, args);
      if (sql.includes("SELECT user_id FROM identity.identity_external_identity")) {
        return { rows: existing ? [{ user_id: "existing-user" }] : [], rowCount: Number(existing) };
      }
      if (sql.includes("SELECT 1 FROM identity.identity_external_identity")) return { rows: [], rowCount: 0 };
      if (sql.includes("pg_catalog.pg_attribute")) return { rows: [{ enabled }], rowCount: 1 };
      if (rejectProof && sql.includes("INSERT INTO identity.identity_auth_session")) return { rows: [], rowCount: 0 };
      return result;
    });
    return f;
  }
  it.each([true, false])("仅更新此 subject，兼容新老用户。已有身份 %s", async existing => {
    const f = googleFixture(existing, true);
    await f.repository.loginGoogle("sub", "用户", proof, contact);
    const insert = f.statements.find(({ sql }) => sql.includes("INSERT INTO identity.identity_external_identity"));
    expect(Boolean(insert)).toBe(!existing);
    const update = f.statements.find(({ sql }) => sql.includes("UPDATE identity.identity_external_identity"));
    expect(update?.args).toEqual(["sub", contact.lookup, contact.ciphertext, existing ? "existing-user" : insert?.args?.[1]]);
    expect(f.statements.some(({ sql }) => sql.includes("INSERT INTO identity.identity_email_credential"))).toBe(false);
    expect(f.statements.at(-1)?.sql).toBe("COMMIT");
  });
  it("无验证邮箱或旧库均可签发会话，不覆盖历史联系信息", async () => {
    for (const enabled of [true, false]) {
      const f = googleFixture(true, enabled);
      await f.repository.loginGoogle("sub", "用户", proof, enabled ? undefined : contact);
      expect(f.statements.some(({ sql }) => sql.includes("UPDATE identity.identity_external_identity"))).toBe(false);
      expect(f.statements.at(-1)?.sql).toBe("COMMIT");
    }
  });
  it("重复登录证明回滚邮箱更新", async () => {
    const f = googleFixture(true, true, true);
    await expect(f.repository.loginGoogle("sub", "用户", proof, contact)).rejects.toMatchObject({ code: "expired" });
    expect(f.statements.at(-1)?.sql).toBe("ROLLBACK");
  });
});
