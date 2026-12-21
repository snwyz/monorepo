import { useContext, useEffect, useState } from "react";
import { Alert, Button, Modal, Spin, Tag } from "antd";
import { ArrowUpCircle, RefreshCw } from "lucide-react";
import { SessionContext, time, useApi } from "../shell/session";
import type { Kind, ReleaseJob, ReleasePlan, ReleaseStatus } from "./contracts";
import { ReleaseFlow } from "./ReleaseFlow";
import { ReleaseHistory } from "./ReleaseHistory";
import { ReleaseVersion } from "./ReleaseVersion";
import { RollbackVersions } from "./RollbackVersions";
import "./releases.css";

type Status = ReleaseStatus & { job?: ReleaseJob };
type Draft = { plan: ReleasePlan; ticket: string };
const health: Record<string, string> = {
  healthy: "健康",
  unhealthy: "异常",
  starting: "启动中",
  stopped: "已停止",
  missing: "无容器",
};
const outcomes = {
  success: "成功",
  running: "执行中，等待结果",
  restored: "已自动恢复",
  failed: "失败，需人工检查",
};
const label = (kind: Kind) => (kind === "publish" ? "发布" : "回滚");

export default function Releases({
  onProduction,
}: {
  onProduction: () => void;
}) {
  const { environment } = useContext(SessionContext);
  return (
    <>
      <div className="heading">
        <div>
          <h1>后端发布</h1>
          <p>
            {environment === "production"
              ? "上海生产服务器 · 仅切换 Backend 容器"
              : "只读查看线上版本与本机记录，发布或回滚时再切换到线上生产。"}
          </p>
        </div>
      </div>
      <ReleaseWorkspace
        key={environment}
        production={environment === "production"}
        onProduction={onProduction}
      />
    </>
  );
}

