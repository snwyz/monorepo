import { ChevronRight } from "lucide-react";
import type { Overview } from "../contracts";

type Props = Pick<Overview, "google" | "email"> & { onViewUsers: () => void };

const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });

function distribution(google: number, total: number) {
  if (!total) return "var(--line)";
  if (!google) return "var(--email)";
  if (google === total) return "var(--google)";
  const split = (google / total) * 100;
  // 很小的扇区也要可见，缺口不能大于其占比。
  const gap = Math.min(0.55, split / 4, (100 - split) / 4);
  return `conic-gradient(transparent ${gap}%, var(--google) ${gap}% ${split - gap}%,
    transparent ${split - gap}% ${split + gap}%, var(--email) ${split + gap}% ${100 - gap}%,
    transparent ${100 - gap}%)`;
}

export function LoginMethods({ google, email, onViewUsers }: Props) {
  const total = google + email;
  const methods = [
    { name: "Google", count: google, color: "var(--google)" },
    { name: "邮箱", count: email, color: "var(--email)" },
  ];
  return (
    <section className="surface channels" aria-label="登录方式">
      <div className="between">
        <h2>登录方式</h2>
        <button className="view-users" onClick={onViewUsers}>
          查看用户 <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
      <div className="ring" style={{ background: distribution(google, total) }}>
        <div>
          <strong>{total.toLocaleString()}</strong>
          已关联身份
        </div>
      </div>
      <ul>
        {methods.map(({ name, count, color }) => (
          <li key={name}>
            <span style={{ backgroundColor: color }} />
            {name}
            <strong>{count.toLocaleString()}</strong>
            <span>{total ? percent.format(count / total) : "—"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
