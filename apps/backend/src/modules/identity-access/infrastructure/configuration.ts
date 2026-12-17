import { AuthError } from "../domain/model";

export function readIdentityConfiguration(env: Record<string, string | undefined> = process.env) {
  const required = (name: string) => {
    const value = env[name];
    if (!value) throw new AuthError("unavailable");
    return value;
  };
  if (env.AUTH_ENABLED !== "1") throw new AuthError("unavailable");
  const origin = new URL(required("AUTH_ORIGIN"));
  if (origin.origin !== env.AUTH_ORIGIN || (env.NODE_ENV === "production" && origin.protocol !== "https:") || !["http:", "https:"].includes(origin.protocol)) throw new AuthError("unavailable");
  const namespace = required("AUTH_NAMESPACE");
  if (!/^[a-z0-9-]{1,48}$/.test(namespace)) throw new AuthError("unavailable");
  const hmacKey = required("AUTH_HMAC_KEY");
  const encryptionKey = required("AUTH_ENCRYPTION_KEY");
  if (![hmacKey, encryptionKey].every(key => /^[a-f0-9]{64}$/i.test(key)) || hmacKey.toLowerCase() === encryptionKey.toLowerCase()) throw new AuthError("unavailable");
  const dailyEmailLimit = Number(env.AUTH_EMAIL_DAILY_LIMIT ?? "200");
  if (!Number.isSafeInteger(dailyEmailLimit) || dailyEmailLimit < 1 || dailyEmailLimit > 10000) throw new AuthError("unavailable");
  const mailEnabled = env.AUTH_EMAIL_ENABLED === "1";
  return {
    origin: origin.origin, secureCookies: origin.protocol === "https:", namespace, hmacKey, encryptionKey, dailyEmailLimit,
    databaseUrl: required("AUTH_DATABASE_URL"), redisUrl: required("AUTH_REDIS_URL"),
    googleClientId: env.GOOGLE_CLIENT_ID ?? "",
    googleCertificateVerifyKey: env.GOOGLE_CERTIFICATE_VERIFY_KEY,
    mail: {
      enabled: mailEnabled,
      accountName: mailEnabled ? required("ALIYUN_DM_ACCOUNT_NAME") : "",
      accessKeyId: mailEnabled ? required("ALIYUN_DM_ACCESS_KEY_ID") : "",
      accessKeySecret: mailEnabled ? required("ALIYUN_DM_ACCESS_KEY_SECRET") : "",
    },
  };
}
export type IdentityConfiguration = ReturnType<typeof readIdentityConfiguration>;
