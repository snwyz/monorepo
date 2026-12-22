import { Pool } from "pg";
import type { Command, Environment } from "../src/contracts";
import type { LocalIdentityKeys } from "./local-identity-keys";
import { RouteError } from "./backend";
import { loginDevices } from "./login-devices";
import { directory, overview } from "./directory";
import { editRecord } from "./edit";
import { planning } from "./planning";
import { offset, ensure } from "./validation";

export const localDatabaseUrl = "postgresql://roadbook_runtime:rb_runtime_dev_only@127.0.0.1:15432/roadbook_dev";

export async function execute(environment: Environment, command: Command, keys?: LocalIdentityKeys) {
  const local = environment === "local";
  const connectionString = local
    ? localDatabaseUrl
    : process.env.AUTH_DATABASE_URL;
  const hmac = (local && keys?.hmac) || process.env.AUTH_HMAC_KEY || (local ? "1".repeat(64) : "");
  const key = (local && keys?.encryption) || process.env.AUTH_ENCRYPTION_KEY || (local ? "2".repeat(64) : "");
  ensure(connectionString && hmac && key, "后端数据库或密钥未配置");
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 4000,
    application_name: "roadbook-admin",
  });
  try {
    const db = await pool.connect();
    try {
      await db.query(
        command.action === "commit" ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      await db.query("SET LOCAL statement_timeout='5s'");
      await db.query("SET LOCAL lock_timeout='1s'");
      await db.query("SET LOCAL TIME ZONE 'Asia/Shanghai'");
      const {
        rows: [{ name }],
      } = await db.query("SELECT current_database() AS name");
      ensure(name === (local ? "roadbook_dev" : "roadbook_production"), "数据库与选中环境不符");
      let result: unknown;
      switch (command.action) {
        case "overview":
          result = await overview(db);
          break;
        case "devices":
          result = await loginDevices(db, command.id!, offset(command));
          break;
        case "user":
        case "users":
          result = await directory(db, command, offset(command), hmac, key);
          break;
        case "plans":
        case "plan":
        case "history":
        case "shares":
        case "share":
          result = await planning(db, command, offset(command));
          break;
        case "preview":
        case "commit":
          result = await editRecord(db, command.edit, command.key, command.action === "commit");
          break;
        default:
          throw new RouteError(400, "操作无效");
      }
      if (!result) throw new RouteError(404, "记录不存在");
      await db.query(command.action === "commit" ? "COMMIT" : "ROLLBACK");
      return result;
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      db.release();
    }
  } finally {
    await pool.end();
  }
}

export function failure(error: unknown, write: boolean) {
  if (error instanceof RouteError) return { error: error.message, status: error.status };
  return {
    status: 503,
    error: write ? "保存结果未确认，请刷新核对后再操作" : "数据库不可用，请检查连接、权限和表结构",
  };
}
