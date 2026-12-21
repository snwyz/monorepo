import { useState } from "react";
import { Alert, Button, Drawer, Input, Select, Table, Tabs, Tag } from "antd";
import { ChevronRight } from "lucide-react";
import {
  strategies,
  modes,
  type DraftPoint,
  type Page,
  type Plan,
  type PlanDetail,
  type Revision,
} from "../contracts";
import { time, useQuery, type Navigate } from "../shell/session";
import { Title, Identifier, Problem, Save, State, useList } from "../shell/common";
import { PointEditor } from "./PointEditor";

function Snapshot({ id, version }: { id: string; version: number }) {
  const { data, error, refresh } = useQuery<PlanDetail>({ action: "history", id, version });
  if (!data) return <Problem error={error} retry={refresh} />;
  return (
    <>
      <h3>
        {data.name ?? "删除记录"} · V{version}
      </h3>
      <p>
        {strategies[data.strategy]} {data.provider} {data.scope === "round-trip" ? "往返" : "单程"}
      </p>
      {data.points.map((p, i) => (
        <div className="point" key={p.id}>
          <b>
            {i + 1}. {p.name}
          </b>
          <small>
            {p.address} · {p.longitude}, {p.latitude} · {modes[p.mode]}
          </small>
        </div>
      ))}
    </>
  );
}

function History({ plan }: { plan: PlanDetail }) {
  const [before, set] = useState<number[]>([]);
  const [snapshot, show] = useState<number>();
  const { data, error, refresh } = useQuery<PlanDetail>(
    { action: "plan", id: plan.id, version: before.at(-1) ?? 0 },
    before.length > 0,
  );
  const rows = before.length ? data?.revisions : plan.revisions;
  const turn = (next: number[]) => {
    show(undefined);
    set(next);
  };
  if (!rows) return <Problem error={error} retry={refresh} />;
  return (
    <div className="route-history">
      <Table<Revision>
        dataSource={rows}
        rowKey="version"
        pagination={false}
        size="small"
        scroll={{ x: 360 }}
        columns={[
          { title: "版本", render: (_, r) => "V" + r.version },
          {
            title: "变更来源",
            render: (_, r) =>
              (({ user: "保存", fork: "复制", restore: "恢复", deletion: "删除" }) as Record<string, string>)[
                r.source
              ],
          },
          { title: "保存时间", render: (_, r) => time(r.created) },
          {
            title: "内容",
            width: 64,
            fixed: "right",
            align: "center",
            render: (_, r) =>
              r.source === "deletion" ? (
                "—"
              ) : (
                <Button type="link" onClick={() => show(r.version)}>
                  查看
                </Button>
              ),
          },
        ]}
      />
      <div className="inline pagination">
        <Button disabled={!before.length} onClick={() => turn(before.slice(0, -1))}>
          上一页
        </Button>
        <Button
          disabled={!rows.length || rows.at(-1)!.version <= 1}
          onClick={() => turn([...before, rows.at(-1)!.version])}
        >
          下一页
        </Button>
      </div>
      {snapshot && <Snapshot key={snapshot} id={plan.id} version={snapshot} />}
    </div>
  );
}
function Editor({ plan, saved }: { plan: PlanDetail; saved: () => void }) {
  const [name, rename] = useState(plan.name);
  const [strategy, choose] = useState(plan.strategy);
  const [points, change] = useState<DraftPoint[]>(plan.points);
  const invalid = points.some(
    (p) =>
      p.latitude === null ||
      p.longitude === null ||
      !p.name.trim() ||
      !Number.isFinite(p.latitude) ||
      Math.abs(p.latitude) > 90 ||
      !Number.isFinite(p.longitude) ||
      Math.abs(p.longitude) > 180,
  );
  return (
    <div className="detail">
      <div className="between">
        <h2>
          {plan.name} · V{plan.version}
        </h2>
        <Tag>{plan.forked ? "分享复制" : "原创"}</Tag>
      </div>
      <span className="detail-reference">
        所属用户　{plan.ownerName}　<Identifier id={plan.owner} />
      </span>
      {plan.deleted ? (
        <Alert title={"路线已于 " + time(plan.deleted) + " 删除，可查看历史版本"} />
      ) : (
        <>
          <div className="between">
            <span className="muted">
              {plan.provider === "amap" ? "高德地图" : "腾讯地图"} ·{" "}
              {plan.scope === "round-trip" ? "往返" : "单程"}
            </span>
            <Save
              edit={{ entity: "plan", id: plan.id, stamp: plan.stamp, values: { name, strategy, points } }}
              saved={saved}
              disabled={invalid || !name.trim()}
            />
          </div>
          <label>
            路线名称
            <Input maxLength={200} value={name} onChange={(e) => rename(e.target.value)} />
          </label>
          <label>
            规划策略
            <Select
              value={strategy}
              onChange={choose}
              options={Object.entries(strategies).map(([value, label]) => ({ label, value }))}
            />
          </label>
          <PointEditor points={points} change={change} round={plan.scope === "round-trip"} />
          {invalid && <Alert type="warning" title="请填写地点名称和有效经纬度。" />}
        </>
      )}
    </div>
  );
}

