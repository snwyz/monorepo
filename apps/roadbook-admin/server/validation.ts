import { RouteError, uuid } from "./backend";
import { pageSize, type Query } from "../src/contracts";
export const invalid = (message: string) => new RouteError(400, message);
export function ensure(value: unknown, message = "参数不正确"): asserts value {
  if (!value) throw invalid(message);
}
export function offset(q: Query) {
  const page = q.page ?? 1;
  ensure(Number.isInteger(page) && page >= 1 && page <= 100000);
  if (q.search !== undefined) ensure(typeof q.search === "string" && q.search.length <= 254);
  if (q.owner !== undefined) ensure(typeof q.owner === "string" && uuid.test(q.owner));
  if (q.action === "devices") ensure(typeof q.id === "string" && uuid.test(q.id));
  else if (["user", "plan", "share", "history"].includes(q.action)) {
    ensure(typeof q.id === "string" && uuid.test(q.id) && page === 1);
  } else ensure(q.id === undefined);
  if (q.action === "history") ensure(Number.isSafeInteger(q.version) && q.version! > 0);
  return (page - 1) * pageSize;
}
