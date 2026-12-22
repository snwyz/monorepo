import { useState } from "react";
import { Pagination, Skeleton, Tooltip } from "antd";
import { pageSize, type LoginDevice, type Page, type User } from "../contracts";
import { Problem, Save } from "../shell/common";
import { time, useQuery } from "../shell/session";

export function DeviceCount({ user }: { user: User }) {
  if (user.devices == null) return <Tooltip title="当前环境尚未启用设备统计">未启用</Tooltip>;
  if (!user.unknownSessions) return user.devices;
  return (
    <Tooltip title={`另有 ${user.unknownSessions} 个有效会话缺少设备标识，未计入设备数`}>
      <span tabIndex={0}>{user.devices ? user.devices + " *" : "未知"}</span>
    </Tooltip>
  );
}

function DeviceList({ userId, saved }: { userId: string; saved: () => void }) {
  const [page, setPage] = useState(1);
  const { data, error, refresh } = useQuery<Page<LoginDevice>>({ action: "devices", id: userId, page });
  if (error) return <Problem error={error} retry={refresh} />;
  if (!data) return <Skeleton active title={false} paragraph={{ rows: 2 }} />;
  return (
    <>
      {data.rows.map(device => (
        <div key={device.stamp} className="between login-device">
          <div>
            <b>{device.label}</b>
            <div>最近活跃 {time(device.lastSeen)}</div>
            <div>{device.sessions} 个有效会话</div>
          </div>
          <Save edit={{ entity: "device", id: userId, stamp: device.stamp, values: {} }} saved={saved} />
        </div>
      ))}
      {!data.rows.length && <p>当前页无登录设备，请刷新用户列表。</p>}
      <Pagination simple hideOnSinglePage current={page} pageSize={pageSize} total={data.total} onChange={setPage} />
    </>
  );
}

export function LoginDevices({ user, saved }: { user: User; saved: () => void }) {
  return (
    <section aria-label="登录设备">
      <div className="between"><h3>登录设备</h3><DeviceCount user={user} /></div>
      <p className="muted">
        {user.devices == null ? "当前环境尚未启用设备统计。" : "按浏览器标识去重。同一台设备使用不同浏览器会分别计数。最近活跃时间最多每 5 分钟更新一次。"}
        {user.unknownSessions > 0 && ` 有 ${user.unknownSessions} 个有效会话缺少设备标识，未计入设备数。重新登录后可识别新会话。`}
      </p>
      {!!user.devices && <DeviceList userId={user.id} saved={saved} />}
    </section>
  );
}
