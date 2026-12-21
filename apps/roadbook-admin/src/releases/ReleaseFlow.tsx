import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowUpFromLine,
  Box,
  Check,
  CircleHelp,
  ClipboardCheck,
  FlaskConical,
  GitCompareArrows,
  LoaderCircle,
  RotateCcw,
  Server,
  X,
} from "lucide-react";
import {
  releaseSteps,
  type Production,
  type ReleaseJob,
  type ReleaseStep,
} from "./contracts";
import "./flow.css";
import { StepLogs } from "./StepLogs";

const icons = {
  review: GitCompareArrows,
  types: ClipboardCheck,
  tests: FlaskConical,
  build: Box,
  upload: ArrowUpFromLine,
  switch: Server,
  probe: Activity,
  restore: RotateCcw,
};
const colors = {
  pending: "#c8d3d8",
  running: "#087467",
  done: "#008574",
  failed: "#cf3931",
  unknown: "#ae6510",
  restored: "#ae6510",
};
type State = keyof typeof colors;
const states = {
  pending: "待执行",
  running: "进行中",
  done: "已完成",
  failed: "失败",
  unknown: "待核实",
  restored: "已恢复",
};
const results = {
  success: "成功",
  restored: "已自动恢复",
  aborted: "已中止",
  failed: "失败",
  unknown: "结果未知",
};

function duration(ms: number) {
  if (ms < 1000) return "<1 秒";
  const seconds = Math.floor(ms / 1000);
  return seconds >= 60
    ? Math.floor(seconds / 60) + "分" + (seconds % 60) + "秒"
    : seconds + " 秒";
}

export function flowNodes(job?: ReleaseJob, last?: Production["last"]) {
  const events = job?.events ?? [];
  const kind = job?.kind ?? last?.kind ?? "publish";
  const steps: ReleaseStep[] =
    kind === "publish"
      ? ["review", "types", "tests", "build", "upload", "switch", "probe"]
      : ["review", "switch", "probe"];
  const restoring = events.some((e) => e.step === "restore");
  if (restoring) {
    if (!events.some((e) => e.step === "probe")) steps.pop();
    steps.push("restore");
  }
  return steps.map((step) => {
    const index = events.findIndex((e) => e.step === step);
    const next = events[index + 1];
    let state: State = "pending";
    if (!job) {
      // 旧记录只含最终结果，不推算单步耗时和失败位置。
      if (last?.result === "success") state = "done";
      else if (last) state = "unknown";
    } else if (index >= 0) {
      if (next) state = next.step === "restore" ? "failed" : "done";
      else if (!job.result) state = "running";
      else if (job.result === "unknown") state = "unknown";
      else if (job.result === "success") state = "done";
      else if (job.result === "restored" && step === "restore")
        state = "restored";
      else state = "failed";
    }
    return {
      step,
      state,
      start: events[index]?.at,
      end: next?.at ?? job?.finishedAt ?? job?.observedAt,
    };
  });
}

