import { execFile } from "node:child_process";
import { build } from "esbuild";
import type { LocalIdentityKeys } from "./local-identity-keys";
import { RouteError } from "./backend";
import type { Command, Environment } from "../src/contracts";
import { execute } from "./database";

export async function worker() {
  const { outputFiles } = await build({
    entryPoints: ["server/production-worker.ts"],
    bundle: true,
    minify: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["pg"],
    write: false,
  });
  return outputFiles[0].text;
}

export async function connect(keys?: LocalIdentityKeys) {
  // 只传入固定构建的程序。所有浏览器输入经标准输入传递，不拼入命令。
  const code = (await worker()).replaceAll("'", "'\\''");
  const command = "docker exec -i roadbook-production-backend-1 node -e '" + code + "'";
  return (env: Environment, request: Command): Promise<unknown> => {
    if (env === "local") return execute(env, request, keys);
    return new Promise((resolve, reject) => {
      const failed = () =>
        reject(
          new RouteError(
            503,
            request.action === "commit"
              ? "生产连接中断，保存结果未知。请先刷新核对。"
              : "无法访问生产库，请检查 roadbook-prod 的 SSH 配置和后端容器",
          ),
        );
      const child = execFile(
        "ssh",
        [
          "-T",
          "-oBatchMode=yes",
          "-oStrictHostKeyChecking=yes",
          "-oUpdateHostKeys=no",
          "-oClearAllForwardings=yes",
          "-oForwardAgent=no",
          "-oConnectTimeout=6",
          "roadbook-prod",
          command,
        ],
        { timeout: 20000, maxBuffer: 2_000_000 },
        (error, stdout) => {
          if (error) return failed();
          try {
            const response = JSON.parse(stdout);
            if (response.error) reject(new RouteError(response.status, response.error));
            else if (response.result) resolve(response.result);
            else failed();
          } catch {
            failed();
          }
        },
      );
      child.stdin!.on("error", failed);
      child.stdin!.end(JSON.stringify(request));
    });
  };
}