function ReleaseWorkspace({
  production,
  onProduction,
}: {
  production: boolean;
  onProduction: () => void;
}) {
  const api = useApi();
  const [status, setStatus] = useState<Status>();
  const [job, setJob] = useState<ReleaseJob>();
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState("");
  const [statusError, setStatusError] = useState("");
  const [waiting, setWaiting] = useState(false);
  const busy = !!job && !job.result;

  async function perform(operation: () => Promise<void>) {
    setWaiting(true);
    setError("");
    try {
      await operation();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWaiting(false);
    }
  }
  function refresh() {
    return perform(async () => {
      // 先读本机任务。生产 SSH 暂不可用时仍能看到正在进行的发布。
      const progress = await api<{ job?: ReleaseJob }>({
        action: "releaseProgress",
      });
      setJob(progress.job);
      setStatusError("");
      try {
        const data = await api<Status>({ action: "releaseStatus" });
        setStatus(data);
        setJob(data.job);
      } catch (e) {
        setStatus(undefined);
        setStatusError((e as Error).message);
      }
    });
  }
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    if (!busy) return;
    let active = true;
    let timer: number;
    async function poll() {
      try {
        const data = await api<{ job?: ReleaseJob }>({
          action: "releaseProgress",
        });
        if (!active) return;
        setError("");
        setJob(data.job);
        if (!data.job || data.job.result) return void refresh();
        timer = window.setTimeout(poll, 1500);
      } catch {
        if (!active) return;
        setError("暂时无法取得任务进度，正在重试。");
        timer = window.setTimeout(poll, 3000);
      }
    }
    timer = window.setTimeout(poll, 1000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [busy]);

  function prepare(kind: Kind, target: string) {
    void perform(async () => {
      setDraft(
        await api<Draft>({
          action: "releasePrepare",
          kind,
          target,
          expected: status!.id,
        }),
      );
    });
  }
  function cancel() {
    if (!draft || waiting) return;
    setDraft(undefined);
    void perform(async () => {
      await api({ action: "releaseCancel", ticket: draft.ticket });
    });
  }
  function confirm() {
    if (!draft || waiting) return;
    void perform(async () => {
      setDraft(undefined);
      const response = await api<{ job: ReleaseJob }>({
        action: "releaseStart",
        ticket: draft.ticket,
      });
      setJob(response.job);
    });
  }
  const healthy = status?.health === "healthy";
  const disabled = waiting || busy || status?.switching;
  const current = status?.versions.find((v) => v.image === status.image);
  return (
    <div className="releases">
      <div className="release-entry">
        <h2>生产版本{!production && " · 只读"}</h2>
        <div className="inline">
          <Button
            icon={<RefreshCw size={15} />}
            onClick={refresh}
            loading={waiting && !draft}
          >
            刷新状态
          </Button>
          {!production && (
            <Button onClick={onProduction}>切换到线上生产</Button>
          )}
        </div>
      </div>
      {error && (
        <Alert type={production ? "error" : "warning"} showIcon title={error} />
      )}
      {statusError && (
        <Alert
          type="warning"
          showIcon
          title={statusError}
          description="仍可查看本机保存的发布记录与节点日志。"
        />
      )}
      {(job || (production && status)) && (
        <ReleaseFlow
          job={job}
          last={status?.last}
          switching={status?.switching}
        />
      )}
      {!status && !error && !statusError && (
        <div className={production ? "loading" : "inline"}>
          <Spin />
          {!production && <span className="muted">正在查询线上运行版本…</span>}
        </div>
      )}
      {status && (
        <>
          {status.switching && !busy && (
            <Alert
              type="info"
              showIcon
              title="服务器正在切换后端，请稍后刷新状态。"
            />
          )}
          {!busy && !status.switching && status.last?.result === "running" && (
            <Alert
              type="warning"
              showIcon
              title="上次切换未记录最终结果，请先核对运行镜像和健康状态。"
            />
          )}
          <section className="surface release-panel">
            <div className="between">
              <h3>
                运行镜像 <ReleaseVersion id={status.image} />
              </h3>
              <Tag color={healthy ? "success" : "error"}>
                {health[status.health] ?? "未知"}
              </Tag>
            </div>
            {current?.revision && (
              <small>
                当前提交 <ReleaseVersion id={current.revision} /> ·{" "}
                {time(current.at)}
              </small>
            )}
            {status.last && (
              <small>
                最近一次{label(status.last.kind)} ·{" "}
                <ReleaseVersion id={status.last.target} /> ·{" "}
                {status.last.result === "running" && !status.switching
                  ? "结果未知"
                  : outcomes[status.last.result]}{" "}
                · {time(status.last.at)}
              </small>
            )}
            <div className="release-row">
              <div>
                <h3>
                  本机 Git 提交{" "}
                  {status.revision && <ReleaseVersion id={status.revision} />}
                </h3>
                <small>
                  {status.revision
                    ? "通过类型检查和测试后构建并上传镜像"
                    : "请提交后端相关变更，并检查本机 Git 状态"}
                </small>
              </div>
              {production && (
                <Button
                  type="primary"
                  icon={<ArrowUpCircle size={16} />}
                  disabled={disabled || !healthy || !status.revision}
                  onClick={() => prepare("publish", status.revision!)}
                >
                  发布到生产
                </Button>
              )}
            </div>
          </section>
          <RollbackVersions
            versions={status.versions.filter(
              (v) => v.image !== status.image || !healthy,
            )}
            disabled={!!disabled}
            onPrepare={
              production ? (image) => prepare("rollback", image) : undefined
            }
          />
          {production && (
            <p className="muted">
              切换可能短暂中断服务。请事先确认数据库兼容性，发布和回滚均不执行数据库迁移。
            </p>
          )}
        </>
      )}
      <ReleaseHistory job={job} />
      <Modal
        open={!!draft}
        title={draft && "确认" + label(draft.plan.kind) + "生产后端"}
        onCancel={cancel}
        onOk={confirm}
        okText={draft && "确认" + label(draft.plan.kind)}
        okButtonProps={{ danger: true, disabled: waiting }}
      >
        {draft && (
          <div className="release-confirm">
            <div>
              <h3>当前生产镜像</h3>
              <code>{draft.plan.from || "未检测到运行容器"}</code>
            </div>
            <div>
              <h3>
                {draft.plan.kind === "publish"
                  ? "待发布的 Git 提交"
                  : "回滚目标镜像"}
              </h3>
              <code>{draft.plan.target}</code>
            </div>
            <p>
              仅切换后端容器，不执行数据库迁移。服务可能短暂中断。
              {healthy
                ? "健康检查失败时将尝试恢复当前镜像。"
                : "当前服务异常，若回滚失败需人工处理。"}
            </p>
            <small>请核对以上版本。确认单 60 秒内有效，仅可使用一次。</small>
          </div>
        )}
      </Modal>
    </div>
  );
}
