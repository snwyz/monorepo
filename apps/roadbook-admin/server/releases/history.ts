import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { RouteError } from "../backend";
import { ensure } from "../validation";
import { listTasks, listLogs, writeBatch } from "./history-sql";
import {
  releaseSteps,
  type ArchivedJob,
  type ReleaseJob,
  type ReleaseLog,
  type ReleaseStep,
} from "../../src/releases/contracts";

type Line = ReleaseLog & { step: ReleaseStep };
type Batch = { job: ReleaseJob; source: string; lines: Line[] };
type Query = (sql: string, params: object) => Promise<unknown[]>;
const validId = (id: unknown) =>
  typeof id === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);

export function statement(sql: string, params: object) {
  const value = Buffer.from(JSON.stringify(params)).toString("base64");
  return sql + "\n\\bind '" + value + "'\n\\g\n";
}

// 本机 Docker 套接字和容器均固定，忽略用户当前 Docker 上下文和业务库连接变量。
// psql 17 使用绑定参数，数据通过标准输入传递，运行角色不能建表。
export function localQuery(script: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const fail = () =>
      reject(
        new RouteError(
          503,
          "本机发布记录库不可用，请检查 Docker 和 roadbook_admin",
        ),
      );
    const child = execFile(
      "docker",
      [
        "--host",
        "unix://" + homedir() + "/.docker/run/docker.sock",
        "exec",
        "-i",
        "roadbook-local-postgres-1",
        "psql",
        "-X",
        "-w",
        "-qAt",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "roadbook_release_runtime",
        "-d",
        "roadbook_admin",
      ],
      { timeout: 10000, maxBuffer: 2_000_000 },
      (error, stdout) => {
        if (error) return fail();
        try {
          resolve(
            stdout
              .trim()
              .split("\n")
              .filter(Boolean)
              .map((line) => JSON.parse(line)),
          );
        } catch {
          fail();
        }
      },
    );
    child.stdin!.on("error", fail);
    child.stdin!.end(
      "SET statement_timeout='5s'; SET lock_timeout='2s';\n" + script,
    );
  });
}

export class ReleaseHistory {
  private queue = new Map<string, Batch>();
  private writing = false;
  private retry?: ReturnType<typeof setTimeout>;
  constructor(
    private query: Query = (sql, params) => localQuery(statement(sql, params)),
  ) {}

  append(job: ReleaseJob, source: string, step: ReleaseStep, line: ReleaseLog) {
    const batch = this.queue.get(job.id) ?? { job, source, lines: [] };
    batch.lines.push({ ...line, step });
    this.queue.set(job.id, batch);
    if (!this.writing && !this.retry) void this.flush();
  }

  private async flush() {
    this.writing = true;
    try {
      while (this.queue.size) {
        const batch = this.queue.values().next().value!;
        const lines = batch.lines.slice(0, 200);
        const { job, source } = batch;
        const finishing = lines.length === batch.lines.length && job.finishedAt;
        await this.query(writeBatch, {
          id: job.id,
          kind: job.kind,
          source,
          target: job.target,
          stage: job.stage,
          events: job.events.slice(),
          observedAt: lines.at(-1)!.at,
          lines,
          result: finishing ? job.result : null,
          finishedAt: finishing || null,
        });
        batch.lines.splice(0, lines.length);
        if (!batch.lines.length) this.queue.delete(job.id);
      }
    } catch {
      // 只重试本机幂等写入。归档故障不得触发生产重试或中断正在执行的回滚。
      this.retry = setTimeout(() => {
        this.retry = undefined;
        void this.flush();
      }, 5000);
      this.retry.unref();
    } finally {
      this.writing = false;
    }
  }

  async list(cursor: unknown, active?: string) {
    const pending = this.queue.size;
    if (cursor != null) {
      const value = cursor as { id: unknown; at: unknown };
      ensure(validId(value.id) && Number.isSafeInteger(value.at));
    }
    const records = (await this.query(
      listTasks,
      (cursor ?? {}) as object,
    )) as ArchivedJob[];
    const items = records.slice(0, 10).map((row) => {
      if (!row.result && row.id !== active) {
        row.result = "unknown";
        row.stage = "本机未收到最终结果，请核对服务器版本和健康状态";
      }
      return { ...row, archived: true as const };
    });
    const tail = items.at(-1);
    return {
      items,
      next:
        records.length > 10 && tail
          ? { id: tail.id, at: tail.events[0].at }
          : null,
      pending: Math.max(pending, this.queue.size),
    };
  }

  async logs(id: unknown, step: unknown, before: unknown, errorsOnly: unknown) {
    ensure(
      validId(id) &&
        typeof step === "string" &&
        Object.hasOwn(releaseSteps, step),
    );
    ensure(
      before == null || (Number.isSafeInteger(before) && Number(before) > 0),
    );
    ensure(typeof errorsOnly === "boolean");
    const rows = (await this.query(listLogs, {
      id,
      step,
      before,
      errorsOnly,
    })) as ReleaseLog[];
    return { lines: rows.slice(0, 200).reverse(), more: rows.length > 200 };
  }
}
