import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Modal } from "antd";
import { ArrowDownToLine, CircleAlert, Terminal } from "lucide-react";
import { useApi } from "../shell/session";
import {
  releaseSteps,
  type LogPage,
  type ReleaseJob,
  type ReleaseLog,
  type ReleaseStep,
} from "./contracts";
import "./logs.css";

const time = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "Asia/Shanghai",
});
const level = { info: "执行", success: "通过", error: "错误" };

export function StepLogs({
  step,
  job,
  state,
  close,
}: {
  step: ReleaseStep;
  job?: ReleaseJob;
  state: string;
  close: () => void;
}) {
  const api = useApi();
  const [lines, setLines] = useState<ReleaseLog[]>([]);
  const [error, setError] = useState("");
  const [dropped, setDropped] = useState(false);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [follow, setFollow] = useState(true);
  const [complete, setComplete] = useState(false);
  const [pages, setPages] = useState<number[]>([]);
  const [older, setOlder] = useState(false);
  const archived = !!job?.archived;
  const filter = archived && errorsOnly;
  const [updatedAt, setUpdatedAt] = useState(Date.now);
  const panel = useRef<HTMLDivElement>(null);
  const started = job?.events.some((e) => e.step === step);

  useEffect(() => {
    if (!job || !started) return;
    let active = true;
    let timer: number;
    let after = 0;
    if (archived) {
      setLines([]);
      setOlder(false);
      setComplete(false);
    }
    async function poll() {
      try {
        if (archived) {
          const page = await api<{ lines: ReleaseLog[]; more: boolean }>({
            action: "releaseHistoryLogs",
            jobId: job!.id,
            step,
            before: pages.at(-1),
            errorsOnly: filter,
          });
          if (!active) return;
          setError("");
          setLines(page.lines);
          setOlder(page.more);
          setComplete(true);
          return;
        }
        const page = await api<LogPage>({
          action: "releaseLogs",
          jobId: job!.id,
          step,
          after,
        });
        if (!active) return;
        setError("");
        setUpdatedAt(Date.now());
        if (page.lines.length) {
          after = page.lines.at(-1)!.seq;
          setLines((prev) => [...prev, ...page.lines].slice(-200));
        }
        setDropped(page.dropped);
        setComplete(page.complete);
        if (!page.complete) timer = window.setTimeout(poll, 1000);
      } catch (e) {
        if (!active) return;
        setError((e as Error).message);
        if (e instanceof TypeError) timer = window.setTimeout(poll, 3000);
      }
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [job?.id, step, started, archived, filter, pages]);

  useLayoutEffect(() => {
    if (follow && panel.current)
      panel.current.scrollTop = panel.current.scrollHeight;
  }, [lines, follow, errorsOnly]);
  const visible = errorsOnly
    ? lines.filter((line) => line.level === "error")
    : lines;
  const last = lines.at(-1);
  const silentSeconds = last ? Math.floor((updatedAt - last.at) / 1000) : 0;
  const empty = !job
    ? "本机没有这次任务的分步日志。新任务执行后可在这里查看。"
    : !started
      ? job.result
        ? "该节点未执行。"
        : "等待该节点开始。"
      : errorsOnly
        ? "暂无错误日志。"
        : complete
          ? "该节点没有已保存的日志。"
          : "正在读取日志…";
  return (
    <Modal
      open
      onCancel={close}
      footer={null}
      width={740}
      title={releaseSteps[step][0] + " · 执行日志"}
    >
      <div className="step-logs">
        <div className="log-toolbar">
          <strong>
            <Terminal size={16} />
            {state}
          </strong>
          <Button
            size="small"
            icon={<CircleAlert size={14} />}
            aria-pressed={errorsOnly}
            type={errorsOnly ? "primary" : "default"}
            onClick={() => {
              if (archived) setPages([]);
              setErrorsOnly(!errorsOnly);
            }}
          >
            仅看错误
          </Button>
          {archived ? (
            <>
              <Button
                size="small"
                disabled={!older}
                onClick={() => setPages((p) => [...p, lines[0].seq])}
              >
                更早日志
              </Button>
              <Button
                size="small"
                disabled={!pages.length}
                onClick={() => setPages((p) => p.slice(0, -1))}
              >
                更新日志
              </Button>
            </>
          ) : (
            <Button
              size="small"
              icon={<ArrowDownToLine size={14} />}
              aria-pressed={follow}
              onClick={() => setFollow(!follow)}
            >
              {follow ? "暂停跟随" : "跟随最新"}
            </Button>
          )}
        </div>
        <div
          className="log-console"
          role="log"
          aria-label="节点日志"
          tabIndex={0}
          ref={panel}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.scrollHeight - el.scrollTop - el.clientHeight > 24)
              setFollow(false);
          }}
        >
          {dropped && (
            <p>实时窗口显示最近 200 条，完整日志可在历史记录中查看</p>
          )}
          {error && <p role="alert">{error}</p>}
          {!visible.length && !error && <p>{empty}</p>}
          {visible.map((line) => (
            <div key={line.seq} className="log-line" data-level={line.level}>
              <time>{time.format(line.at)}</time>
              <span>{level[line.level]}</span>
              <span>{line.message}</span>
            </div>
          ))}
        </div>
        <small>
          {last ? "最后输出 " + time.format(last.at) + " · " : ""}
          {archived
            ? "本机历史记录"
            : complete
              ? "本步日志已结束"
              : started && !error
                ? silentSeconds >= 5
                  ? `已 ${silentSeconds} 秒没有新输出，仍在监听`
                  : "每秒更新"
                : "仅显示本机任务记录"}
          {" · 北京时间"}
        </small>
      </div>
    </Modal>
  );
}
