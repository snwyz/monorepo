import { useState } from "react";
import { Alert, Button, Drawer, Input, Switch, Table, Tag } from "antd";
import { ChevronRight } from "lucide-react";
import { type Share, type Page } from "../contracts";
import { time, useQuery, type Navigate } from "../shell/session";
import { Title, Identifier, State, Save, Problem, useList } from "../shell/common";

const beijing = (date: string) => new Date(Date.parse(date) + 8 * 3600000).toISOString().slice(0, 19);
function ShareDetail({ share, saved }: { share: Share; saved: () => void }) {
  const [copy, allow] = useState(share.copy);
  const [expires, set] = useState(share.expires ? beijing(share.expires) : "");
  const timestamp = Date.parse(expires + "+08:00");
  const valid = !expires || Number.isFinite(timestamp);
  const next =
    !expires || !valid
      ? null
      : share.expires && expires === beijing(share.expires)
        ? share.expires
        : new Date(timestamp).toISOString();
  return (
    <div className="detail">
      <div className="between">
        <h2>
          {share.name} · V{share.version}
        </h2>
        <State value={share.state} />
      </div>
      <dl>
        <dt>所属用户</dt>
        <dd>
          {share.ownerName} <Identifier id={share.owner} />
        </dd>
        <dt>分享 ID</dt>
        <dd>
          <Identifier id={share.id} />
        </dd>
        <dt>路线 ID</dt>
        <dd>
          <Identifier id={share.plan} />
        </dd>
        <dt>创建时间</dt>
        <dd>{time(share.created)}</dd>
        <dt>有效期</dt>
        <dd>{share.expires ? time(share.expires) : "永久"}</dd>
        <dt>允许复制</dt>
        <dd>{share.copy ? "是" : "否"}</dd>
      </dl>
      {share.state !== "有效" ? (
        <Alert title="当前链接不可编辑" />
      ) : !share.editable ? (
        <Alert type="warning" title="当前数据库角色缺少分享编辑权限，仅能查看。" />
      ) : (
        <>
          <div className="between">
            允许他人复制路线
            <Switch aria-label="允许他人复制路线" checked={copy} onChange={allow} />
          </div>
          <label>
            有效期至（北京时间，留空为永久）
            <Input type="datetime-local" step={1} value={expires} onChange={(e) => set(e.target.value)} />
          </label>
          <Save
            disabled={!valid}
            edit={{ entity: "share", id: share.id, stamp: share.stamp, values: { copy, expires: next } }}
            saved={saved}
          />
        </>
      )}
    </div>
  );
}
export default function Shares({ navigate, owner }: { navigate: Navigate; owner?: string }) {
  const list = useList("shares", owner);
  const { data, error, loading, refresh } = useQuery<Page<Share>>(list.params);
  const [share, open] = useState<Share>();
  return (
    <>
      <Title name="分享管理" description="管理固定版本分享的复制权限与有效期" refresh={refresh} />
      <section className="surface directory">
        {list.toolbar("搜索路线名称、昵称或 ID", data?.total)}
        {owner && (
          <Tag className="owner-filter" closable onClose={() => navigate("shares")}>
            <span>用户 {owner}</span>
          </Tag>
        )}
        {error ? (
          <Problem error={error} retry={refresh} />
        ) : (
          <Table<Share>
            rowKey="id"
            loading={loading}
            pagination={false}
            dataSource={data?.rows}
            tableLayout="fixed"
            scroll={{ x: 948 }}
            columns={[
              {
                title: "分享路线",
                render: (_, s) => (
                  <>
                    <b className="record-name" title={s.name}>{s.name}</b>
                    <Identifier id={s.id} />
                  </>
                ),
              },
              { title: "所属用户", dataIndex: "ownerName" },
              { title: "版本", width: 74, render: (_, s) => "V" + s.version },
              { title: "允许复制", width: 92, align: "center", render: (_, s) => (s.copy ? "是" : "否") },
              { title: "状态", width: 88, render: (_, s) => <State value={s.state} /> },
              { title: "创建时间", width: 144, render: (_, s) => time(s.created) },
              { title: "有效期至", width: 144, render: (_, s) => (s.expires ? time(s.expires) : "永久") },
              {
                title: "操作",
                width: 78,
                align: "center",
                fixed: "right",
                render: (_, s) => (
                  <Button type="link" onClick={() => open(s)}>
                    详情 <ChevronRight size={15} aria-hidden />
                  </Button>
                ),
              },
            ]}
          />
        )}
        {list.footer(data?.total)}
      </section>
      <Drawer size={480} title="分享详情" open={!!share} onClose={() => open(undefined)}>
        {share && (
          <ShareDetail
            share={share}
            saved={() => {
              open(undefined);
              refresh();
            }}
          />
        )}
      </Drawer>
    </>
  );
}