// 节点文本使用可访问的 HTML。按节点实际位置绘制箭头与状态圆环，支持窄屏纵向切换。
function FlowCanvas({ signature }: { signature: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    const parent = canvas.parentElement!;
    const draw = () => {
      const bounds = parent.getBoundingClientRect();
      const scale = window.devicePixelRatio || 1;
      canvas.width = Math.round(bounds.width * scale);
      canvas.height = Math.round(bounds.height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(scale, scale);
      const points = Array.from(
        parent.querySelectorAll<HTMLElement>(".flow-icon"),
        (el) => {
          const rect = el.getBoundingClientRect();
          return {
            x: rect.left - bounds.left + rect.width / 2,
            y: rect.top - bounds.top + rect.height / 2,
            r: rect.width / 2,
            state: el.dataset.state as State,
          };
        },
      );
      points.forEach(({ x, y, r, state }, i) => {
        const ink = colors[state];
        const previous = points[i - 1];
        if (previous) {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(Math.atan2(y - previous.y, x - previous.x));
          ctx.strokeStyle = ink;
          ctx.lineWidth = 1.6;
          if (state === "pending" || state === "unknown")
            ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(
            -Math.hypot(y - previous.y, x - previous.x) + previous.r + 4,
            0,
          );
          ctx.lineTo(-r - 5, 0);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(-r - 10, -4);
          ctx.lineTo(-r - 5, 0);
          ctx.lineTo(-r - 10, 4);
          ctx.stroke();
          ctx.restore();
        }
        ctx.beginPath();
        ctx.arc(x, y, r, 0, 2 * Math.PI);
        ctx.strokeStyle = ink;
        ctx.lineWidth = state === "running" ? 3 : 1.5;
        ctx.fillStyle =
          state === "running" ? ink : state === "pending" ? "#fff" : ink + "11";
        ctx.fill();
        ctx.stroke();
      });
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [signature]);
  return <canvas ref={ref} aria-hidden="true" />;
}

export function ReleaseFlow({
  job,
  last,
  switching,
}: {
  job?: ReleaseJob;
  last?: Production["last"];
  switching?: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  const [selected, select] = useState<ReleaseStep>();
  const running = !!job && !job.result;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const nodes = flowNodes(job, last);
  const detail = nodes.find((n) => n.step === selected);
  const kind = (job?.kind ?? last?.kind) === "rollback" ? "回滚" : "发布";
  const target = job?.target ?? last?.target;
  const result =
    job?.result ??
    (!job && last?.result !== "running" ? last?.result : undefined);
  const status = result
    ? results[result]
    : running || switching
      ? "进行中"
      : last
        ? "结果未知"
        : "待发布";
  const current = nodes.findIndex((n) => n.state === "running");
  const start = job?.events[0]?.at;
  return (
    <section className="surface release-flow" aria-label={kind + "流程"}>
      <div className="flow-header">
        <h2>
          {!job && last && !switching ? "最近一次" : ""}
          {kind}流程
        </h2>
        <span className="flow-badge" data-result={result}>
          {status}
        </span>
        <span className="flow-hint">点击节点查看日志</span>
        {target && (
          <code title={target}>
            {target.replace(/^sha256:/, "").slice(0, 12)}
          </code>
        )}
        {start && (
          <small>
            {job?.archived && !job.finishedAt ? "记录时长" : "总耗时"}{" "}
            {duration((job?.finishedAt ?? job?.observedAt ?? now) - start)}
          </small>
        )}
      </div>
      <div className="flow-track">
        <FlowCanvas signature={nodes.map((n) => n.step + n.state).join(",")} />
        <ol>
          {nodes.map(({ step, state, start, end }) => {
            const Icon =
              state === "done"
                ? Check
                : state === "running"
                  ? LoaderCircle
                  : state === "failed"
                    ? X
                    : state === "unknown"
                      ? CircleHelp
                      : icons[step];
            return (
              <li
                key={step}
                data-step={step}
                data-state={state}
                aria-current={state === "running" ? "step" : undefined}
              >
                <button
                  type="button"
                  aria-haspopup="dialog"
                  title="查看执行日志"
                  aria-label={releaseSteps[step][0] + " · 查看日志"}
                  onClick={() => select(step)}
                >
                  <span className="flow-icon" data-state={state}>
                    <Icon size={19} aria-hidden="true" />
                  </span>
                  <strong>{releaseSteps[step][0]}</strong>
                  <small>
                    {state === "pending" && job?.result
                      ? "未执行"
                      : states[state]}
                    {start && <> · {duration((end ?? now) - start)}</>}
                  </small>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      {detail && (
        <StepLogs
          key={detail.step + job?.id}
          step={detail.step}
          job={job}
          state={
            detail.state === "pending" && job?.result
              ? "未执行"
              : states[detail.state]
          }
          close={() => select(undefined)}
        />
      )}
      <div className="flow-note" role="status">
        {current >= 0 && (
          <b>
            第 {current + 1} / {nodes.length} 步
          </b>
        )}
        {job?.stage ??
          (last
            ? "服务器保留了最终记录，本机没有该次任务的分步耗时。"
            : "确认发布后，这里会实时显示各步进度和耗时。")}
      </div>
    </section>
  );
}
