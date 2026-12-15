import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { AuthError } from "../domain/model";

// s1 固定成本，不能从数据库读取任意计算参数。单进程最多两个并行任务。
let active = 0;
async function derive(password: string, salt: Buffer) {
  if (active >= 2) throw new AuthError("rate-limited", 2);
  active++;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 },
        (error, key) => error ? reject(error) : resolve(key));
    });
  } finally { active--; }
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `s1:${salt.toString("base64url")}:${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, hash: string | null) {
  const match = /^s1:([A-Za-z0-9_-]{22}):([A-Za-z0-9_-]{43})$/.exec(hash ?? "");
  // 未注册、尚未设置密码、密码不匹配走相同的计算和对外响应。
  const key = await derive(password, match ? Buffer.from(match[1], "base64url") : randomBytes(16));
  return match !== null && timingSafeEqual(key, Buffer.from(match[2], "base64url"));
}
