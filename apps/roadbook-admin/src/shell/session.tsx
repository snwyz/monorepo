import { createContext, useContext, useEffect, useState } from "react";
import type { Environment } from "../contracts";
export type Session = { environment: Environment; epoch: number };
const pageId = crypto.randomUUID();
export async function request<T>(params: object): Promise<T> {
  const res = await fetch("/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...params, pageId }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error ?? "请求未完成");
  }
  return data;
}
export const SessionContext = createContext<Session>({ environment: "local", epoch: 0 });
export function useApi() {
  const session = useContext(SessionContext);
  return <T,>(params: object) => request<T>({ ...params, ...session });
}
export function useQuery<T>(params: object, enabled = true) {
  const api = useApi();
  const [revision, reload] = useState(0);
  const key = JSON.stringify(params) + revision;
  const [result, set] = useState<{ key: string; data?: T; error?: string }>({ key: "" });
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    api<T>(params).then(
      (data) => {
        if (active) set({ data, key });
      },
      (e) => {
        if (active) set({ key, error: e.message });
      },
    );
    return () => {
      active = false;
    };
  }, [key, enabled]);
  return {
    data: result.key === key ? result.data : undefined,
    loading: result.key !== key,
    error: result.key === key ? result.error : undefined,
    refresh: () => reload((i) => i + 1),
  };
}
export const time = (value: string | null | undefined) =>
  value
    ? new Intl.DateTimeFormat("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Shanghai",
        hour12: false,
      }).format(new Date(value))
    : "—";
export const short = (id: string) => id.slice(0, 8);
export type View = "overview" | "users" | "plans" | "shares" | "releases";
export type Navigate = (view: View, owner?: string) => void;
