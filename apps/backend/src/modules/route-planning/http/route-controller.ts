import { All, Controller, Req, Res, type OnApplicationShutdown } from "@nestjs/common";
import type { Request as Incoming, Response as Outgoing } from "express";
import { Pool } from "pg";
import { AuthError } from "../../identity-access/domain/model";
import { getAuthenticationRuntime } from "../../identity-access/infrastructure/create-authentication-runtime";
import { requireAuthGateway } from "../../identity-access/http/gateway-security";
import { readCookie, requireCsrf, requireSameOrigin } from "../../identity-access/http/http-security";
import { routes } from "../application/routes";
import { routeShareCode } from "../domain/route-share-code";
import { record, RouteError } from "../domain/route";
import { sharedLegRequest } from "../application/shared-leg";

async function readBody(req: Incoming) {
  if (!req.is("application/json")) throw new RouteError(400, "需要 JSON 正文");
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 4000000) throw new RouteError(413, "路线过大");
    chunks.push(chunk);
  }
  try { return record(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
  catch { throw new RouteError(400, "请求格式错误"); }
}

@Controller()
export class RouteController implements OnApplicationShutdown {
  private pool?: Pool;
  async onApplicationShutdown() { await this.pool?.end(); }

  @All(["route-plans","route-plans/:id","route-plans/:id/:action","route-shares/:id","shared-routes","shared-routes/fork","internal/route-leg-cache"])
  async handle(@Req() req: Incoming, @Res() res: Outgoing) {
    res.set({ Vary: "Cookie, X-Route-Share", "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) if (typeof value === "string") headers.set(key, value);
      const request = new Request("http://backend" + req.originalUrl, { method: req.method, headers });
      const ip = requireAuthGateway(request);
      const { config, crypto, service, limiter } = await getAuthenticationRuntime();
      // 仅受信 Web 地图代理可调用。浏览器同源转发白名单不暴露此路径。
      const internal = req.method === "POST" && new URL(request.url).pathname === "/api/internal/route-leg-cache";
      const group = internal ? "shared-legs" : "routes";
      await limiter.consume([{ key: group + ":ip:" + crypto.digest("rate-ip", ip), limit: internal ? 240 : 90, windowMs: 60000 },
        { key: group + ":global", limit: internal ? 4800 : 1800, windowMs: 60000 }]);
      const prefix = config.secureCookies ? "__Host-rb_" : "rb_";
      const write = !internal && req.method !== "GET";
      if (write) {
        requireSameOrigin(request, config.origin);
        requireCsrf(request, readCookie(request, prefix + "login"), crypto);
      }
      // 只读分享凭有效链接访问。网关、限流、固定修订和路段校验仍然生效。
      const preview = req.method === "GET" && new URL(request.url).pathname === "/api/shared-routes";
      let actor = null;
      if (!internal && !preview) {
        const token = readCookie(request, prefix + "session");
        const account = /^[a-zA-Z0-9_-]{43}$/.test(token) ? await service.getAccount(token) : null;
        if (!account) throw new RouteError(401, "请先登录");
        if ((write || headers.has("x-route-actor")) && headers.get("x-route-actor") !== account.id) throw new RouteError(403, "登录账号已变化，请重新打开");
        actor = { id: account.id, sessionHash: crypto.digest("session", token) };
      }
      if (!this.pool) {
        this.pool = new Pool({ connectionString: config.databaseUrl, max: 2, connectionTimeoutMillis: 3000, statement_timeout: 5000, idleTimeoutMillis: 10000 });
        this.pool.on("error", () => undefined);
      }
      if (internal) {
        res.json(await sharedLegRequest(this.pool, config.namespace, await readBody(req)));
        return;
      }
      const result = await routes({ db: this.pool, namespace: config.namespace, tokenFor: id => routeShareCode(id, crypto.digest),
        actor }, request, write ? await readBody(req) : {});
      res.json(result);
    } catch (e) {
      if (e instanceof RouteError) return res.status(e.status).json({ message: e.message });
      if (e instanceof AuthError && e.retryAfter > 0) res.set("Retry-After", String(e.retryAfter));
      if (e instanceof AuthError && e.code !== "unavailable") return res.status(e.code === "rate-limited" ? 429 : 403).json({ message: "请求受限，请稍后重试" });
      res.status(503).json({ message: "云端路线服务暂不可用，请稍后重试" });
    }
  }
}
