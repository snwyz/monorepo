import { useEffect, useState } from "react";
import { Alert, Button, Modal, Table, Tag } from "antd";
import { time, useApi } from "../shell/session";
import type {
  ArchivedJob,
  HistoryCursor,
  HistoryPage,
  ReleaseJob,
} from "./contracts";
import { ReleaseFlow } from "./ReleaseFlow";
import { ReleaseVersion } from "./ReleaseVersion";

const labels = {
  success: "成功",
  failed: "失败",
  aborted: "已中止",
  restored: "已恢复原版本",
  unknown: "结果未知",
};
const colors = {
  success: "success",
  failed: "error",
  aborted: "error",
  restored: "warning",
  unknown: "warning",
};

export function ReleaseHistory({ job }: { job?: ReleaseJob }) {
  const api = useApi();
  const [page, setPage] = useState<HistoryPage & { cursors: HistoryCursor[] }>();
  const [cursors, setCursors] = useState<HistoryCursor[]>([]);
  const [error, setError] = useState("");
  const [selected, select] = useState<ArchivedJob>();
  const [revision, reload] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    setCursors((current) => (current.length ? [] : current));
  }, [job?.id, job?.result]);
  useEffect(() => {
    let active = true;
    let timer: number;
    async function load() {
      try {
        const data = await api<HistoryPage>({
          action: "releaseHistory",
          cursor: cursors.at(-1),
        });
        if (!active) return;
        setPage({ ...data, cursors });
        setError("");
        if (data.pending || (job && !job.result))
          timer = window.setTimeout(load, 3000);
      } catch (e) {
        if (active) {
          setError((e as Error).message);
          timer = window.setTimeout(load, 10000);
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    setLoading(true);
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [job?.id, job?.result, revision, cursors]);
  return (
    <section className="surface release-panel release-history" aria-labelledby="release-history">
      <div className="between">
        <h2 id="release-history">发布与回滚记录</h2>
        <Button
          size="small"
          loading={loading}
          onClick={() => reload((v) => v + 1)}
        >
          刷新记录
        </Button>
      </div>
      {error && (
        <Alert
          type="warning"
          showIcon
          title={error + "。未写入的日志会在本机重试，请勿关闭 Admin。"}
        />
      )}
      {!error && !!page?.pending && (
        <small>正在保存本机记录，请保持 Admin 运行。</small>
      )}
      <Table<ArchivedJob>
        rowKey="id"
        dataSource={page?.items}
        size="middle"
        tableLayout="fixed"
        scroll={{ x: 850 }}
        loading={loading}
        pagination={false}
        locale={{
          emptyText: error
            ? "记录加载失败"
            : "暂无记录。确认发布或回滚后，任务和节点日志会保存在本机。",
        }}
        columns={[
          {
            title: "开始时间",
            width: 176,
            render: (_, item) => time(new Date(item.events[0].at).toISOString()),
          },
          {
            title: "类型",
            width: 80,
            render: (_, item) => (item.kind === "publish" ? "发布" : "回滚"),
          },
          {
            title: "原镜像",
            render: (_, item) => <ReleaseVersion id={item.source} />,
          },
          {
            title: "目标提交 / 镜像",
            render: (_, item) => <ReleaseVersion id={item.target} />,
          },
          {
            title: "执行结果",
            width: 136,
            render: (_, { result }) => (
              <Tag color={result ? colors[result] : "processing"}>
                {result ? labels[result] : "执行中"}
              </Tag>
            ),
          },
          {
            title: "操作",
            width: 132,
            align: "center",
            fixed: "right",
            render: (_, item) => (
              <Button type="link" disabled={!item.result} onClick={() => select(item)}>
                查看流程与日志
              </Button>
            ),
          },
        ]}
      />
      {page && (!!page.cursors.length || page.next) && (
        <div className="history-pagination" role="navigation" aria-label="发布与回滚记录分页">
          <Button
            size="small"
            disabled={loading || !page.cursors.length}
            onClick={() => setCursors(page.cursors.slice(0, -1))}
          >
            上一页
          </Button>
          <small aria-live="polite">第 {page.cursors.length + 1} 页</small>
          <Button
            size="small"
            disabled={loading || !page.next}
            onClick={() => page.next && setCursors([...page.cursors, page.next])}
          >
            下一页
          </Button>
        </div>
      )}
      {selected && (
        <Modal
          open
          width={1080}
          title="历史任务详情"
          footer={null}
          onCancel={() => select(undefined)}
        >
          <div className="history-detail">
            <small>
              任务 ID {selected.id} · 开始于{" "}
              {time(new Date(selected.events[0].at).toISOString())}
            </small>
            <p>
              原镜像 <code>{selected.source || "无"}</code>
            </p>
            <p>
              {selected.kind === "publish" ? "目标提交" : "目标镜像"}{" "}
              <code>{selected.target}</code>
            </p>
            <ReleaseFlow job={selected} />
          </div>
        </Modal>
      )}
    </section>
  );
}
