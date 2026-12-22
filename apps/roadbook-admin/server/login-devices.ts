import type { PoolClient } from "pg";
import { pageSize, type LoginDevice, type Page } from "../src/contracts";
import { RouteError, supportsLoginDevices } from "./backend";
import { ensure } from "./validation";

// 版本只与有效会话集合有关。心跳不会让预览失效，也不向浏览器暴露设备摘要或会话 ID。
const groups = `
  SELECT s.device_hash,
    encode(sha256(convert_to(string_agg(s.id::text, ',' ORDER BY s.id), 'UTF8')), 'hex') stamp,
    (array_agg(s.device_label ORDER BY s.created_at DESC, s.id DESC))[1] label,
    max(s.last_seen_at) AS "lastSeen", count(*)::int sessions
  FROM identity.identity_auth_session s
  JOIN identity.identity_user u ON u.id=s.user_id
  WHERE u.id=$1 AND u.status='active' AND s.device_hash IS NOT NULL
    AND s.revoked_at IS NULL AND s.expires_at>statement_timestamp()
  GROUP BY s.device_hash`;

async function checkSupport(db: PoolClient) {
  if (!(await supportsLoginDevices(db))) throw new RouteError(409, "当前环境尚未启用登录设备统计");
}

export async function loginDevices(db: PoolClient, userId: string, offset: number): Promise<Page<LoginDevice>> {
  await checkSupport(db);
  const { rows } = await db.query<LoginDevice & { total: number }>(`
    SELECT stamp, label, "lastSeen", sessions, count(*) OVER()::int total FROM (${groups}) d
    ORDER BY "lastSeen" DESC, stamp LIMIT ${pageSize} OFFSET $2`, [userId, offset]);
  return { rows, total: rows[0]?.total ?? 0 };
}

export async function revokeDevice(db: PoolClient, userId: string, stamp: string, commit: boolean) {
  ensure(/^[a-f0-9]{64}$/.test(stamp));
  await checkSupport(db);
  const stale = () => new RouteError(409, "设备登录状态已变化，请刷新后重新确认");
  // 同签发会话使用相同的用户行锁，避免把预览后新增的登录一并撤销。
  if (commit) {
    await db.query("SELECT id FROM identity.identity_user WHERE id=$1 FOR UPDATE", [userId]);
  }
  const { rows: [device] } = await db.query(`
    SELECT * FROM (${groups}) d WHERE stamp=$2`, [userId, stamp]);
  if (!device) throw stale();
  if (commit) {
    const result = await db.query(`
      UPDATE identity.identity_auth_session SET revoked_at=clock_timestamp()
      WHERE user_id=$1 AND device_hash=$2 AND revoked_at IS NULL AND expires_at>statement_timestamp()`,
      [userId, device.device_hash]);
    if (result.rowCount !== device.sessions) throw stale();
  }
  return {
    field: "强制下线",
    before: device.label + " · " + device.sessions + " 个有效会话",
    after: "撤销该账号在此浏览器的全部有效会话，需重新登录",
  };
}
