import { developmentServer } from "./development";
import { localIdentityKeys } from "./local-identity-keys";
import { connect } from "./transport";
import { productionReleases } from "./releases/transport";
import { ReleaseHistory } from "./releases/history";

async function start() {
  const keys = await localIdentityKeys(process.argv.includes("--configured"));
  const { server, vite } = await developmentServer(await connect(keys), {
    ...productionReleases, history: new ReleaseHistory(),
  });
  const port = Number(process.env.ROADBOOK_ADMIN_PORT ?? 3002);
  server.on("error", () => {
    console.error("无法监听本机端口 %d，请检查端口占用", port);
    void vite.close();
    process.exitCode = 1;
  });
  server.listen(port, "127.0.0.1", () => console.log(`本机管理后台 http://127.0.0.1:${port}/`));
}
void start().catch(() => {
  console.error("管理端启动失败，请检查本机依赖与所选身份配置");
  process.exitCode = 1;
});
