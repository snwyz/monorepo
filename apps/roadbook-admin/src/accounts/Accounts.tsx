import { useEffect, useState } from "react";
import { Button, Drawer, Input, Select, Table, Tag, Alert } from "antd";
import { ChevronRight, Eye, EyeOff, Route, Link2 } from "lucide-react";
import { statuses, type Contact, type User, type Page, type Status } from "../contracts";
import { time, useApi, useQuery, type Navigate } from "../shell/session";
import { Identifier, Problem, State, Save, Title, useList } from "../shell/common";

function ContactList({ contacts }: { contacts: Contact[] }) {
  return (
    <>
      {contacts.map((c, i) => (
        <div className="contact" key={i}>
          <Tag bordered={false}>{c.source === "google" ? "Google" : "邮箱"}</Tag>
          <span>{c.address}</span>
        </div>
      ))}
    </>
  );
}
function Profile({ user, navigate, saved }: { user: User; navigate: Navigate; saved: () => void }) {
  const api = useApi();
  const [clear, set] = useState<Contact[]>();
  const [error, fail] = useState("");
  const [name, rename] = useState(user.name);
  const [status, change] = useState<Status>(user.status);
  const editable = ["active", "suspended"].includes(status) && user.name !== "（昵称含邮箱）";
  useEffect(() => {
    if (clear) {
      const t = setTimeout(() => set(undefined), 30000);
      return () => clearTimeout(t);
    }
  }, [clear]);
  async function reveal() {
    if (clear) return set(undefined);
    try {
      set(await api<Contact[]>({ action: "reveal", id: user.id }));
    } catch (e) {
      fail((e as Error).message);
    }
  }
  return (
    <div className="detail">
      <div className="between">
        <h2>{user.name}</h2>
        <State value={statuses[user.status]} />
      </div>
      <div className="detail-reference">
        用户 ID　
        <Identifier id={user.id} />
      </div>
      <div className="between">
        <h3>登录身份</h3>
        <Button size="small" icon={clear ? <EyeOff size={14} /> : <Eye size={14} />} onClick={reveal}>
          {clear ? "隐藏邮箱" : "查看完整邮箱"}
        </Button>
      </div>
      <ContactList contacts={clear ?? user.contacts} />
      {error && <Alert type="error" title={error} />}
      {clear && <small>30 秒后自动隐藏。仅显示已保存且能通过校验的地址。</small>}
      <dl>
        <dt>注册时间</dt>
        <dd>{time(user.created)}</dd>
        <dt>最近登录</dt>
        <dd>{time(user.last)}</dd>
        <dt>有效会话</dt>
        <dd>{user.sessions}</dd>
      </dl>
      <div className="inline account-links">
        <Button icon={<Route size={16} />} onClick={() => navigate("plans", user.id)}>
          关联路线 {user.plans}
        </Button>
        <Button icon={<Link2 size={16} />} onClick={() => navigate("shares", user.id)}>
          关联分享 {user.shares}
        </Button>
      </div>
      <hr />
      <h3>编辑账号</h3>
      {editable ? (
        <>
          <label>
            昵称
            <Input maxLength={100} value={name} onChange={(e) => rename(e.target.value)} />
          </label>
          <label>
            账号状态
            <Select
              value={status}
              onChange={change}
              options={[
                { value: "active", label: "正常" },
                { value: "suspended", label: "已停用" },
              ]}
            />
          </label>
          {status === "suspended" && user.status !== "suspended" && (
            <Alert type="warning" title="停用后撤销现有会话，已有分享将暂时无法访问。" />
          )}
          <Save
            edit={{ entity: "user", id: user.id, stamp: user.stamp, values: { name, status } }}
            saved={saved}
          />
        </>
      ) : (
        <Alert title="此记录不可编辑" />
      )}
    </div>
  );
}

export default function Accounts({ navigate }: { navigate: Navigate }) {
  const list = useList("users");
  const { data, error, loading, refresh } = useQuery<Page<User>>(list.params);
  const [user, open] = useState<User>();
  return (
    <>
      <Title name="用户管理" description="查看登录身份、会话和关联的云端数据" refresh={refresh} />
      <section className="surface directory">
        {list.toolbar("搜索昵称、完整邮箱或用户 ID", data?.total)}
        {data?.googleEnabled === false && (
          <Alert type="info" showIcon title="尚未启用 Google 邮箱补存，未保存的地址无法通过邮箱检索。" />
        )}
        {error ? (
          <Problem error={error} retry={refresh} />
        ) : (
          <Table<User>
            rowKey="id"
            dataSource={data?.rows}
            loading={loading}
            pagination={false}
            tableLayout="fixed"
            scroll={{ x: 988 }}
            columns={[
              {
                title: "用户",
                render: (_, u) => (
                  <>
                    <b className="record-name" title={u.name}>{u.name}</b>
                    <Identifier id={u.id} />
                  </>
                ),
              },
              { title: "登录身份", width: 226, render: (_, u) => <ContactList contacts={u.contacts} /> },
              { title: "状态", width: 88, render: (_, u) => <State value={statuses[u.status]} /> },
              { title: "有效会话", dataIndex: "sessions", width: 84, align: "center" },
              { title: "云端路线", dataIndex: "plans", width: 84, align: "center" },
              { title: "注册时间", width: 144, render: (_, u) => time(u.created) },
              { title: "最近登录", width: 144, render: (_, u) => time(u.last) },
              {
                title: "操作",
                width: 78,
                align: "center",
                fixed: "right",
                render: (_, u) => (
                  <Button type="link" onClick={() => open(u)}>
                    详情 <ChevronRight size={15} aria-hidden />
                  </Button>
                ),
              },
            ]}
          />
        )}
        {list.footer(data?.total)}
      </section>
      <Drawer size={480} open={!!user} title="用户详情" onClose={() => open(undefined)}>
        {user && (
          <Profile
            key={user.id}
            user={user}
            navigate={navigate}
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
