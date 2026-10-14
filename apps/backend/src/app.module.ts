import { Controller, Get, Module } from "@nestjs/common";
import { IdentityAccessModule } from "./modules/identity-access/identity-access.module";
@Controller("health")
class HealthController {
  // 存活检查；数据库与 Redis 就绪状态由独立基础设施检查验证。
  @Get() health() { return { status: "ok" }; }
}
@Module({ imports: [IdentityAccessModule], controllers: [HealthController] })
export class AppModule {}
