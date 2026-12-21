import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { localQuery, statement } from "../server/releases/history";
import {
  listLogs,
  listTasks,
  writeBatch,
} from "../server/releases/history-sql";
import type { ArchivedJob, ReleaseLog } from "../src/releases/contracts";

// 使用运行账号和真实绑定语句，所有合成数据在同一连接中回滚。不会调用任何发布命令。
const prefix = Date.UTC(2100, 0, 1);
const source = "sha256:" + "a".repeat(64);
const task = (i: number) => ({
  id: randomUUID(),
  kind: i % 2 ? "publish" : "rollback",
  source,
  target: i % 2 ? "b".repeat(40) : "sha256:" + "c".repeat(64),
  stage: "模拟任务",
  result: "success",
  observedAt: prefix + i + 5,
  finishedAt: prefix + i + 5,
  events: [
    { step: "review", at: prefix + i },
    { step: "switch", at: prefix + i + 1 },
  ],
  lines: [
    {
      step: "review",
      seq: 1,
      at: prefix + i,
      level: "info",
      message: "仅在事务中验证",
    },
  ],
});
const jobs = Array.from({ length: 11 }, (_, i) => task(i));
const current = jobs[10];
const batch = Array.from({ length: 205 }, (_, i) => ({
  step: "switch",
  seq: i + 1,
  at: prefix + 12,
  level: i === 0 ? "error" : "info",
  message: "测试 ' 中文 " + (i + 1),
}));
const init = {
  ...current,
  result: null,
  finishedAt: null,
  events: current.events.slice(0, 1),
};
const finish = { ...current, lines: batch, result: "restored" };
const logs = { id: current.id, step: "switch", errorsOnly: false };
const check =
  "SELECT json_build_object('count',count(*)) FROM deployment.deployment_task WHERE id=(convert_from(decode($1,'base64'),'UTF8')::jsonb->>'id')::uuid";
const count = statement(check, { id: current.id });
const rows = await localQuery(
  [
    "BEGIN;",
    ...jobs.slice(0, 10).map((j) => statement(writeBatch, j)),
    statement(writeBatch, init),
    statement(writeBatch, init),
    statement(writeBatch, finish),
    statement(writeBatch, finish),
    statement(listTasks, {}),
    statement(listTasks, { at: prefix + 1, id: jobs[1].id }),
    statement(listLogs, logs),
    statement(listLogs, { ...logs, before: 6 }),
    statement(listLogs, { ...logs, errorsOnly: true }),
    "ROLLBACK;",
    count,
  ].join("\n"),
);
const tasks = rows.slice(0, 11) as ArchivedJob[];
assert.equal(tasks[0].id, current.id);
assert.equal(tasks[0].result, "restored");
assert.deepEqual(tasks[0].events, current.events);
assert.equal(tasks[1].kind, "publish");
assert.equal(tasks[0].kind, "rollback");
assert.equal((rows[11] as ArchivedJob).id, jobs[0].id);
const lines = (rows.slice(11) as ReleaseLog[]).filter(
  (l) => l.seq !== undefined,
);
assert.equal(lines.length, 201 + 5 + 1);
assert.equal(lines[0].seq, 205);
assert.equal(lines[201].seq, 5);
assert.equal(lines.at(-1)?.message, "测试 ' 中文 1");
assert.deepEqual(rows.at(-1), { count: 0 });
console.log(
  "本机管理库事务验证通过，11 项任务、节点时序、重复提交、205 条日志、两级分页、筛选及回滚后零残留",
);
