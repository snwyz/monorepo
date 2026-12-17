import type { AuthenticationService, IdentityCryptography, LoginRateLimiter } from "../domain/ports";
import { createAuthenticationService } from "../application/authentication-service";
import { createIdentityCryptography } from "./cryptography";
import { readIdentityConfiguration, type IdentityConfiguration } from "./configuration";

export interface AuthenticationRuntime {
  service: AuthenticationService;
  limiter: LoginRateLimiter;
  crypto: IdentityCryptography;
  config: IdentityConfiguration;
  close(): Promise<void>;
  ready(): Promise<void>;
}
let runtime: Promise<AuthenticationRuntime> | undefined;
export async function getAuthenticationRuntime(): Promise<AuthenticationRuntime> {
  // 按需初始化，构建和匿名地图首屏不连接数据库或读取密钥文件。
  const config = readIdentityConfiguration();
  if (!runtime) runtime = createRuntime(config).catch(error => { runtime = undefined; throw error; });
  return runtime;
}
async function createRuntime(config: IdentityConfiguration): Promise<AuthenticationRuntime> {
  const [{ Pool }, { default: Redis }, { createPostgresIdentityRepository }, { createRedisLoginRateLimiter }, { createGoogleIdentityVerifier }, { createAliyunEmailGateway }] = await Promise.all([
    import("pg"), import("ioredis"), import("./postgres-identity-repository"), import("./redis-login-rate-limiter"), import("./google-identity-verifier"), import("./aliyun-email-gateway"),
  ]);
  const pool = new Pool({ connectionString: config.databaseUrl, max: 3, connectionTimeoutMillis: 3000, idleTimeoutMillis: 10000, statement_timeout: 5000, allowExitOnIdle: true });
  pool.on("error", () => { /* 不记录可能包含连接信息的供应商原始异常；请求层返回统一故障。 */ });
  const redis = new Redis(config.redisUrl, { connectTimeout: 3000, commandTimeout: 3000, maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: true, retryStrategy: times => Math.min(200 * times, 2000) });
  redis.on("error", () => { /* 限流失败由请求返回 503，不降级成本机计数。 */ });
  await redis.connect().catch(async error => { redis.disconnect(); await pool.end(); throw error; });
  const crypto = createIdentityCryptography(config.hmacKey, config.encryptionKey);
  const limiter = createRedisLoginRateLimiter(redis, config.namespace);
  return { config, crypto, limiter, ready: async () => { await Promise.all([pool.query("SELECT id FROM identity.identity_user LIMIT 0"), redis.ping()]); }, close: async () => { redis.disconnect(); await pool.end(); }, service: createAuthenticationService({ repository: createPostgresIdentityRepository(pool, crypto.readMaskedEmail), limiter, crypto, google: createGoogleIdentityVerifier(config.googleClientId, config.googleCertificateVerifyKey), mail: createAliyunEmailGateway(config.mail), dailyEmailLimit: config.dailyEmailLimit }) };
}

export async function closeAuthenticationRuntime(): Promise<void> {
  const active = runtime; runtime = undefined;
  if (active) await active.then(value => value.close()).catch(() => undefined);
}