function Detail({ id, saved }: { id: string; saved: () => void }) {
  const { data, error, refresh } = useQuery<PlanDetail>({ action: "plan", id });
  return data ? (
    <Tabs
      items={[
        { key: "edit", label: "路线详情", children: <Editor plan={data} saved={saved} /> },
        { key: "history", label: "历史版本", children: <History plan={data} /> },
      ]}
    />
  ) : (
    <Problem error={error} retry={refresh} />
  );
}

export default function Plans({ navigate, owner }: { navigate: Navigate; owner?: string }) {
  const list = useList("plans", owner);
  const { data, loading, error, refresh } = useQuery<Page<Plan>>(list.params);
  const [id, open] = useState<string>();
  return (
    <>
      <Title name="路线管理" description="查看控制点和历史版本，编辑后将生成新的路线版本" refresh={refresh} />
      <section className="surface directory">
        {list.toolbar("搜索路线名称、昵称或 ID", data?.total)}
        {owner && (
          <Tag className="owner-filter" closable onClose={() => navigate("plans")}>
            <span>用户 {owner}</span>
          </Tag>
        )}
        {error ? (
          <Problem error={error} retry={refresh} />
        ) : (
          <Table<Plan>
            rowKey="id"
            loading={loading}
            pagination={false}
            dataSource={data?.rows}
            tableLayout="fixed"
            scroll={{ x: 920 }}
            columns={[
              {
                title: "路线名称",
                render: (_, p) => (
                  <>
                    <b className="record-name" title={p.name}>{p.name}</b>
                    <Identifier id={p.id} />
                  </>
                ),
              },
              { title: "所属用户", dataIndex: "ownerName" },
              { title: "控制点", dataIndex: "count", width: 82, align: "center" },
              { title: "版本", width: 74, render: (_, p) => "V" + p.version },
              { title: "来源", width: 96, render: (_, p) => (p.forked ? "分享复制" : "原创") },
              {
                title: "状态",
                width: 88,
                render: (_, p) => <State value={p.deleted ? "已删除" : "已保存"} />,
              },
              { title: "更新时间", width: 148, render: (_, p) => time(p.updated) },
              {
                title: "操作",
                width: 78,
                align: "center",
                fixed: "right",
                render: (_, p) => (
                  <Button type="link" onClick={() => open(p.id)}>
                    详情 <ChevronRight size={15} aria-hidden />
                  </Button>
                ),
              },
            ]}
          />
        )}
        {list.footer(data?.total)}
      </section>
      <Drawer size={650} title="路线管理" open={!!id} onClose={() => open(undefined)}>
        {id && (
          <Detail
            key={id}
            id={id}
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
