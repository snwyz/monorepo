import { RouteController } from "./modules/route-planning/http/route-controller";
import type { Request, Response } from "express";
import { authorize } from "./modules/supplier-usage/quota";
import { getAuthenticationRuntime } from "./modules/identity-access/infrastructure/create-authentication-runtime";
import { Controller, Get, Module, Req, Res } from "@nestjs/common";
import { SupplierUsageModule } from "./modules/supplier-usage/supplier-usage.module";
import { IdentityAccessModule } from "./modules/identity-access/identity-access.module";
@Controller("health")
class HealthController {
  // 存活检查；数据库与 Redis 就绪状态由独立基础设施检查验证。
  @Get() health() { return { status: "ok" }; }
  @Get("ready") async ready(@Req() request: Request, @Res() response: Response) {
    response.setHeader("Cache-Control", "no-store");
    if (!authorize(request.header("x-roadbook-health-key"), process.env.HEALTH_GATEWAY_KEY)) return response.status(403).end();
    try { await (await getAuthenticationRuntime()).ready(); response.status(200).json({ status: "ready" }); }
    catch { response.status(503).json({ status: "unavailable" }); }
  }
}
@Module({ imports: [IdentityAccessModule, SupplierUsageModule], controllers: [HealthController, RouteController] })
export class AppModule {}
