// 浏览器只持有账号投影与输入提示，认证规则由 backend 独立校验。
export type LoginMethod = "email" | "google";
export interface Account { id: string; displayName: string; maskedEmail?: string }
export function normalizeEmail(value: unknown): string {
  if (typeof value !== "string") throw new Error("请输入有效的邮箱地址。");
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)) throw new Error("请输入有效的邮箱地址。");
  return email;
}
