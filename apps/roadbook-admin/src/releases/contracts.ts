export type Kind = "publish" | "rollback";
export type Outcome = "success" | "restored" | "failed";
export type Version = {
  image: string;
  revision: string | null;
  at: string | null;
};
export interface Production {
  switching: boolean;
  id: string;
  image: string;
  health: string;
  versions: Version[];
  last: {
    kind: Kind;
    target: string;
    result: Outcome | "running";
    at: string;
  } | null;
}
export interface ReleaseStatus extends Production {
  revision: string | null;
}
export interface ReleasePlan {
  expected: string;
  from: string;
  target: string;
  kind: Kind;
}
export const releaseSteps = {
  review: ["版本复核", "核对生产容器和待切换版本"],
  types: ["类型检查", "检查后端 TypeScript 类型"],
  tests: ["单元测试", "运行后端单元测试"],
  build: ["构建镜像", "在本机构建 Linux AMD64 镜像"],
  upload: ["上传镜像", "通过 SSH 上传镜像至上海服务器"],
  switch: ["容器切换", "替换生产后端容器，等待服务就绪"],
  probe: ["健康检查", "核对运行镜像、存活状态与匿名会话"],
  restore: ["自动恢复", "目标版本未通过检查，正在恢复原镜像并复查"],
} as const;
export type ReleaseStep = keyof typeof releaseSteps;
export type LogLevel = "info" | "error" | "success";
export type WriteLog = (message: string, level?: LogLevel) => void;
export type ReportStep = ((step: ReleaseStep) => void) & { log: WriteLog };
export type ReleaseLog = {
  seq: number;
  at: number;
  level: LogLevel;
  message: string;
};
export type LogPage = {
  lines: ReleaseLog[];
  complete: boolean;
  dropped: boolean;
};
export interface ReleaseJob {
  archived?: boolean;
  observedAt?: number;
  id: string;
  kind: Kind;
  target: string;
  stage: string;
  events: { step: ReleaseStep; at: number }[];
  finishedAt?: number;
  result?: Outcome | "unknown" | "aborted";
}
export type ArchivedJob = ReleaseJob & {
  archived: true;
  source: string;
  observedAt: number;
};
export type HistoryCursor = { id: string; at: number };
export type HistoryPage = {
  items: ArchivedJob[];
  next: HistoryCursor | null;
  pending: number;
};
