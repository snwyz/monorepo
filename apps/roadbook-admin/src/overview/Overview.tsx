import { useState } from "react";
import { ArrowUpRight, CalendarDays, Info, KeyRound, Link, Route, Users } from "lucide-react";
import { useQuery, type Navigate } from "../shell/session";
import type { Overview } from "../contracts";
import { Title, Problem } from "../shell/common";
import { LoginMethods } from "./LoginMethods";
import { Trend } from "./Trend";
import "./overview.css";

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "long",
  timeZone: "Asia/Shanghai",
});

function OverviewMetrics({ data, navigate }: { data: Overview; navigate: Navigate }) {
  const metrics = [
    {
      title: "累计用户",
      value: data.users,
      today: data.today,
      note: "近 7 天 +" + data.week.toLocaleString(),
      icon: Users,
      view: "users",
    },
    { title: "有效会话", value: data.sessions, note: "未过期且未撤销", icon: KeyRound, view: "users" },
    {
      title: "云端路线",
      value: data.plans,
      today: data.newPlans,
      note: "已删除 " + data.deleted.toLocaleString(),
      icon: Route,
      view: "plans",
    },
    {
      title: "全部分享",
      value: data.shares,
      note: "当前有效 " + data.active.toLocaleString(),
      icon: Link,
      view: "shares",
    },
  ] as const;

  return (
    <section className="surface metrics" aria-label="当前数据">
      {metrics.map((metric) => (
        <button className="metric" key={metric.title} onClick={() => navigate(metric.view)}>
          <span className="metric-title">
            <metric.icon size={19} aria-hidden="true" />
            {metric.title}
            <ArrowUpRight size={17} aria-hidden="true" />
          </span>
          <strong>{metric.value.toLocaleString()}</strong>
          <span className="metric-note">
            {"today" in metric && (
              <span>
                今日 <b>+{metric.today.toLocaleString()}</b>
              </span>
            )}
            <span>{metric.note}</span>
          </span>
        </button>
      ))}
    </section>
  );
}

function OverviewLoading() {
  return (
    <div className="overview-loading" role="status" aria-label="正在读取概览" aria-busy="true">
      <div className="surface metrics" />
      <div className="charts">
        <div className="surface" />
        <div className="surface" />
      </div>
    </div>
  );
}

export function OverviewPage({ navigate }: { navigate: Navigate }) {
  const [period, setPeriod] = useState(14);
  const { data, error, refresh } = useQuery<Overview>({ action: "overview" });
  return (
    <>
      <Title
        name="数据概览"
        refresh={refresh}
        extra={
          <span className="date">
            <CalendarDays size={18} aria-hidden="true" />
            {dateFormat.format(new Date())} · 北京时间
          </span>
        }
      />
      {data ? (
        <>
          <OverviewMetrics data={data} navigate={navigate} />
          <div className="charts">
            <Trend data={data.days} period={period} onPeriodChange={setPeriod} />
            <LoginMethods google={data.google} email={data.email} onViewUsers={() => navigate("users")} />
          </div>
          <div className="overview-notes">
            <Info size={17} aria-hidden="true" />
            <div>
              <p>云端路线不含游客草稿及已删除路线。一个用户可以同时拥有多个有效会话。</p>
              {!data.googleEnabled && <p>当前数据库尚未启用 Google 邮箱补存。用户列表仍会显示 Google 身份。</p>}
            </div>
          </div>
        </>
      ) : error ? (
        <Problem error={error} retry={refresh} />
      ) : (
        <OverviewLoading />
      )}
    </>
  );
}
