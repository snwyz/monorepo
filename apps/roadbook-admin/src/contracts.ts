export type Environment = "local" | "production";
export type Entity = "user" | "plan" | "share";
export type Resource = Entity | "devices" | "overview" | "users" | "plans" | "shares" | "history";
export type Status = "active" | "suspended" | "deleted" | "deletion_pending";
export interface Query {
  action: Resource;
  id?: string;
  search?: string;
  owner?: string;
  page?: number;
  version?: number;
}
export interface Contact {
  source: "google" | "email";
  address: string;
  verified: string | null;
}
export interface User {
  id: string;
  name: string;
  status: Status;
  stamp: string;
  created: string;
  last: string | null;
  contacts: Contact[];
  devices: number | null;
  unknownSessions: number;
  plans: number;
  shares: number;
}
export interface LoginDevice {
  stamp: string;
  label: string;
  lastSeen: string;
  sessions: number;
}
export interface Point {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  mode: string;
}
export type DraftPoint = Omit<Point, "latitude" | "longitude"> & {
  latitude: number | null;
  longitude: number | null;
};
export interface Plan {
  id: string;
  name: string;
  owner: string;
  ownerName: string;
  created: string;
  updated: string;
  version: number;
  strategy: string;
  stamp: string;
  deleted: string | null;
  count: number;
  forked: boolean;
}
export interface Revision {
  version: number;
  created: string;
  source: string;
  name: string | null;
}
export interface PlanDetail extends Plan {
  points: Point[];
  scope: string;
  provider: string;
  revisions: Revision[];
  historyCount: number;
}
export interface Share {
  id: string;
  plan: string;
  name: string;
  owner: string;
  ownerName: string;
  version: number;
  expires: string | null;
  created: string;
  copy: boolean;
  state: string;
  stamp: string;
  editable: boolean;
}
export interface Page<T> {
  rows: T[];
  total: number;
  googleEnabled?: boolean;
}
export interface Overview {
  users: number;
  today: number;
  week: number;
  google: number;
  email: number;
  devices: number | null;
  unknownSessions: number;
  plans: number;
  newPlans: number;
  deleted: number;
  shares: number;
  active: number;
  googleEnabled: boolean;
  days: { date: string; users: number; plans: number }[];
}
export interface Change {
  field: string;
  before: string;
  after: string;
}
export interface Edit {
  entity: Entity | "device";
  id: string;
  stamp: string;
  values: {
    name?: string;
    status?: Status;
    strategy?: string;
    points?: DraftPoint[];
    copy?: boolean;
    expires?: string | null;
  };
}
export interface Preview {
  changes: Change[];
  ticket: string;
}
export type Command = Query | { action: "preview" | "commit"; edit: Edit; key: string };
export const pageSize = 20;
export const modes: Record<string, string> = { driving: "驾车", cycling: "骑行", walking: "步行" };
export const statuses: Record<Status, string> = {
  active: "正常",
  suspended: "已停用",
  deleted: "已删除",
  deletion_pending: "注销中",
};
export const strategies: Record<string, string> = { highway: "高速优先", "avoid-highway": "避开高速" };
