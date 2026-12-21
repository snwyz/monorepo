import { buildAssets } from "./assets";
import { adminServer } from "./http";
import { connect } from "./transport";

async function start() {
  const assets = await buildAssets();
  const { server } = adminServer(assets, await connect());
  const port = Number(process.env.ROADBOOK_ADMIN_PORT ?? 3002);
  server.on("error", () => {
    console.error("无法监听本机端口 %d，请检查端口占用", port);
    process.exitCode = 1;
  });
  server.listen(port, "127.0.0.1", () => console.log(`本机管理后台 http://127.0.0.1:${port}/`));
}
void start().catch(() => {
  console.error("管理端构建失败，请检查本机依赖");
  process.exitCode = 1;
});
