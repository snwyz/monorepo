import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { ReleaseHistory } from "../server/releases/history";
import {
  listLogs,
  listTasks,
  writeBatch,
} from "../server/releases/history-sql";
import type { ReleaseJob } from "../src/releases/contracts";

const job: ReleaseJob = {
  id: randomUUID(),
  kind: "publish",
  target: "a".repeat(40),
  stage: "检查中",
  events: [{ step: "review", at: 10 }],
};
const source = "sha256:" + "b".repeat(64);
const line = { at: 11, level: "info" as const, message: "已核对", seq: 1 };
afterEach(() => vi.useRealTimers());
describe("发布记录持久化", () => {
  it("写入故障只重试归档，恢复后保留同一任务的全部记录与最终结果", async () => {
    vi.useFakeTimers();
    const query = vi.fn(
      async (_sql: string, _params: object) => [] as unknown[],
    );
    query.mockRejectedValueOnce(new Error("库暂不可用"));
    const history = new ReleaseHistory(query);
    const work = structuredClone(job);
    history.append(work, source, "review", line);
    await vi.advanceTimersByTimeAsync(0);
    work.finishedAt = 40;
    work.result = "aborted";
    history.append(work, source, "review", { ...line, seq: 2, level: "error" });
    expect((await history.list(null)).pending).toBe(1);
    await vi.advanceTimersByTimeAsync(5000);
    const writes = query.mock.calls.filter((c) => c[0] === writeBatch);
    expect(writes).toHaveLength(2);
    expect(writes[1][1]).toMatchObject({
      id: work.id,
      source,
      result: "aborted",
      lines: [{ seq: 1 }, { seq: 2 }],
    });
    expect((await history.list(null)).pending).toBe(0);
  });

  it("重启后未结束的任务显示结果未知，禁止把未知当成已成功", async () => {
    const history = new ReleaseHistory(async (sql) => {
      expect(sql).toBe(listTasks);
      return [{ ...job, source, observedAt: 12 }];
    });
    expect((await history.list(null, job.id)).items[0].result).toBeUndefined();
    const item = (await history.list(null)).items[0];
    expect(item.result).toBe("unknown");
    expect(item.finishedAt).toBeUndefined();
    expect(item.archived).toBe(true);
  });

  it("校验游标和步骤，读取超出实时窗口的历史日志", async () => {
    const history = new ReleaseHistory(async (sql) => {
      expect(sql).toBe(listLogs);
      return Array.from({ length: 201 }, (_, i) => ({ ...line, seq: 201 - i }));
    });
    await expect(history.list({ id: job.id, at: "0" })).rejects.toThrow();
    await expect(history.logs("bad", "review", null, false)).rejects.toThrow();
    await expect(
      history.logs(job.id, "__proto__", null, false),
    ).rejects.toThrow();
    const page = await history.logs(job.id, "review", null, false);
    expect(page.more).toBe(true);
    expect(page.lines[0].seq).toBe(2);
    expect(page.lines.at(-1)?.seq).toBe(201);
  });
});
