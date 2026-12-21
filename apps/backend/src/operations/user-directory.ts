import type { Client } from "pg";
import { maskEmail, normalizeEmail } from "../modules/identity-access/domain/model";
import { createIdentityCryptography, createVerifiedEmailReader } from "../modules/identity-access/infrastructure/cryptography";
import { supportsGoogleEmail } from "../modules/identity-access/infrastructure/google-email-storage";

export type Query = {
  action: "list" | "find" | "user" | "routes" | "shares";
  userId?: string;
  after?: string;
  reveal: boolean;
};
type Contact = {
  source: "email" | "google";
  ciphertext: string | null;
  lookup: string | null;
  verified: string | null;
};
type User = {
  id: string; display_name: string; status: string; registered: string;
  last_login: string | null; sessions: string; contacts: Contact[];
};
type Database = Pick<Client, "query">;
const pageSize = 25;

export function createDirectory(hmacKey: string, encryptionKey: string) {
  const { digest } = createIdentityCryptography(hmacKey, encryptionKey);
  const readEmail = createVerifiedEmailReader(encryptionKey, digest);

  function contactLabel(contact: Contact, reveal: boolean) {
    const source = contact.source === "google" ? "Google" : "邮箱";
    if (!contact.ciphertext && !contact.lookup) return source + "（未保存邮箱）";
    const email = contact.ciphertext && contact.lookup &&
      readEmail(contact.ciphertext, contact.lookup, contact.source === "google" ? "google-email" : "email");
    if (!email) return source + "（密钥或数据校验失败）";
    return source + " " + (reveal ? email : maskEmail(email)) + "，验证于 " + contact.verified;
  }

  async function users(db: Database, request: Query, googleEnabled: boolean, input?: string) {
    const values: (string | null)[] = [request.after ?? null];
    let predicate = "TRUE";
    if (request.action === "user") {
      predicate = "u.id = $2";
      values.push(request.userId!);
    }
    if (request.action === "find") {
      const email = normalizeEmail(input);
      predicate = `u.id IN (SELECT user_id FROM identity.identity_email_credential WHERE email_lookup_hmac = $2
        ${googleEnabled ? "UNION SELECT user_id FROM identity.identity_external_identity WHERE provider = 'google' AND email_lookup_hmac = $3" : ""})`;
      values.push(digest("email", email));
      if (googleEnabled) values.push(digest("google-email", email));
    }
    const googleFields = googleEnabled
      ? "g.email_ciphertext, g.email_lookup_hmac, to_char(g.email_verified_at, 'YYYY-MM-DD HH24:MI:SS')"
      : "NULL, NULL, NULL";
    const result = await db.query<User>(`
      WITH selected AS (
        SELECT u.id, u.display_name, u.status, u.created_at FROM identity.identity_user u
        WHERE ($1::uuid IS NULL OR u.id > $1) AND ${predicate}
        ORDER BY u.id LIMIT ${pageSize + 1}
      )
      SELECT u.id, u.display_name, u.status, to_char(u.created_at, 'YYYY-MM-DD HH24:MI:SS') registered,
        s.last_login, s.sessions, COALESCE(c.contacts, '[]'::jsonb) contacts
      FROM selected u
      CROSS JOIN LATERAL (
        SELECT to_char(max(created_at), 'YYYY-MM-DD HH24:MI:SS') last_login,
          count(*) FILTER (WHERE revoked_at IS NULL AND expires_at > now()) sessions
        FROM identity.identity_auth_session WHERE user_id = u.id
      ) s
      CROSS JOIN LATERAL (
        SELECT jsonb_agg(contact ORDER BY contact.source, contact.verified) contacts FROM (
          SELECT 'email' AS source, email_ciphertext AS ciphertext, email_lookup_hmac AS lookup,
            to_char(verified_at, 'YYYY-MM-DD HH24:MI:SS') verified
          FROM identity.identity_email_credential WHERE user_id = u.id
          UNION ALL
          SELECT 'google', ${googleFields} FROM identity.identity_external_identity g
          WHERE g.user_id = u.id AND g.provider = 'google' AND g.issuer = 'https://accounts.google.com'
        ) contact
      ) c
      ORDER BY u.id`, values);
    return result.rows.map(row => ({
      id: row.id, 昵称: safeName(row.display_name), 状态: row.status, 注册时间: row.registered,
      最近会话创建: row.last_login, 有效会话数: row.sessions,
      登录方式: row.contacts.map(contact => contactLabel(contact, request.reveal)),
    }));
  }

  return async (db: Database, request: Query, input?: string) => {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    try {
      await db.query("SET LOCAL statement_timeout = '4s'");
      await db.query("SET LOCAL lock_timeout = '500ms'");
      await db.query("SET LOCAL TIME ZONE 'Asia/Shanghai'");
      const { rows: [info] } = await db.query<{ name: string }>("SELECT current_database() AS name");
      const googleEnabled = await supportsGoogleEmail(db);
      const rows = request.action === "routes" || request.action === "shares"
        ? await planning(db, request)
        : await users(db, request, googleEnabled, input);
      return {
        数据库: info.name, 时区: "北京时间", Google邮箱补存字段: googleEnabled ? "已就绪" : "未启用",
        记录: rows.slice(0, pageSize), 下一页起点: rows.length > pageSize ? rows[pageSize - 1].id : undefined,
      };
    } finally {
      await db.query("ROLLBACK");
    }
  };
}

// 昵称和路线名都来自用户输入，避免在终端回显控制符或疑似邮箱。
function safeName(value: string) {
  return value.includes("@") ? "（含邮箱，已隐藏）" : value.replace(/[\p{Cc}\p{Cf}]/gu, "");
}

async function planning(db: Database, request: Query) {
  const routes = `SELECT p.id, p.name, p.version AS "当前版本",
    to_char(p.updated_at, 'YYYY-MM-DD HH24:MI:SS') AS "更新时间",
    (p.deleted_at IS NOT NULL) AS "已删除"
    FROM planning.planning_route_plan p
    WHERE p.owner_id = $1 AND ($2::uuid IS NULL OR p.id > $2) ORDER BY p.id`;
  const shares = `SELECT s.id, p.name, p.id AS "路线ID", r.version AS "分享版本", s.allow_fork AS "允许复制",
    to_char(s.created_at, 'YYYY-MM-DD HH24:MI:SS') AS "创建时间",
    to_char(s.expires_at, 'YYYY-MM-DD HH24:MI:SS') AS "过期时间",
    CASE WHEN s.revoked_at IS NOT NULL THEN '已撤销' WHEN p.deleted_at IS NOT NULL THEN '路线已删除'
      WHEN s.expires_at <= now() THEN '已过期' ELSE '有效' END AS "状态"
    FROM planning.planning_route_share s
    JOIN planning.planning_route_plan p ON (p.id, p.owner_id) = (s.plan_id, s.owner_id)
    JOIN planning.planning_route_revision r ON (r.id, r.plan_id, r.owner_id) = (s.revision_id, s.plan_id, s.owner_id)
    WHERE s.owner_id = $1 AND ($2::uuid IS NULL OR s.id > $2) ORDER BY s.id`;
  const result = await db.query<{ id: string; name: string }>(
    (request.action === "routes" ? routes : shares) + " LIMIT " + (pageSize + 1),
    [request.userId, request.after ?? null],
  );
  return result.rows.map(({ name, ...row }) => ({ ...row, 路线名称: safeName(name) }));
}
