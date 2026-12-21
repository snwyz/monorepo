import { stripVTControlCharacters } from "node:util";
import {
  releaseSteps,
  type ReleaseJob,
  type ReleaseLog,
  type ReleaseStep,
  type WriteLog,
  type LogPage,
} from "../../src/releases/contracts";
import { ensure } from "../validation";

const limit = 200;
export class ReleaseLogs {
  private entries = new Map<ReleaseStep, ReleaseLog[]>();
  constructor(
    private job: ReleaseJob,
    private archive?: (step: ReleaseStep, line: ReleaseLog) => void,
  ) {}

  write: WriteLog = (message, level = "info") => {
    const step = this.job.events.at(-1)!.step;
    const rows = this.entries.get(step) ?? [];
    const seq = (rows.at(-1)?.seq ?? 0) + 1;
    rows.push({ seq, at: Date.now(), level, message: message.slice(0, 360) });
    if (rows.length > limit) rows.shift();
    this.entries.set(step, rows);
    this.archive?.(step, rows.at(-1)!);
  };

  read(id: unknown, key: unknown, after: unknown): LogPage {
    ensure(id === this.job.id, "任务已更新，请刷新后查看当前任务");
    ensure(typeof key === "string" && Object.hasOwn(releaseSteps, key));
    ensure(
      typeof after === "number" && Number.isSafeInteger(after) && after >= 0,
    );
    const step = key as ReleaseStep;
    const rows = this.entries.get(step) ?? [];
    const current = this.job.events.at(-1)?.step;
    return {
      lines: rows.filter((line) => line.seq > after),
      dropped: (rows[0]?.seq ?? 1) > 1,
      complete: !!this.job.result || (rows.length > 0 && current !== step),
    };
  }
}

// 只提取已知工具的诊断字段。未知行、完整命令、凭据、业务载荷和堆栈不传给浏览器。
const problems: [RegExp, string][] = [
  [/no space left on device|ENOSPC/i, "磁盘空间不足"],
  [
    /cannot connect to the docker daemon|docker daemon is not running/i,
    "无法连接 Docker，请检查 Docker 是否启动",
  ],
  [/host key verification failed/i, "SSH 主机身份验证失败"],
  [/permission denied|EACCES/i, "访问被拒绝，请检查执行权限或 SSH 身份"],
  [/connection refused|ECONNREFUSED/i, "连接被拒绝"],
  [/connection reset|ECONNRESET/i, "连接被对端重置"],
  [/timed? ?out|deadline exceeded|ETIMEDOUT/i, "连接或命令超时"],
  [/no such host|could not resolve|ENOTFOUND|EAI_AGAIN/i, "域名解析失败"],
  [/certificate|x509:/i, "证书校验失败"],
  [
    /failed to fetch anonymous token|unauthorized:|authentication required/i,
    "镜像仓库认证失败",
  ],
  [/failed to resolve source metadata|failed to pull/i, "基础镜像拉取失败"],
  [/out of memory|heap limit|OOMKilled/i, "内存不足"],
  [/broken pipe|EPIPE/i, "传输管道已断开"],
];

const typeErrors: Record<string, string> = {
  TS2307: "模块或类型声明不存在",
  TS2304: "找不到名称",
  TS2322: "类型不可赋值",
  TS2339: "属性不存在",
  TS2345: "参数类型不匹配",
  TS2554: "参数数量不匹配",
  TS7006: "参数缺少明确类型",
  TS18048: "值可能为 undefined",
};

export function commandLine(raw: string, log: WriteLog) {
  const line = stripVTControlCharacters(raw.slice(0, 4096)).trim();
  if (!line) return;
  const ts = line.match(
    /(?:^|[\s/])([\w.-]+\.tsx?)\((\d+,\d+)\): error (TS\d+)/,
  );
  if (ts)
    return log(
      `${ts[1]} (${ts[2]}) · ${ts[3]} ${typeErrors[ts[3]] ?? "类型检查错误"}`,
      "error",
    );
  const test = line.match(
    /(?:^|\s)([✓❯×]|FAIL|PASS)\s+(?:[\w./-]+\/)?([\w.-]+\.(?:spec|test)\.tsx?)\b/,
  );
  if (test) {
    const failed = ["FAIL", "×", "❯"].includes(test[1]);
    return log(
      test[2] + (failed ? " · 测试异常" : " · 通过"),
      failed ? "error" : "info",
    );
  }
  const summary = line.match(/^(Tests|Test Files)\s+(.+)$/);
  if (summary) {
    const counts = [...summary[2].matchAll(/(\d+) (passed|failed|skipped)/g)];
    if (counts.length)
      return log(
        (summary[1] === "Tests" ? "用例" : "测试文件") +
          " · " +
          counts
            .map(
              (m) =>
                m[1] +
                { passed: " 通过", failed: " 失败", skipped: " 跳过" }[m[2]],
            )
            .join("，"),
        counts.some((m) => m[2] === "failed") ? "error" : "info",
      );
  }
  const pnpm = line.match(/\bERR_PNPM_[A-Z0-9_]+\b/);
  if (pnpm) return log("pnpm · " + pnpm[0], "error");
  const problem = problems.find(([pattern]) => pattern.test(line));
  if (problem) return log(problem[1], "error");
  const assertion = line.match(
    /\b(AssertionError|ReferenceError|TypeError|SyntaxError|RangeError)\b/,
  );
  if (assertion) return log("测试或构建异常 · " + assertion[1], "error");
  const build = line.match(/^#(\d+) (.*)$/);
  if (!build) return;
  const prefix = "构建 #" + build[1] + " · ";
  const task = build[2];
  const actions: [RegExp, string][] = [
    [/^DONE/, "完成"],
    [/^CACHED/, "复用缓存"],
    [/^ERROR/, "构建步骤失败"],
    [/load build definition/, "读取 Dockerfile"],
    [/load metadata/, "读取基础镜像信息"],
    [/load build context/, "加载构建上下文"],
    [/exporting layers/, "导出镜像层"],
    [/exporting to image|importing to docker/, "写入本机镜像"],
    [/\] RUN .*pnpm install/, "安装锁定的依赖"],
    [/\] RUN .*backend build/, "编译后端"],
    [/\] (COPY|FROM|WORKDIR|RUN) /, "准备镜像层"],
  ];
  const action = actions.find(([pattern]) => pattern.test(task));
  if (action)
    return log(prefix + action[1], task.startsWith("ERROR") ? "error" : "info");
  const progress = task.match(
    /Progress: resolved (\d+), reused (\d+), downloaded (\d+), added (\d+)/,
  );
  if (progress)
    log(
      prefix +
        "依赖已解析 " +
        progress[1] +
        "，复用 " +
        progress[2] +
        "，下载 " +
        progress[3] +
        "，添加 " +
        progress[4],
    );
}
