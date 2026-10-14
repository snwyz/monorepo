import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
async function bootstrap() {
  // 不读取 .env；配置由启动器或部署平台显式注入。
  const app = await NestFactory.create(AppModule, { bodyParser: false, logger: ["error", "warn"] });
  app.setGlobalPrefix("api");
  app.enableShutdownHooks();
  const server = await app.listen(Number(process.env.PORT ?? "3001"), process.env.HOST ?? "127.0.0.1");
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.setTimeout(15_000);
}
void bootstrap().catch(() => { console.error("后端启动失败，请检查配置与监听端口。"); process.exitCode = 1; });
