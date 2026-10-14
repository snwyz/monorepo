import { isIP } from "node:net";
import { AuthError } from "../domain/model";
import { constantTimeEqual } from "../infrastructure/cryptography";

// 先认证网关再接受来源 IP；客户端自填的代理头均不被后端采信。
export function requireAuthGateway(request: Request, env: NodeJS.ProcessEnv = process.env): string {
  const key = env.AUTH_GATEWAY_KEY ?? "";
  if (!/^[a-f0-9]{64}$/i.test(key)) throw new AuthError("unavailable");
  if (!constantTimeEqual(request.headers.get("x-roadbook-gateway-key") ?? "", key)) throw new AuthError("forbidden");
  const ip = request.headers.get("x-roadbook-client-ip") ?? "";
  if (!isIP(ip)) throw new AuthError("forbidden");
  return ip;
}
