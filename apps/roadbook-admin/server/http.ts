import { createServer, type IncomingMessage } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { RouteError } from "./backend";
import { failure } from "./database";
import type { Environment, Command, Edit, Query } from "../src/contracts";
import { ensure } from "./validation";

type Handler = (env: Environment, request: Command) => Promise<unknown>;
type Assets = Map<string, { type: string; data: Uint8Array | string }>;
const secret = () => randomBytes(32).toString("base64url");
interface PageState {
  environment: Environment;
  epoch: number;
  pending?: { edit: Edit; key: string; ticket: string; expires: number };
}

async function body(req: IncomingMessage) {
  ensure(req.headers["content-type"] === "application/json");
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    ensure(length <= 128 * 1024);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new RouteError(400, "请求格式错误");
  }
}

export function adminServer(assets: Assets, run: Handler) {
  // 标签页标识只隔离环境和确认单。每次刷新均从本地库开始。
  const pages = new Map<string, PageState>();
  let saving = false;
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    const send = (data: unknown, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(data));
    };
    let writing = false;
    try {
      const address = server.address();
      const host = address && typeof address !== "string" ? "127.0.0.1:" + address.port : "";
      if (req.socket.remoteAddress !== "127.0.0.1" || req.headers.host !== host)
        return send({ error: "主机不合法" }, 403);
      if (req.method === "GET") {
        const asset = assets.get(req.url!);
        if (!asset) return send({}, 404);
        res.writeHead(200, { "Content-Type": asset.type });
        res.end(asset.data);
        return;
      }
      if (req.method !== "POST" || req.url !== "/api" || req.headers.origin !== "http://" + host)
        return send({ error: "请求来源无效" }, 403);
      const data = await body(req);
      ensure(data && typeof data.action === "string");
      const pageId = data.pageId;
      ensure(typeof pageId === "string" && /^[a-f0-9-]{36}$/.test(pageId));
      const tab: PageState = pages.get(pageId) ?? { environment: "local", epoch: 0 };
      const { environment, epoch } = tab;
      if (data.epoch !== epoch || environment !== data.environment)
        return send({ error: "数据环境已变更，请刷新页面" }, 409);
      if (saving) return send({ error: "正在保存，请稍候" }, 409);
      // 限制长时间运行时占用的内存，旧页面丢失状态后不允许直接恢复生产访问。
      pages.delete(pageId);
      pages.set(pageId, tab);
      if (pages.size > 64) pages.delete(pages.keys().next().value!);
      if (data.action === "switch") {
        ensure(data.target === "local" || data.target === "production");
        tab.environment = data.target;
        tab.epoch++;
        tab.pending = undefined;
        return send({ environment: tab.environment, epoch: tab.epoch });
      }
      const current = () => pages.get(pageId) === tab && tab.epoch === epoch;
      if (data.action === "preview") {
        tab.pending = undefined;
        const key = randomUUID();
        const { changes } = (await run(environment, { action: "preview", edit: data.edit, key })) as {
          changes: unknown;
        };
        ensure(current() && !saving, "环境已变化");
        const ticket = secret();
        tab.pending = { edit: data.edit, key, ticket, expires: Date.now() + 60_000 };
        return send({ changes, ticket });
      }
      if (data.action === "commit") {
        const draft = tab.pending;
        ensure(draft && draft.ticket === data.ticket && draft.expires > Date.now(), "确认已失效，请重新预览");
        ensure(environment === "local" || data.confirmation === "确认生产", "请确认生产环境");
        tab.pending = undefined;
        saving = writing = true;
        try {
          console.info("提交编辑", environment, draft.edit.entity, draft.edit.id, draft.key);
          await run(environment, { action: "commit", edit: draft.edit, key: draft.key });
          console.info("保存成功", draft.key);
          return send({ ok: true });
        } finally {
          saving = false;
        }
      }
      ensure(
        ["overview", "user", "users", "plans", "plan", "history", "shares", "share", "reveal"].includes(
          data.action,
        ),
      );
      const { action, id, page, search, owner, version } = data;
      const result = await run(environment, { action, id, page, search, owner, version } as Query);
      if (!current()) return send({ error: "环境已切换" }, 409);
      if (action === "reveal") console.info("查看单个账号邮箱", environment, id);
      return send(result);
    } catch (error) {
      const { status, error: message } = failure(error, writing);
      send({ error: message }, status);
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return { server };
}
