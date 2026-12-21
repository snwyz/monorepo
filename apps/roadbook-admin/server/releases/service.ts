import { randomUUID } from "node:crypto";
import {
  releaseSteps,
  type ReleaseJob,
  type ReleasePlan,
  type ReportStep,
} from "../../src/releases/contracts";
import { RouteError } from "../backend";
import { ensure } from "../validation";
import type { productionReleases } from "./transport";
import { ReleaseLogs } from "./logs";
import type { ReleaseHistory } from "./history";

export type ReleaseAccess = typeof productionReleases & {
  history?: Pick<ReleaseHistory, "append" | "list" | "logs">;
};
export type Approval = {
  plan: ReleasePlan;
  ticket: string;
  expires: number;
};
export class Releases {
  job?: ReleaseJob;
  private journal?: ReleaseLogs;
  get history() {
    return this.access.history;
  }
  logs(jobId: unknown, step: unknown, after: unknown) {
    ensure(this.journal, "本机没有该任务的日志，可能已重启");
    return this.journal.read(jobId, step, after);
  }
  get busy() {
    return !!this.job && !this.job.result;
  }
  constructor(private access: ReleaseAccess) {}

  async status() {
    try {
      return await this.access.status();
    } catch {
      throw new RouteError(
        503,
        "无法核对生产后端，请检查 roadbook-prod 连接和 Docker 权限",
      );
    }
  }

  async prepare(data: {
    kind?: unknown;
    target?: unknown;
    expected?: unknown;
  }): Promise<Approval> {
    const { kind, target, expected } = data;
    ensure(kind === "publish" || kind === "rollback");
    ensure(typeof target === "string" && typeof expected === "string");
    const now = await this.status();
    ensure(
      !this.busy && !now.switching && now.id === expected,
      "生产正在切换或版本已变化，请刷新",
    );
    if (kind === "publish") {
      ensure(
        now.health === "healthy" &&
          /^[a-f0-9]{40}$/.test(target) &&
          now.revision === target,
        "生产未就绪或本机版本已变化，请刷新",
      );
    } else {
      ensure(
        /^sha256:[a-f0-9]{64}$/.test(target) &&
          now.versions.some((v) => v.image === target) &&
          (now.image !== target || now.health !== "healthy"),
        "只能回滚到已记录的可用版本",
      );
    }
    const plan: ReleasePlan = { kind, target, expected, from: now.image };
    return { plan, ticket: randomUUID(), expires: Date.now() + 60000 };
  }

  start(draft: Approval | undefined, ticket: unknown) {
    ensure(
      !this.busy &&
        draft &&
        draft.ticket === ticket &&
        draft.expires > Date.now(),
      "确认单已失效，请重新核对版本并确认",
    );
    const { plan } = draft;
    const job: ReleaseJob = {
      id: randomUUID(),
      kind: plan.kind,
      target: plan.target,
      stage: releaseSteps.review[1],
      events: [{ step: "review", at: Date.now() }],
    };
    this.job = job;
    this.journal = new ReleaseLogs(job, (step, line) =>
      this.history?.append(job, plan.from, step, line),
    );
    void this.perform(job, plan, this.journal);
    return job;
  }

  private async perform(
    job: ReleaseJob,
    plan: ReleasePlan,
    journal: ReleaseLogs,
  ) {
    const log = journal.write;
    const stage: ReportStep = Object.assign(
      (step: keyof typeof releaseSteps) => {
        if (step === "restore")
          log("当前版本未通过检查，转入自动恢复", "error");
        else log("本步完成", "success");
        job.events.push({ step, at: Date.now() });
        job.stage = releaseSteps[step][1];
        log(job.stage);
      },
      { log },
    );
    let switching = false;
    try {
      log(job.stage);
      log("目标" + (plan.kind === "publish" ? "提交 " : "镜像 ") + plan.target);
      const now = await this.status();
      ensure(
        !now.switching && now.id === plan.expected && now.image === plan.from,
        "生产正在切换或容器版本已经变化，请刷新核对",
      );
      log("生产容器复核通过，健康状态 " + now.health);
      const upload =
        plan.kind === "publish"
          ? await this.access.build(plan.target, stage)
          : undefined;
      switching = true;
      stage("switch");
      job.result = await this.access.activate(plan, upload, stage);
      job.stage = {
        success: "版本切换成功，健康检查通过",
        restored: "目标版本未通过检查，已恢复原版本并验证健康",
        failed: "切换失败，未能确认健康版本，请立即检查生产主机",
      }[job.result];
    } catch (error) {
      if (error instanceof RouteError) log(error.message, "error");
      job.result = switching ? "unknown" : "aborted";
      job.stage = switching
        ? "切换结果未知，请刷新核对生产状态，勿重复提交"
        : job.stage + "失败，未发起生产切换";
    }
    job.finishedAt = Date.now();
    log(
      job.stage,
      job.result === "success" || job.result === "restored"
        ? "success"
        : "error",
    );
    console.info("生产后端", job.kind, job.target, job.result, job.stage);
  }
}
