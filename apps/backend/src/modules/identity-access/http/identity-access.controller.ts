import { All, Controller, Req, Res } from "@nestjs/common";
import type { Request as ExpressRequest, Response as ExpressResponse } from "express";
import { Readable } from "node:stream";
import { createAuthHttpHandler } from "./auth-http-handler";
import { getAuthenticationRuntime } from "../infrastructure/create-authentication-runtime";

@Controller("auth")
export class IdentityAccessController {
  private readonly handle = createAuthHttpHandler(getAuthenticationRuntime);

  @All(["context", "session", "email/code", "email/verify", "password/login", "password/register", "password/verify-reset", "password/reset", "google", "logout"])
  async authenticate(@Req() incoming: ExpressRequest, @Res() outgoing: ExpressResponse) {
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    // 不启用全局 JSON parser；原始流由认证边界执行真实字节上限检查。
    const init: RequestInit & { duplex?: "half" } = { method: incoming.method, headers };
    if (!["GET", "HEAD"].includes(incoming.method)) {
      init.body = Readable.toWeb(incoming) as ReadableStream<Uint8Array>;
      init.duplex = "half";
    }
    const request = new Request(`http://backend${incoming.originalUrl}`, init);
    const action = new URL(request.url).pathname.slice("/api/auth/".length);
    const response = await this.handle(request, action);
    for (const [name, value] of response.headers) {
      if (name !== "set-cookie") outgoing.setHeader(name, value);
    }
    const cookies = response.headers.getSetCookie();
    if (cookies.length) outgoing.setHeader("Set-Cookie", cookies);
    outgoing.status(response.status).send(Buffer.from(await response.arrayBuffer()));
  }
}
