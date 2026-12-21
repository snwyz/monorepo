// 在生产后端容器内按次运行，密钥仅从容器环境读取。
import { execute, failure } from "./database";
async function run() {
  let write = false;
  try {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const command = JSON.parse(Buffer.concat(chunks).toString());
    write = command.action === "commit";
    const result = await execute("production", command);
    process.stdout.write(JSON.stringify({ result }));
  } catch (e) {
    process.stdout.write(JSON.stringify(failure(e, write)));
  }
}
void run();
