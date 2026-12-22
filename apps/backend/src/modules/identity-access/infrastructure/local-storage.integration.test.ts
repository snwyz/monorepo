import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Client, type Pool } from "pg";
import Redis from "ioredis";
import type { EmailChallenge, SessionProof } from "../domain/ports";
import { createPostgresIdentityRepository } from "./postgres-identity-repository";
import { createRedisLoginRateLimiter } from "./redis-login-rate-limiter";

// 显式启用；目标固定为公开示例凭据的本机库，不能传入生产连接。
// 外层事务回滚所有写入；仓储内部事务映射到保存点，因此不代表跨连接提交/锁竞争验收。
describe.skipIf(process.env.ROADBOOK_LOCAL_STORAGE_TEST !== "1")("本机身份存储集成", () => {
  const client = new Client({ host: "127.0.0.1", port: 15432, database: "roadbook_dev", user: "roadbook_runtime", password: "rb_runtime_dev_only", connectionTimeoutMillis: 3000, statement_timeout: 5000 });
  const redisOptions = { host: "127.0.0.1", port: 16379, password: "rb_redis_dev_only", lazyConnect: true, enableOfflineQueue: false, connectTimeout: 3000, commandTimeout: 3000, retryStrategy: () => null };
  const redis = new Redis(redisOptions);
  const secondRedis = new Redis(redisOptions);
  const digest = () => randomBytes(32).toString("hex");
  const contact = () => ({ credentialHash: digest(), gmail: true, lookup: digest(), ciphertext: "v1.integration-only" });
  const proof = (): SessionProof => ({ tokenHash: digest(), proofHash: digest(), expiresAt: new Date(Date.now() + 60_000) });
  const challenge = (): EmailChallenge => ({ id: randomUUID(), emailHash: digest(), emailCiphertext: "v1.integration-only", browserHash: digest(), codeDigest: digest(), expiresAt: new Date(Date.now() + 60_000) });
  const query = (sql: string, args?: unknown[]) => client.query(sql, args);
  const connection = {
    query: (sql: string, args?: unknown[]) => query(({ BEGIN: "SAVEPOINT identity_probe", COMMIT: "RELEASE SAVEPOINT identity_probe", ROLLBACK: "ROLLBACK TO SAVEPOINT identity_probe" } as Record<string, string>)[sql] ?? sql, args),
    release: () => undefined,
  };
  const repository = createPostgresIdentityRepository({ connect: async () => connection, query } as unknown as Pool, () => undefined);
  let initialUsers: number;

  beforeAll(async () => {
    redis.on("error", () => undefined);
    secondRedis.on("error", () => undefined);
    await Promise.all([client.connect(), redis.connect(), secondRedis.connect()]);
    initialUsers = Number((await query("SELECT count(*) FROM identity.identity_user")).rows[0].count);
  });
  beforeEach(async () => { await query("BEGIN"); });
  afterEach(async () => { await query("ROLLBACK"); });
  afterAll(async () => {
    try {
      expect(Number((await query("SELECT count(*) FROM identity.identity_user")).rows[0].count)).toBe(initialUsers);
    } finally {
      await client.end();
      redis.disconnect();
      secondRedis.disconnect();
    }
  });

  async function insertChallenge(value: EmailChallenge) {
    await query("INSERT INTO identity.identity_email_challenge (id, email_lookup_hmac, email_ciphertext, browser_hash, code_digest, expires_at, status) VALUES ($1, $2, $3, $4, $5, $6, 'sent')", [value.id, value.emailHash, value.emailCiphertext, value.browserHash, value.codeDigest, value.expiresAt]);
  }

  it("首次邮箱验证建号；同一凭据复用账号；已消费验证码拒绝重放", async () => {
    const first = challenge();
    await insertChallenge(first);
    const session = proof();
    const account = await repository.consumeEmailChallenge(first.id, first.browserHash, first.codeDigest, session);
    expect(await repository.findSession(session.tokenHash)).toEqual(account);
    await expect(repository.consumeEmailChallenge(first.id, first.browserHash, first.codeDigest, proof())).rejects.toMatchObject({ code: "expired" });
    const next = { ...challenge(), emailHash: first.emailHash };
    await insertChallenge(next);
    expect(await repository.consumeEmailChallenge(next.id, next.browserHash, next.codeDigest, proof())).toEqual(account);
    expect(Number((await query("SELECT count(*) FROM identity.identity_email_credential WHERE email_lookup_hmac = $1", [first.emailHash])).rows[0].count)).toBe(1);
  });

  it("错误次数实际保存；第五次锁定后正确验证码也不能通过", async () => {
    const value = challenge();
    await insertChallenge(value);
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await expect(repository.consumeEmailChallenge(value.id, value.browserHash, digest(), proof())).rejects.toMatchObject({ code: attempt < 5 ? "invalid-code" : "attempt-limit" });
    }
    expect((await query("SELECT attempt_count, status FROM identity.identity_email_challenge WHERE id = $1", [value.id])).rows[0]).toEqual({ attempt_count: 5, status: "locked" });
    await expect(repository.consumeEmailChallenge(value.id, value.browserHash, value.codeDigest, proof())).rejects.toMatchObject({ code: "attempt-limit" });
  });

  it("浏览器绑定不符或过期时不建号、不签发会话", async () => {
    const value = challenge();
    await insertChallenge(value);
    await expect(repository.consumeEmailChallenge(value.id, digest(), value.codeDigest, proof())).rejects.toMatchObject({ code: "invalid-code" });
    await query("UPDATE identity.identity_email_challenge SET created_at = clock_timestamp() - interval '2 minutes', expires_at = clock_timestamp() - interval '1 minute' WHERE id = $1", [value.id]);
    await expect(repository.consumeEmailChallenge(value.id, value.browserHash, value.codeDigest, proof())).rejects.toMatchObject({ code: "expired" });
    expect(Number((await query("SELECT count(*) FROM identity.identity_user")).rows[0].count)).toBe(initialUsers);
  });

  it("Google 相同 subject 复用账号，重复证明被拒，退出仅撤销当前会话", async () => {
    const subject = `integration-${randomUUID()}`;
    const first = proof();
    const account = await repository.loginGoogle(subject, "本机合成身份", first, contact());
    const second = proof();
    expect(await repository.loginGoogle(subject, "本机合成身份", second)).toEqual(account);
    await expect(repository.loginGoogle(subject, "本机合成身份", { ...proof(), proofHash: first.proofHash })).rejects.toMatchObject({ code: "expired" });
    await repository.revokeSession(first.tokenHash);
    expect(await repository.findSession(first.tokenHash)).toBeNull();
    expect(await repository.findSession(second.tokenHash)).toEqual(account);
  });

  it("会话唯一约束失败时回滚新建账号、凭据和验证码消费", async () => {
    const reusedProof = proof();
    await repository.loginGoogle(`integration-${randomUUID()}`, "本机合成身份", reusedProof, contact());
    const value = challenge();
    await insertChallenge(value);
    const usersBefore = Number((await query("SELECT count(*) FROM identity.identity_user")).rows[0].count);
    await expect(repository.consumeEmailChallenge(value.id, value.browserHash, value.codeDigest, { ...proof(), tokenHash: reusedProof.tokenHash })).rejects.toMatchObject({ code: "23505" });
    expect(Number((await query("SELECT count(*) FROM identity.identity_user")).rows[0].count)).toBe(usersBefore);
    expect((await query("SELECT status FROM identity.identity_email_challenge WHERE id = $1", [value.id])).rows[0].status).toBe("sent");
    expect((await query("SELECT user_id FROM identity.identity_email_credential WHERE email_lookup_hmac = $1", [value.emailHash])).rowCount).toBe(0);
  });

  it("数据库发送冷却与当天预算独立拦截；拒绝时不新增挑战", async () => {
    const budget = Number((await query("SELECT reserved_count FROM identity.identity_email_budget WHERE budget_day = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date")).rows[0]?.reserved_count ?? 0);
    const value = challenge();
    await repository.reserveEmailChallenge(value, budget + 1);
    await expect(repository.reserveEmailChallenge({ ...challenge(), emailHash: value.emailHash }, budget + 1)).rejects.toMatchObject({ code: "rate-limited" });
    const overBudget = challenge();
    await expect(repository.reserveEmailChallenge(overBudget, budget + 1)).rejects.toMatchObject({ code: "rate-limited" });
    expect((await query("SELECT id FROM identity.identity_email_challenge WHERE id = $1", [overBudget.id])).rowCount).toBe(0);
  });

  it("两个 Redis 客户端并发不超额度；拒绝不消耗其他维度；断连失败关闭", async () => {
    const namespace = `integration-${randomUUID()}`;
    const limiters = [redis, secondRedis].map(connection => createRedisLoginRateLimiter(connection, namespace));
    const rules = [{ key: "tight", limit: 3, windowMs: 5000 }, { key: "wide", limit: 100, windowMs: 5000 }];
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, index) => limiters[index % 2].consume(rules)));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(3);
    expect(results.filter(result => result.status === "rejected").every(result => result.status === "rejected" && result.reason.code === "rate-limited")).toBe(true);
    expect(await redis.get(`identity:{${namespace}}:wide`)).toBe("3");
    expect(await redis.pttl(`identity:{${namespace}}:tight`)).toBeGreaterThan(0);
    secondRedis.disconnect();
    await expect(limiters[1].consume(rules)).rejects.toMatchObject({ code: "unavailable" });
  });
});
