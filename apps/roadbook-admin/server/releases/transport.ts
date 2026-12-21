import { execFile, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { commandLine } from "./logs";
import { ensure } from "../validation";
import type {
  Production,
  Outcome,
  ReleasePlan,
  ReportStep,
  WriteLog,
} from "../../src/releases/contracts";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const source = new URL("./production.py", import.meta.url);
const ssh = [
  "-T",
  "-oBatchMode=yes",
  "-oStrictHostKeyChecking=yes",
  "-oUpdateHostKeys=no",
  "-oClearAllForwardings=yes",
  "-oForwardAgent=no",
  "-oConnectTimeout=6",
  "-oServerAliveInterval=15",
  "-oServerAliveCountMax=3",
  "roadbook-prod",
];
const inputs = [
  ".dockerignore",
  "package.json",
  "pnpm-workspace.yaml",
  "pnpm-lock.yaml",
  "apps/backend/package.json",
  "apps/backend/deploy/Dockerfile",
  "apps/backend/tsconfig*.json",
  "apps/backend/src",
  "packages/config",
];

async function run(program: string, args: string[], timeout = 15000) {
  const result = await promisify(execFile)(program, args, {
    cwd: root,
    timeout,
    maxBuffer: 1024 * 1024,
  });
  return result.stdout.trim();
}

function watchOutput(stream: NodeJS.ReadableStream, log: WriteLog) {
  createInterface({ input: stream }).on("line", (line) =>
    commandLine(line, log),
  );
}

async function check(
  script: "typecheck" | "test",
  timeout: number,
  log: WriteLog,
) {
  log("pnpm --filter backend " + script);
  const child = spawn("pnpm", ["--filter", "backend", script], {
    cwd: root,
    timeout,
    stdio: ["ignore", "pipe", "pipe"],
  });
  watchOutput(child.stdout, log);
  watchOutput(child.stderr, log);
  await new Promise<void>((resolve, reject) => {
    child.once("error", (e) => {
      log("无法启动 pnpm", "error");
      reject(e);
    });
    child.once("close", (code, signal) => {
      if (code === 0) return resolve();
      log(
        signal
          ? "检查被中断或超时，限制 " + timeout / 1000 + " 秒"
          : "pnpm 退出码 " + code,
        "error",
      );
      reject(new Error("检查失败"));
    });
  });
}

// 只转发远端程序生成的固定诊断消息，忽略其余输出及命令参数。
async function remote(
  plan: (ReleasePlan & { upload?: string }) | null,
  report?: ReportStep,
) {
  const code = (await readFile(source)).toString("base64");
  const data = Buffer.from(JSON.stringify(plan)).toString("base64");
  const python = `python3 -c 'import base64,sys;sys.argv.append(base64.b64decode("${data}"));exec(base64.b64decode("${code}"))'`;
  // SSH 断开后由主机独立完成健康检查和必要的回退。
  const command = plan
    ? "systemd-run --quiet --collect --wait --pipe " + python
    : python;
  if (!plan) return JSON.parse(await run("ssh", [...ssh, command], 30000));
  const task = promisify(execFile)("ssh", [...ssh, command], {
    cwd: root,
    timeout: 390000,
    maxBuffer: 1024 * 1024,
  });
  const lines = createInterface({ input: task.child.stdout! });
  lines.on("line", (line) => {
    if (line === "probe" || line === "restore") report?.(line);
    const entry = /^(info|error):([\u4e00-\u9fff，。 、0-9]+)$/.exec(line);
    if (entry) report?.log(entry[2], entry[1] === "error" ? "error" : "info");
  });
  if (report) watchOutput(task.child.stderr!, report.log);
  const { stdout } = await task.catch((error) => {
    const code = Number.isInteger(error.code)
      ? "退出码 " + error.code
      : "连接失败或等待超时";
    report?.log("远程切换未返回结果，" + code, "error");
    throw error;
  });
  return JSON.parse(stdout.trim().split("\n").at(-1)!);
}

async function revision(): Promise<string | null> {
  try {
    const head = await run("git", ["rev-parse", "--verify", "HEAD"]);
    if (!/^[0-9a-f]{40}$/.test(head)) return null;
    const dirty = await run("git", [
      "status",
      "--porcelain",
      "--",
      ...inputs,
      "apps/backend/test",
      "apps/backend/vitest.config.mts",
    ]);
    return dirty ? null : head;
  } catch {
    return null;
  }
}

async function transfer(
  [from, ...input]: string[],
  [to, ...output]: string[],
  log: WriteLog,
) {
  const abort = new AbortController();
  const options = { cwd: root, timeout: 900000, signal: abort.signal };
  const producer = spawn(from, input, {
    ...options,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const consumer = spawn(to, output, {
    ...options,
    stdio: ["pipe", "ignore", "pipe"],
  });
  watchOutput(producer.stderr, log);
  watchOutput(consumer.stderr, log);
  // 二进制数据仅计量，不能送入日志。
  let bytes = 0,
    last = Date.now();
  const progress = (done: boolean) => {
    const label = to === "ssh" ? "镜像数据" : "构建上下文";
    log(
      label +
        (done ? "已送出 " : "已传输 ") +
        (bytes / 1048576).toFixed(1) +
        " MiB" +
        (done ? (to === "ssh" ? "，等待服务器加载" : "，等待构建完成") : ""),
    );
  };
  const meter = new Transform({
    transform(chunk, _, next) {
      bytes += chunk.length;
      if (Date.now() - last >= 2000) {
        progress(false);
        last = Date.now();
      }
      next(null, chunk);
    },
    flush(next) {
      progress(true);
      next();
    },
  });
  const completed = (proc: typeof producer | typeof consumer, name: string) =>
    new Promise<void>((resolve, reject) => {
      proc.once("error", (error) => {
        if (!abort.signal.aborted)
          log("无法启动 " + name + "，请检查本机工具", "error");
        reject(error);
      });
      proc.once("close", (code, signal) => {
        if (code === 0) return resolve();
        if (!abort.signal.aborted)
          log(name + (signal ? " 被中断或超时" : " 退出码 " + code), "error");
        reject(new Error("传输失败"));
      });
    });
  try {
    await Promise.all([
      completed(producer, from),
      completed(consumer, to),
      pipeline(producer.stdout, meter, consumer.stdin),
    ]);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPIPE")
      log("传输管道中断", "error");
    abort.abort();
    throw error;
  }
}

export const productionReleases = {
  async status() {
    const [production, head] = await Promise.all([
      remote(null) as Promise<Production>,
      revision(),
    ]);
    return { ...production, revision: head };
  },
  async build(target: string, stage: ReportStep) {
    ensure(
      (await revision()) === target,
      "本机提交或工作区已变化，请重新核对版本",
    );
    stage("types");
    await check("typecheck", 180000, stage.log);
    stage("tests");
    await check("test", 300000, stage.log);
    ensure(
      (await revision()) === target,
      "测试后本机提交或工作区已变化，已停止构建",
    );
    stage("build");
    stage.log("正在提取已确认提交并启动 Docker Buildx");
    const tag = "roadbook-backend:upload-" + randomUUID().replaceAll("-", "");
    await transfer(
      ["git", "archive", "--format=tar", target, ...inputs],
      [
        "docker",
        "buildx",
        "build",
        "--progress=plain",
        "--platform",
        "linux/amd64",
        "--load",
        "--provenance=false",
        "--label",
        "org.opencontainers.image.revision=" + target,
        "-t",
        tag,
        "-f",
        "apps/backend/deploy/Dockerfile",
        "-",
      ],
      stage.log,
    );
    stage("upload");
    await transfer(
      ["docker", "image", "save", tag],
      ["ssh", "-C", ...ssh, "docker image load --quiet"],
      stage.log,
    );
    return tag;
  },
  async activate(
    plan: ReleasePlan,
    upload: string | undefined,
    report: ReportStep,
  ): Promise<Outcome> {
    const result = await remote({ ...plan, upload }, report);
    if (!["success", "restored", "failed"].includes(result))
      throw new Error("未获得发布结果");
    return result;
  },
};
