import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";

export interface LocalIdentityKeys {
  hmac: string;
  encryption: string;
}

// 只在显式选择私有配置时读取。密钥仅传递给本机查询，不注入进程环境和子进程。
export async function localIdentityKeys(
  configured: boolean,
  read = () => readFile(new URL("../../backend/.env.local", import.meta.url), "utf8"),
): Promise<LocalIdentityKeys | undefined> {
  if (!configured) return;
  const { AUTH_HMAC_KEY: hmac, AUTH_ENCRYPTION_KEY: encryption } = parseEnv(await read());
  if (!hmac || !encryption || ![hmac, encryption].every(value => /^[a-f0-9]{64}$/i.test(value))) {
    throw new Error("本机身份密钥缺失或格式错误");
  }
  return { hmac, encryption };
}
