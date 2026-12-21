import "reflect-metadata";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { Client, Pool } from "pg";
import { NestFactory } from "@nestjs/core";
import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDirectory } from "../../../operations/user-directory";
import { AppModule } from "../../../app.module";
import { createIdentityCryptography } from "./cryptography";
import { createPostgresIdentityRepository } from "./postgres-identity-repository";
import type { EmailChallenge, SessionProof } from "../domain/ports";

const sent = vi.hoisted(() => new Map<string, string>());
vi.mock("./aliyun-email-gateway", () => ({
  createAliyunEmailGateway: () => ({ sendCode: async (email: string, code: string) => { sent.set(email, code); return "sent"; } }),
}));

// 独立临时库，真实连接/提交/锁竞争；不写业务开发库，不调用外部发信服务。
describe.skipIf(process.env.ROADBOOK_LOCAL_STORAGE_TEST !== "1")("新基线跨连接与HTTP验收", () => {
  const database = `identity_probe_${randomUUID().replaceAll("-", "")}`;
  const admin = new Client({ host: "127.0.0.1", port: 15432, user: "roadbook_admin", password: "rb_admin_dev_only", database: "roadbook_dev", connectionTimeoutMillis: 3000 });
  const setup = new Client({ host: "127.0.0.1", port: 15432, user: "roadbook_admin", password: "rb_admin_dev_only", database, connectionTimeoutMillis: 3000 });
  const pool = new Pool({ host: "127.0.0.1", port: 15432, user: "roadbook_runtime", password: "rb_runtime_dev_only", database, max: 8, connectionTimeoutMillis: 3000 });
  const crypto = createIdentityCryptography("1".repeat(64), "2".repeat(64));
  const repository = createPostgresIdentityRepository(pool, crypto.readMaskedEmail);
  const digest = () => randomBytes(32).toString("hex");
  const proof = (): SessionProof => ({ tokenHash: digest(), proofHash: digest(), expiresAt: new Date(Date.now() + 60_000) });
  const challenge = (): EmailChallenge => ({ id: randomUUID(), emailHash: digest(), emailCiphertext: "v1.synthetic", browserHash: digest(), codeDigest: digest(), expiresAt: new Date(Date.now() + 60_000) });
  let app: INestApplication | undefined;
  let base: string;
  let created = false;
  const key = "3".repeat(64);

  beforeAll(async () => {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${database}" OWNER roadbook_owner`); created = true;
    await setup.connect();
    await setup.query("SET ROLE roadbook_owner");
    await setup.query(await readFile(resolve(__dirname, "../../../../../../packages/db/prisma/baseline.sql"), "utf8"));
    await setup.query("GRANT USAGE ON SCHEMA identity TO roadbook_runtime; GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA identity TO roadbook_runtime");
    for (const [name, value] of Object.entries({ NODE_ENV: "test", AUTH_ENABLED: "1", AUTH_EMAIL_ENABLED: "1", AUTH_ORIGIN: "http://localhost:3000", AUTH_NAMESPACE: `test-${randomUUID()}`, AUTH_GATEWAY_KEY: key, AUTH_HMAC_KEY: "1".repeat(64), AUTH_ENCRYPTION_KEY: "2".repeat(64), AUTH_DATABASE_URL: `postgresql://roadbook_runtime:rb_runtime_dev_only@127.0.0.1:15432/${database}`, AUTH_REDIS_URL: "redis://:rb_redis_dev_only@127.0.0.1:16379/0", GOOGLE_CLIENT_ID: "test-client", ALIYUN_DM_ACCOUNT_NAME: "test@example.com", ALIYUN_DM_ACCESS_KEY_ID: "test", ALIYUN_DM_ACCESS_KEY_SECRET: "test" })) vi.stubEnv(name, value);
    app = await NestFactory.create(AppModule, { bodyParser: false, logger: false });
    app.setGlobalPrefix("api");
    await app.listen(0, "127.0.0.1");
    base = await app.getUrl();
  });
  afterAll(async () => {
    await app?.close();
    await pool.end(); await setup.end();
    if (created) await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
    await admin.end(); vi.unstubAllEnvs();
  });
  async function insert(value: EmailChallenge) {
    await pool.query("INSERT INTO identity.identity_email_challenge (id,email_lookup_hmac,email_ciphertext,browser_hash,code_digest,expires_at,status) VALUES ($1,$2,$3,$4,$5,$6,'sent')", [value.id, value.emailHash, value.emailCiphertext, value.browserHash, value.codeDigest, value.expiresAt]);
  }

  it("空库只有六张身份表；重复初始化拒绝且既有数据不改变", async () => {
    expect((await setup.query("SELECT tablename FROM pg_tables WHERE schemaname='identity'")).rowCount).toBe(6);
    expect((await setup.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rowCount).toBe(0);
    await expect(setup.query(await readFile(resolve(__dirname, "../../../../../../packages/db/prisma/baseline.sql"), "utf8"))).rejects.toMatchObject({ code: "55000" });
    await setup.query("ROLLBACK");
    expect((await setup.query("SELECT tablename FROM pg_tables WHERE schemaname='identity'")).rowCount).toBe(6);
  });
  it("即使没有identity，包含旧public对象的库仍拒绝初始化", async () => {
    // 当前测试临时库尚无业务记录；故意模拟旧结构，拒绝后重建此测试夹具。
    await setup.query("DROP SCHEMA identity CASCADE; CREATE TABLE public.baseline_guard_probe (id integer)");
    const baseline = await readFile(resolve(__dirname, "../../../../../../packages/db/prisma/baseline.sql"), "utf8");
    await expect(setup.query(baseline)).rejects.toMatchObject({ code: "55000" });
    await setup.query("ROLLBACK");
    expect((await setup.query("SELECT tablename FROM pg_tables WHERE schemaname='identity'")).rowCount).toBe(0);
    await setup.query("DROP TABLE public.baseline_guard_probe");
    await setup.query(baseline);
    await setup.query("GRANT USAGE ON SCHEMA identity TO roadbook_runtime; GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA identity TO roadbook_runtime");
  });
  it("同验证码并发消费仅一次成功；不同挑战的同邮箱并发只建一个账号", async () => {
    const value = challenge(); await insert(value);
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => repository.consumeEmailChallenge(value.id, value.browserHash, value.codeDigest, proof())));
    expect(results.filter(value => value.status === "fulfilled")).toHaveLength(1);
    const emailHash = digest();
    const pair = [challenge(), challenge()].map(value => ({ ...value, emailHash }));
    await Promise.all(pair.map(insert));
    const accounts = await Promise.all(pair.map(value => repository.consumeEmailChallenge(value.id, value.browserHash, value.codeDigest, proof())));
    expect(accounts[0].id).toBe(accounts[1].id);
    expect((await pool.query("SELECT id FROM identity.identity_email_credential WHERE email_lookup_hmac=$1", [emailHash])).rowCount).toBe(1);
  });
  it("并发猜码次数锁在五次；之后正确验证码也失败", async () => {
    const value = challenge(); await insert(value);
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => repository.consumeEmailChallenge(value.id, value.browserHash, digest(), proof())));
    expect(results.every(value => value.status === "rejected")).toBe(true);
    expect((await pool.query("SELECT attempt_count,status FROM identity.identity_email_challenge WHERE id=$1", [value.id])).rows[0]).toEqual({ attempt_count: 5, status: "locked" });
    await expect(repository.consumeEmailChallenge(value.id, value.browserHash, value.codeDigest, proof())).rejects.toMatchObject({ code: "attempt-limit" });
  });
  it("存量 Google 身份补存、重复证明回滚、按邮箱查询均不创建邮箱登录凭据", async () => {
    const subject = randomUUID();
    const email = "google-contact@example.com";
    const contact = (value: string) => ({ lookup: crypto.digest("google-email", value), ciphertext: crypto.encrypt(value) });
    const account = await repository.loginGoogle(subject, "合成身份", proof());
    const second = proof();
    await repository.loginGoogle(subject, "合成身份", second, contact(email));
    await expect(repository.loginGoogle(subject, "合成身份", second, contact("other@example.com"))).rejects.toMatchObject({ code: "expired" });
    const directory = createDirectory("1".repeat(64), "2".repeat(64));
    const result = await directory(setup, { action: "find", reveal: false }, email);
    expect(result.记录.map(user => user.id)).toEqual([account.id]);
    expect(JSON.stringify(result)).toContain("go•••@example.com");
    expect((await setup.query("SELECT 1 FROM identity.identity_email_credential WHERE user_id = $1", [account.id])).rowCount).toBe(0);
  });
  it("Google subject并发唯一，重复证明只签发一次", async () => {
    const subject = randomUUID(); const shared = proof();
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => repository.loginGoogle(subject, "合成身份", { ...proof(), proofHash: shared.proofHash })));
    expect(results.filter(value => value.status === "fulfilled")).toHaveLength(1);
    expect((await pool.query("SELECT id FROM identity.identity_external_identity WHERE subject=$1", [subject])).rowCount).toBe(1);
  });
  it("日发信预算在不同连接竞争下不超限，失败请求不留下挑战", async () => {
    const values = Array.from({ length: 8 }, challenge);
    const results = await Promise.allSettled(values.map(value => repository.reserveEmailChallenge(value, 3)));
    expect(results.filter(value => value.status === "fulfilled")).toHaveLength(3);
    expect(Number((await pool.query("SELECT reserved_count FROM identity.identity_email_budget")).rows[0].reserved_count)).toBe(3);
  });
  it("真实Nest HTTP完成邮箱登录、查询与撤销，旧接口404、伪造网关403", async () => {
    expect((await fetch(`${base}/api/v1/auth/wx-login`, { method: "POST" })).status).toBe(404);
    expect((await fetch(`${base}/api/auth/context`, { headers: { "x-roadbook-client-ip": "1.2.3.4" } })).status).toBe(403);
    const gateway = { "x-roadbook-gateway-key": key, "x-roadbook-client-ip": "127.0.0.1" };
    const contextResponse = await fetch(`${base}/api/auth/context`, { headers: gateway });
    expect(contextResponse.status).toBe(200);
    const context = await contextResponse.json() as { csrf: string };
    const browserCookie = contextResponse.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    const headers = { ...gateway, origin: "http://localhost:3000", "content-type": "application/json", cookie: browserCookie, "x-auth-csrf": context.csrf };
    const post = (path: string, body: unknown, overrides = {}) => fetch(`${base}/api/auth/${path}`, { method: "POST", headers: { ...headers, ...overrides }, body: JSON.stringify(body) });
    expect((await post("email/code", { email: "flow@example.com" }, { "x-auth-csrf": "wrong" })).status).toBe(400);
    const issued = await post("email/code", { email: "flow@example.com" });
    expect(issued.status).toBe(200);
    const challenge = await issued.json() as { challengeId: string };
    const verified = await post("email/verify", { challengeId: challenge.challengeId, code: sent.get("flow@example.com") });
    expect(verified.status).toBe(200);
    const result = await verified.json() as { account: { id: string } };
    expect(Object.keys(result)).toEqual(["account"]);
    expect(result.account).toMatchObject({ maskedEmail: "fl•••@example.com" });
    const sessionCookie = verified.headers.getSetCookie().find(value => value.startsWith("rb_session="))!;
    expect(sessionCookie).toContain("HttpOnly");
    const cookie = `${browserCookie}; ${sessionCookie.split(";")[0]}`;
    const session = await fetch(`${base}/api/auth/session`, { headers: { ...gateway, cookie } });
    expect(await session.json()).toEqual(result);
    expect((await post("logout", {}, { cookie })).status).toBe(200);
    const ended = await fetch(`${base}/api/auth/session`, { headers: { ...gateway, cookie } });
    expect(await ended.json()).toEqual({ account: null });
  });
  it("密码注册要求专用挑战，重置许可只能消费一次并撤销存量会话", async () => {
    const gateway = { "x-roadbook-gateway-key": key, "x-roadbook-client-ip": "127.0.0.1" };
    const context = await fetch(`${base}/api/auth/context`, { headers: gateway });
    const { csrf } = await context.json() as { csrf: string };
    const cookie = context.headers.getSetCookie()[0].split(";")[0];
    const post = (path: string, body: unknown) => fetch(`${base}/api/auth/${path}`, {
      method: "POST", headers: { ...gateway, origin: "http://localhost:3000", cookie, "content-type": "application/json", "x-auth-csrf": csrf },
      body: JSON.stringify(body),
    });
    const email = "register@example.com";
    const password = "test-password-0123";
    const issued = await post("email/code", { email, purpose: "register" });
    const { challengeId } = await issued.json() as { challengeId: string };
    const code = sent.get(email);
    expect((await post("email/verify", { challengeId, code })).status).toBe(400);
    expect((await post("password/register", { challengeId, code, password, confirmation: "mismatch" })).status).toBe(400);
    const registered = await post("password/register", { challengeId, code, password, confirmation: password });
    expect(registered.status).toBe(200);
    expect((await post("password/login", { email, password: "wrong" })).status).toBe(400);
    const login = await post("password/login", { email, password });
    expect(login.status).toBe(200);
    expect(await login.json()).toEqual(await registered.json());

    // 独立的验证码用户，模拟已有无密码凭据，不绕过发信冷却。
    const resetEmail = "reset@example.com";
    const value = { ...challenge(), emailHash: crypto.digest("email", resetEmail), emailCiphertext: crypto.encrypt(resetEmail) };
    await insert(value);
    const prior = proof();
    const owner = await repository.consumeEmailChallenge(value.id, value.browserHash, value.codeDigest, prior);
    await setup.query("UPDATE identity.identity_email_challenge SET created_at = now() - interval '2 minutes' WHERE id = $1", [value.id]);
    const start = await post("email/code", { email: resetEmail, purpose: "reset" });
    const data = await start.json() as { challengeId: string };
    const verification = { challengeId: data.challengeId, code: sent.get(resetEmail) };
    expect((await post("email/verify", verification)).status).toBe(400);
    const authorized = await post("password/verify-reset", verification);
    expect(authorized.status).toBe(200);
    expect(authorized.headers.getSetCookie()).toHaveLength(0);
    expect((await post("password/verify-reset", verification)).status).toBe(400);
    const { ticket } = await authorized.json() as { ticket: string };
    const reset = { challengeId: data.challengeId, ticket, password, confirmation: password };
    const responses = await Promise.all([post("password/reset", reset), post("password/reset", reset)]);
    expect(responses.map(response => response.status).sort()).toEqual([200, 400]);
    expect(await repository.findSession(prior.tokenHash)).toBeNull();
    expect(await (await post("password/login", { email: resetEmail, password })).json()).toEqual({ account: owner });
  });
});
