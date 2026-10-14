// 仅验证专用本机开发服务；数据库写入全部回滚，Redis 探针自动过期。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import Redis from "ioredis";

const runtimePassword = process.env.LOCAL_POSTGRES_RUNTIME_PASSWORD;
const redisPassword = process.env.LOCAL_REDIS_PASSWORD;
assert(runtimePassword && redisPassword, "请通过 control.sh check 加载本地示例配置");
const client = new pg.Client({ host: "127.0.0.1", port: 15432, database: "roadbook_dev", user: "roadbook_runtime", password: runtimePassword, connectionTimeoutMillis: 3000, statement_timeout: 5000 });
const redis = new Redis({ host: "127.0.0.1", port: 16379, password: redisPassword, lazyConnect: true, enableOfflineQueue: false, connectTimeout: 3000, commandTimeout: 3000, retryStrategy: () => null });
redis.on("error", () => { /* 不输出供应商原始连接异常。 */ });

async function expectDenied(sql) {
  await client.query("SAVEPOINT permission_probe");
  let denied = false;
  try { await client.query(sql); }
  catch (error) { if (error.code === "42501") denied = true; else throw error; }
  finally { await client.query("ROLLBACK TO SAVEPOINT permission_probe"); }
  assert(denied, "运行账号获得了不应有的权限");
}

try {
  await client.connect();
  assert.equal((await client.query("SELECT current_user AS role, current_database() AS database")).rows[0].role, "roadbook_runtime");
  await client.query("BEGIN");
  try {
    const id = randomUUID();
    await client.query("INSERT INTO identity.identity_user (id, display_name) VALUES ($1, $2)", [id, "本机权限验证"]);
    await client.query("UPDATE identity.identity_user SET display_name = $2 WHERE id = $1", [id, "本机权限验证已更新"]);
    assert.equal((await client.query("SELECT display_name FROM identity.identity_user WHERE id = $1", [id])).rows[0].display_name, "本机权限验证已更新");
    await expectDenied("CREATE TABLE identity.permission_probe (id integer)");
    await expectDenied('CREATE SCHEMA permission_probe');
    assert.equal(Number((await client.query("SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")).rows[0].count), 0);
    await expectDenied("DELETE FROM identity.identity_user WHERE false");
  } finally { await client.query("ROLLBACK"); }
  console.log("PostgreSQL：运行账号 TCP 认证、读写通过；建表、建schema和删除均拒绝；无旧表或迁移表；探针事务已回滚。");

  await redis.connect();
  assert.equal(await redis.ping(), "PONG");
  const probeKey = `identity:{roadbook-local}:infrastructure-probe:${randomUUID()}`;
  const result = await redis.eval("local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('PEXPIRE', KEYS[1], 10000) end; return n", 1, probeKey);
  assert.equal(result, 1);
  const ttl = await redis.pttl(probeKey);
  assert(ttl > 0 && ttl <= 10000, "Redis 探针必须设置有效期");
  console.log("Redis：密码认证、PING、Lua 原子计数与 TTL 通过；随机探针在 10 秒内自动过期。");
} catch (error) {
  console.error(`本机基础设施验证失败（${error.code ?? error.name ?? "未知错误"}），请检查目标容器和权限。`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
  redis.disconnect();
}
