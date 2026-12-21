import { lazy, Suspense, useState } from "react";
import { App, Dropdown, Spin } from "antd";
import {
  ChevronDown,
  Cloud,
  PackageCheck,
  LayoutDashboard,
  Link,
  Monitor,
  Route,
  ShieldCheck,
  Users,
} from "lucide-react";
import { request, SessionContext, type Navigate, type Session, type View } from "./session";
import { SidebarTerrain } from "./SidebarTerrain";
import { OverviewPage } from "../overview/Overview";
const Accounts = lazy(() => import("../accounts/Accounts"));
const Plans = lazy(() => import("../planning/Plans"));
const Shares = lazy(() => import("../shares/Shares"));
const Releases = lazy(() => import("../releases/Releases"));
const menus = [
  { id: "overview", title: "数据概览", icon: LayoutDashboard },
  { id: "users", title: "用户管理", icon: Users },
  { id: "plans", title: "路线管理", icon: Route },
  { id: "shares", title: "分享管理", icon: Link },
  { id: "releases", title: "后端发布", icon: PackageCheck },
] as const;
function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 48 48" width="37" height="37" aria-hidden="true">
        <rect width="48" height="48" rx="13" fill="#073c38" />
        <g fill="none" strokeWidth="6" strokeLinecap="round">
          <path d="M14 12C35 7 43 22 25 25Q20 26 35 37" stroke="#74f8aa" />
          <path d="M25 25Q16 27 12 37" stroke="#42e1e8" />
        </g>
      </svg>
      <span>Roadbook</span>
    </div>
  );
}
export function Console() {
  const [session, set] = useState<Session>({ environment: "local", epoch: 0 });
  const [location, go] = useState<{ view: View; owner?: string }>({ view: "overview" });
  const { modal, message } = App.useApp();
  const navigate: Navigate = (view, owner) => go({ view, owner });
  const prod = session.environment === "production";
  function switchEnv(target: string) {
    if (session.environment === target) return;
    modal.confirm({
      title: target === "production" ? "切换到线上生产？" : "切换到本地开发？",
      content:
        "当前详情和未保存的编辑将关闭。" + (target === "production" ? "后续操作将连接线上数据库。" : ""),
      okText: "确认切换",
      okButtonProps: { danger: target === "production" },
      onOk: async () => {
        try {
          const next = await request<Session>({ ...session, action: "switch", target });
          set(next);
          navigate(location.view === "releases" ? "releases" : "overview");
        } catch (e) {
          message.error((e as Error).message);
        }
      },
    });
  }
  return (
    <SessionContext.Provider value={session}>
      <div className={"layout " + (prod ? "prod" : "")}>
        <aside>
          <Brand />
          <div className="nav-title">管理后台</div>
          <nav aria-label="管理后台">
            {menus.map(({ id, title, icon: Icon }) => (
              <button
                key={id}
                aria-current={location.view === id ? "page" : undefined}
                onClick={() => navigate(id)}
              >
                <Icon size={20} aria-hidden="true" />
                {title}
              </button>
            ))}
          </nav>
          <SidebarTerrain />
          <div className="local">
            <ShieldCheck size={23} aria-hidden="true" />
            <div>
              本机管理服务<small>{window.location.host}</small>
            </div>
          </div>
        </aside>
        <div className="workspace">
          {prod && <div className="warning" role="alert">线上生产环境 · 修改会直接影响真实账号和路线</div>}
          <div className="workspace-content">
            <Dropdown
              trigger={["click"]}
              menu={{
                selectedKeys: [session.environment],
                items: [
                  { key: "local", label: "本地开发", icon: <Monitor size={15} /> },
                  { key: "production", label: "线上生产", icon: <Cloud size={15} /> },
                ],
                onClick: ({ key }) => switchEnv(key),
              }}
            >
              <button className="environment" aria-haspopup="menu">
                {prod ? "线上生产" : "本地开发"}
                <ChevronDown size={17} aria-hidden="true" />
              </button>
            </Dropdown>
            <main key={session.epoch + location.view + (location.owner ?? "")}>
              <Suspense
                fallback={
                  <div className="loading">
                    <Spin />
                  </div>
                }
              >
                {location.view === "overview" ? (
                  <OverviewPage navigate={navigate} />
                ) : location.view === "users" ? (
                  <Accounts navigate={navigate} />
                ) : location.view === "plans" ? (
                  <Plans owner={location.owner} navigate={navigate} />
                ) : location.view === "releases" ? (
                  <Releases onProduction={() => switchEnv("production")} />
                ) : (
                  <Shares owner={location.owner} navigate={navigate} />
                )}
              </Suspense>
            </main>
          </div>
        </div>
      </div>
    </SessionContext.Provider>
  );
}
