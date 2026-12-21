import { useId, useState, type CSSProperties, type PointerEvent } from "react";
import type { Overview } from "../contracts";
import "./trend.css";

const series = [
  { key: "plans", name: "新增路线", color: "#0b9985" },
  { key: "users", name: "新增用户", color: "#7089eb" },
] as const;
const axisNumber = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });

// 平滑连接相邻两天。极值处斜率为零，控制点限制在两端之间，不画出负值或虚假峰值。
function trendLine(values: number[]) {
  const slopes = values.map((value, i) => {
    const before = value - values[i - 1];
    const after = values[i + 1] - value;
    return before * after > 0 ? Math.sign(before) * Math.min(Math.abs(before), Math.abs(after)) : 0;
  });
  let path = `M0 ${values[0]}`;
  for (let i = 1; i < values.length; i++) {
    const start = values[i - 1] + 0.36 * slopes[i - 1];
    const end = values[i] - 0.36 * slopes[i];
    path += `C${i - 0.61} ${start} ${i - 0.39} ${end} ${i} ${values[i]}`;
  }
  return path;
}

function DailyTrend({ days }: { days: Overview["days"] }) {
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const last = days.length - 1;
  if (last < 0) return <div className="trend-plot trend-empty">暂无趋势数据</div>;

  const peak = Math.max(...days.flatMap((day) => [day.plans, day.users]));
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, peak / 4)));
  const step = Math.max(1, Math.ceil(peak / (4 * unit))) * unit;
  const x = (index: number) => (last ? (index / last) * 100 + "%" : "50%");
  const y = (value: number) => (value / (4 * step)) * 100 + "%";
  // 窄屏均匀抽取日期刻度，始终包含区间首尾。
  const tick = (index: number, intervals: number) =>
    last <= intervals || Math.round((Math.round((index * intervals) / last) * last) / intervals) === index;
  const cursor = Math.min(active ?? last, last);
  const day = days[cursor];
  const date = day.date.split("/").map(Number).join("月") + "日";
  function inspect(event: PointerEvent<HTMLDivElement>) {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const index = Math.round(((event.clientX - left) / width) * last);
    setActive(Math.max(0, Math.min(index, last)));
  }

  return (
    <div className="trend-plot">
      {[0, 1, 2, 3, 4].map((i) => (
        <div className="trend-grid" key={i} style={{ bottom: i * 25 + "%" }}>
          <span>{axisNumber.format(step * i)}</span>
        </div>
      ))}
      {days.map((d, i) => (
        <span
          key={d.date}
          className="trend-date"
          style={{ left: x(i) }}
          data-medium={tick(i, 6)}
          data-compact={tick(i, 3)}
        >
          {d.date.split("/").map(Number).join("/")}
        </span>
      ))}
      {last > 0 && (
        <svg viewBox={`0 0 ${last} ${4 * step}`} preserveAspectRatio="none" aria-hidden="true">
          {series.map(({ key, color }) => {
            const path = trendLine(days.map((d) => 4 * step - d[key]));
            const fill = id + key;
            return (
              <g key={key}>
                <linearGradient id={fill} x2="0" y2="1">
                  <stop stopColor={color} stopOpacity={0.16} />
                  <stop offset="1" stopColor={color} stopOpacity={0} />
                </linearGradient>
                <path d={`${path}V${4 * step}H0Z`} fill={`url(#${fill})`} />
                <path d={path} stroke={color} strokeWidth="3" fill="none" vectorEffect="non-scaling-stroke" />
              </g>
            );
          })}
        </svg>
      )}
      {!peak && <span className="trend-empty">这段时间暂无新增</span>}
      {active !== null && cursor !== last && series.map(({ key, color }) => (
        <span key={key} className="trend-dot" style={{ left: x(last), bottom: y(days[last][key]), color }} />
      ))}
      {active !== null && <span className="trend-guide" style={{ left: x(cursor) }} />}
      {series.map(({ key, color }) => (
        <span key={key} className="trend-dot" style={{ left: x(cursor), bottom: y(day[key]), color }} />
      ))}
      {active !== null && (
        <div
          role="tooltip"
          className="trend-tooltip"
          style={{ "--day-position": x(cursor) } as CSSProperties}
          data-right={cursor < last * 0.3}
        >
          <b>{date}</b>
          {series.map(({ key, name, color }) => (
            <span key={key}>
              <i style={{ backgroundColor: color }} />
              {name}
              <b>{day[key].toLocaleString("zh-CN")}</b>
            </span>
          ))}
        </div>
      )}
      <div
        className="trend-inspect"
        role="slider"
        tabIndex={0}
        aria-label="按日查看新增趋势"
        aria-valuemin={1}
        aria-valuemax={days.length}
        aria-valuenow={cursor + 1}
        aria-valuetext={`${date}，新增路线 ${day.plans}，新增用户 ${day.users}`}
        onPointerDown={inspect}
        onPointerMove={inspect}
        onPointerLeave={(event) => { if (event.pointerType === "mouse") setActive(null); }}
        onFocus={() => setActive((index) => index ?? last)}
        onBlur={() => setActive(null)}
        onKeyDown={(event) => {
          const positions: Record<string, number> = {
            Home: 0, End: last, ArrowLeft: cursor - 1, ArrowRight: cursor + 1,
            ArrowDown: cursor - 1, ArrowUp: cursor + 1,
          };
          if (event.key === "Escape") setActive(null);
          if (event.key in positions) {
            event.preventDefault();
            setActive(Math.max(0, Math.min(positions[event.key], last)));
          }
        }}
      />
    </div>
  );
}

type TrendProps = {
  data: Overview["days"];
  period: number;
  onPeriodChange: (days: number) => void;
};

export function Trend({ data, period, onPeriodChange }: TrendProps) {
  return (
    <section className="surface trend">
      <div className="trend-heading">
        <h2>新增趋势</h2>
        <div role="group" aria-label="统计周期">
          {[7, 14].map((n) => (
            <button key={n} type="button" aria-pressed={period === n} onClick={() => onPeriodChange(n)}>
              {n} 天
            </button>
          ))}
        </div>
      </div>
      <div className="trend-legend">
        {series.map(({ key, name, color }) => (
          <span key={key}><i style={{ color }} />{name}</span>
        ))}
      </div>
      <DailyTrend key={period} days={data.slice(-period)} />
    </section>
  );
}
