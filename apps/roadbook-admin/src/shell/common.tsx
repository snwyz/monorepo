import { App, Alert, Button, Input, Modal, Pagination, Result, Spin, Tag, Typography } from "antd";
import { RefreshCw, Search } from "lucide-react";
import { useContext, useState, type ReactNode } from "react";
import { SessionContext, useApi, short } from "./session";
import { pageSize, type Edit, type Preview } from "../contracts";

export function Title({
  name,
  description,
  refresh,
  extra,
}: {
  name: string;
  description?: string;
  refresh: () => void;
  extra?: ReactNode;
}) {
  return (
    <header className="heading">
      <div>
        <h1>{name}</h1>
        {description && <p>{description}</p>}
      </div>
      <div className="inline heading-actions">
        {extra}
        <button className="refresh" onClick={refresh}>
          <RefreshCw size={16} aria-hidden="true" />
          刷新
        </button>
      </div>
    </header>
  );
}
export function Problem({ error, retry }: { error?: string; retry: () => void }) {
  return error ? (
    <Result
      status="warning"
      title="读取失败"
      subTitle={error}
      extra={<Button onClick={retry}>重试</Button>}
    />
  ) : (
    <div className="loading">
      <Spin />
    </div>
  );
}
export function Identifier({ id }: { id: string }) {
  return (
    <Typography.Text className="uuid" title={id} copyable={{ text: id, tooltips: ["复制完整 ID", "已复制"] }}>
      {short(id)}
    </Typography.Text>
  );
}
export function State({ value }: { value: string }) {
  return (
    <Tag
      bordered={false}
      color={
        ["正常", "有效", "已保存"].includes(value)
          ? "success"
          : value === "已停用"
            ? "error"
            : "default"
      }
    >
      {value}
    </Tag>
  );
}
export function useList(action: string, owner?: string) {
  const [search, apply] = useState("");
  const [page, setPage] = useState(1);
  const [value, change] = useState("");
  const toolbar = (placeholder: string, total?: number) => (
    <div className="toolbar">
      <Input.Search
        aria-label={placeholder}
        placeholder={placeholder}
        prefix={<Search size={16} color="var(--muted)" aria-hidden="true" />}
        enterButton="查询"
        allowClear
        value={value}
        onChange={(e) => change(e.target.value)}
        onSearch={(v) => {
          apply(v.trim());
          setPage(1);
        }}
      />
      <span>共 {total ?? "—"} 条</span>
    </div>
  );
  const footer = (total = 0) => (
    <Pagination
      className="pagination"
      size="small"
      current={page}
      total={total}
      pageSize={pageSize}
      showSizeChanger={false}
      onChange={setPage}
      hideOnSinglePage
    />
  );
  return { params: { action, page, search, owner }, toolbar, footer };
}
export function Save({
  edit,
  saved,
  disabled = false,
}: {
  edit: Edit;
  saved: () => void;
  disabled?: boolean;
}) {
  const api = useApi();
  const revoke = edit.entity === "device";
  const production = useContext(SessionContext).environment === "production";
  const [preview, set] = useState<Preview>();
  const [busy, loading] = useState(false);
  const [phrase, change] = useState("");
  const { message } = App.useApp();
  async function submit() {
    loading(true);
    try {
      if (preview) {
        await api({ action: "commit", ticket: preview.ticket, confirmation: phrase });
        message.success(revoke ? "已撤销该设备的登录会话" : "变更已保存");
        set(undefined);
        saved();
      } else {
        change("");
        set(await api<Preview>({ action: "preview", edit }));
      }
    } catch (e) {
      message.error((e as Error).message);
      set(undefined);
    } finally {
      loading(false);
    }
  }
  return (
    <>
      <Button type={revoke ? "default" : "primary"} danger={production || revoke} loading={busy} onClick={submit} disabled={disabled}>
        {revoke ? "强制下线" : "预览变更"}
      </Button>
      <Modal
        title={(production ? "生产环境" : "本地开发") + " · 确认变更"}
        open={!!preview}
        okText={revoke ? "确认下线" : production ? "保存到生产环境" : "确认保存"}
        cancelText="取消"
        confirmLoading={busy}
        okButtonProps={{ danger: production || revoke, disabled: production && phrase !== "确认生产" }}
        onCancel={() => !busy && set(undefined)}
        onOk={submit}
      >
        <p className="muted">记录 {edit.id} · 确认有效期 60 秒</p>
        <div className="diff">
          {preview?.changes.map((c) => (
            <div key={c.field}>
              <b>{c.field}</b>
              <del>{c.before}</del>
              <strong>{c.after}</strong>
            </div>
          ))}
        </div>
        {production && (
          <>
            <Alert type="warning" showIcon title="此操作将直接修改生产数据" />
            <Input
              value={phrase}
              onChange={(e) => change(e.target.value)}
              placeholder="请输入「确认生产」"
              style={{ marginTop: 12 }}
            />
          </>
        )}
      </Modal>
    </>
  );
}
