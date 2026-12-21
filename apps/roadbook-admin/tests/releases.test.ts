import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { adminServer } from "../server/http";
import { commandLine } from "../server/releases/logs";
import { flowNodes } from "../src/releases/ReleaseFlow";
import { Releases, type ReleaseAccess } from "../server/releases/service";
import type { ReleaseStatus } from "../src/releases/contracts";

const image = "sha256:" + "a".repeat(64);
const previous = "sha256:" + "b".repeat(64);
const revision = "c".repeat(40);
const publish = { kind: "publish", expected: "container", target: revision };
const rollback = { kind: "rollback", expected: "container", target: previous };
function fixture() {
  const status: ReleaseStatus = {
    revision,
    image,
    id: "container",
    health: "healthy",
    last: null,
    switching: false,
    versions: [{ image: previous, revision: null, at: null }],
  };
  const access = {
    status: vi.fn(async () => ({ ...status })),
    build: vi.fn<ReleaseAccess["build"]>(async () => "tag"),
    activate: vi.fn<ReleaseAccess["activate"]>(async () => "success"),
  };
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  return { status, access, service: new Releases(access), info };
}
afterEach(() => {
  vi.restoreAllMocks();
});

describe("生产版本门禁", () => {
  it("本地可读历史和进度，生产操作须切换环境并使用有效确认单", async () => {
    const { access, info } = fixture();
    const history = {
      append: vi.fn(),
      list: vi.fn(async () => ({ items: [], next: null, pending: 0 })),
      logs: vi.fn(async () => ({ lines: [], more: false })),
    };
    const { server } = adminServer(new Map(), async () => ({}), {
      ...access,
      history,
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error();
      const base = "http://127.0.0.1:" + addr.port;
      const pageId = randomUUID();
      const post = async (epoch: number, action: string, extra = {}) => {
        const response = await fetch(base + "/api", {
          method: "POST",
          headers: { Origin: base, "Content-Type": "application/json" },
          body: JSON.stringify({
            epoch,
            action,
            pageId,
            environment: epoch % 2 ? "production" : "local",
            ...extra,
          }),
        });
        return { status: response.status, data: await response.json() };
      };
      expect((await post(0, "releaseHistory")).status).toBe(200);
      expect(
        (
          await post(0, "releaseHistoryLogs", {
            jobId: randomUUID(),
            step: "build",
            errorsOnly: false,
          })
        ).status,
      ).toBe(200);
      expect((await post(0, "releaseProgress")).status).toBe(200);
      expect(history.list).toHaveBeenCalledOnce();
      expect(history.logs).toHaveBeenCalledOnce();
      expect(access.status).not.toHaveBeenCalled();
      const read = await post(0, "releaseStatus", rollback);
      expect(read.status).toBe(200);
      expect(read.data).toMatchObject({ image, health: "healthy", revision });
      expect(access.status).toHaveBeenCalledWith();
      for (const action of [
        "releasePrepare",
        "releaseStart",
        "releaseCancel",
      ]) {
        expect((await post(0, action, publish)).status).toBe(400);
      }
      expect((await post(0, "releasePrepare", rollback)).status).toBe(400);
      expect(access.build).not.toHaveBeenCalled();
      expect(access.activate).not.toHaveBeenCalled();
      expect(access.status).toHaveBeenCalledTimes(1);
      access.status.mockRejectedValueOnce(new Error("SSH 连接失败"));
      expect((await post(0, "releaseStatus")).status).toBe(503);
      expect((await post(0, "releaseHistory")).status).toBe(200);
      expect((await post(0, "releaseProgress")).status).toBe(200);
      await post(0, "switch", { target: "production" });
      const { data } = await post(1, "releasePrepare", publish);
      expect(Object.keys(data).sort()).toEqual(["plan", "ticket"]);
      expect(info).not.toHaveBeenCalled();
      await post(1, "switch", { target: "local" });
      await post(2, "switch", { target: "production" });
      expect(
        (await post(3, "releaseStart", { ticket: data.ticket })).status,
      ).toBe(400);
      const cancel = (await post(3, "releasePrepare", rollback)).data;
      await post(3, "releaseCancel", { ticket: cancel.ticket });
      expect(
        (await post(3, "releaseStart", { ticket: cancel.ticket })).status,
      ).toBe(400);
      expect(access.activate).not.toHaveBeenCalled();
      const { ticket } = (await post(3, "releasePrepare", publish)).data;
      const start = await post(3, "releaseStart", { ticket });
      expect(start.status).toBe(200);
      await vi.waitFor(() => expect(access.activate).toHaveBeenCalledTimes(1));
      const query = { jobId: start.data.job.id, step: "review", after: 0 };
      const { data: logs } = await post(3, "releaseLogs", query);
      expect(logs.complete).toBe(true);
      expect(logs.lines[0].message).toContain("核对生产容器");
      expect(
        (await post(3, "releaseLogs", { ...query, jobId: randomUUID() }))
          .status,
      ).toBe(400);
      expect(
        (await post(3, "releaseLogs", { ...query, step: "__proto__" })).status,
      ).toBe(400);
      expect((await post(3, "releaseStart", { ticket })).status).toBe(400);
      expect(access.activate).toHaveBeenCalledTimes(1);
      await post(3, "switch", { target: "local" });
      expect((await post(4, "releaseLogs", query)).data).toEqual(logs);
      expect((await post(3, "releaseHistory")).status).toBe(409);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it("拒绝陌生镜像、任意提交、过期或错误确认单", async () => {
    const { service } = fixture();
    await expect(
      service.prepare({ ...rollback, target: image }),
    ).rejects.toThrow();
    await expect(
      service.prepare({ ...publish, target: "HEAD" }),
    ).rejects.toThrow();
    const a = await service.prepare(publish);
    expect(() => service.start(a, randomUUID())).toThrow();
    expect(() => service.start({ ...a, expires: 0 }, a.ticket)).toThrow();
  });

  it("只构建已确认提交，互斥，构建失败不调用生产切换", async () => {
    const { service, access } = fixture();
    access.build.mockRejectedValueOnce(new Error("不可公开的构建日志"));
    const a = await service.prepare(publish);
    const job = service.start(a, a.ticket);
    expect(() => service.start(a, a.ticket)).toThrow();
    await vi.waitFor(() => expect(job.result).toBe("aborted"));
    expect(job.stage).not.toContain("不可公开");
    expect(access.build).toHaveBeenCalledWith(revision, expect.any(Function));
    expect(access.activate).not.toHaveBeenCalled();
  });

  it("回滚绕过本机构建，连接中断不自动重试", async () => {
    const { service, access, status } = fixture();
    status.revision = null;
    status.health = "unhealthy";
    const a = await service.prepare(rollback);
    access.activate.mockRejectedValueOnce(new Error());
    const job = service.start(a, a.ticket);
    await vi.waitFor(() => expect(job.result).toBe("unknown"));
    expect(access.build).not.toHaveBeenCalled();
    expect(access.activate).toHaveBeenCalledExactlyOnceWith(
      a.plan,
      undefined,
      expect.any(Function),
    );
    expect(flowNodes(job).find((n) => n.step === "switch")?.state).toBe(
      "unknown",
    );
  });

  it("确认后的容器漂移阻止发布", async () => {
    const { service, access, status } = fixture();
    const a = await service.prepare(publish);
    status.id = "changed";
    const job = service.start(a, a.ticket);
    await vi.waitFor(() => expect(job.result).toBe("aborted"));
    expect(access.build).not.toHaveBeenCalled();
  });

  it("远端锁阻止另一个管理端预览，恢复后绑定构建结果和发布目标", async () => {
    const { service, access, status } = fixture();
    status.switching = true;
    await expect(service.prepare(publish)).rejects.toThrow();
    status.switching = false;
    const a = await service.prepare(publish);
    const job = service.start(a, a.ticket);
    await vi.waitFor(() => expect(job.result).toBe("success"));
    expect(access.activate).toHaveBeenCalledExactlyOnceWith(
      a.plan,
      "tag",
      expect.any(Function),
    );
  });

  it("构建失败只标记失败步骤，后续步骤未执行", async () => {
    const { service, access } = fixture();
    access.build.mockImplementation(async (_, report) => {
      report("types");
      report("tests");
      report("build");
      throw new Error();
    });
    const draft = await service.prepare(publish);
    const job = service.start(draft, draft.ticket);
    await vi.waitFor(() => expect(job.result).toBe("aborted"));
    expect(flowNodes(job).map((n) => n.state)).toEqual([
      "done",
      "done",
      "done",
      "failed",
      "pending",
      "pending",
      "pending",
    ]);
  });

  it("回滚验收失败与自动恢复分别展示，不带构建或上传步骤", async () => {
    const { service, access } = fixture();
    access.activate.mockImplementation(async (_, __, report) => {
      report("probe");
      report.log("匿名会话检查未通过", "error");
      report("restore");
      return "restored";
    });
    const draft = await service.prepare(rollback);
    const job = service.start(draft, draft.ticket);
    await vi.waitFor(() => expect(job.result).toBe("restored"));
    expect(
      service
        .logs(job.id, "probe", 0)
        .lines.some((l) => l.message.includes("匿名会话")),
    ).toBe(true);
    expect(
      service
        .logs(job.id, "restore", 0)
        .lines.some((l) => l.message.includes("匿名会话")),
    ).toBe(false);
    expect(flowNodes(job).map((n) => [n.step, n.state])).toEqual([
      ["review", "done"],
      ["switch", "done"],
      ["probe", "failed"],
      ["restore", "restored"],
    ]);
  });

  it("仅保留最近 200 行，按节点和序号增量返回", async () => {
    const { service, access } = fixture();
    access.build.mockImplementation(async (_, report) => {
      report("build");
      for (let i = 0; i < 210; i++) report.log("模拟步骤 " + i);
      report.log("磁盘空间不足", "error");
      throw new Error("secret");
    });
    const a = await service.prepare(publish);
    const job = service.start(a, a.ticket);
    await vi.waitFor(() => expect(job.result).toBe("aborted"));
    const { lines, dropped } = service.logs(job.id, "build", 0);
    expect(lines).toHaveLength(200);
    expect(dropped).toBe(true);
    expect(service.logs(job.id, "build", lines[197].seq).lines).toEqual(
      lines.slice(-2),
    );
    expect(lines.at(-2)?.message).toBe("磁盘空间不足");
    expect(JSON.stringify(lines)).not.toContain("secret");
  });

  it("只抽取工具诊断字段，过滤凭据、命令正文、绝对路径和用户数据", () => {
    const log = vi.fn();
    for (const raw of [
      "AUTH_GATEWAY_KEY=secret",
      "Cookie: secret",
      "postgres://secret@localhost/db",
      "/Users/secret/app.ts(3,4): error TS2322: secret",
      "FAIL src/secret/auth.test.ts > secret",
      "#5 [build 4/7] RUN pnpm install secret",
      "#6 ERROR: secret no space left on device",
      "Tests  2 failed | 3 passed (5)",
    ])
      commandLine(raw, log);
    const output = JSON.stringify(log.mock.calls);
    expect(output).not.toContain("secret");
    for (const field of [
      "TS2322",
      "auth.test.ts",
      "安装锁定的依赖",
      "磁盘空间不足",
      "2 失败",
    ]) {
      expect(output).toContain(field);
    }
  });
});
