import type { PoolClient } from "pg";
import { createIdentityCryptography, createVerifiedEmailReader } from "./backend";
import { normalizeEmail } from "./backend";
import { supportsGoogleEmail, supportsLoginDevices } from "./backend";
import { pageSize, type Query, type Overview, type Contact, type User } from "../src/contracts";
import { invalid } from "./validation";

export async function overview(db: PoolClient): Promise<Overview> {
  const googleEnabled = await supportsGoogleEmail(db);
  const enabled = await supportsLoginDevices(db);
  const {
    rows: [row],
  } = await db.query(`
    SELECT
      (SELECT count(*)::int FROM identity.identity_user) users,
      (SELECT count(*)::int FROM identity.identity_user WHERE created_at >= current_date) today,
      (SELECT count(*)::int FROM identity.identity_user WHERE created_at >= current_date - 6) week,
      (SELECT count(DISTINCT user_id)::int FROM identity.identity_external_identity WHERE provider='google') google,
      (SELECT count(*)::int FROM identity.identity_email_credential) email,
      totals.*,
      (SELECT count(*)::int FROM planning.planning_route_plan WHERE deleted_at IS NULL) plans,
      (SELECT count(*)::int FROM planning.planning_route_plan WHERE created_at>=current_date) "newPlans",
      (SELECT count(*)::int FROM planning.planning_route_plan WHERE deleted_at IS NOT NULL) deleted,
      (SELECT count(*)::int FROM planning.planning_route_share) shares,
      (SELECT count(*)::int FROM planning.planning_route_share s JOIN planning.planning_route_plan p ON p.id=s.plan_id
        JOIN identity.identity_user u ON u.id=s.owner_id WHERE s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>now())
        AND p.deleted_at IS NULL AND u.status='active') active
    FROM (
      SELECT ${enabled ? "count(DISTINCT (s.user_id,s.device_hash)) FILTER (WHERE s.device_hash IS NOT NULL)::int" : "NULL::int"} devices,
        count(*) FILTER (WHERE ${enabled ? "s.device_hash IS NULL" : "TRUE"})::int "unknownSessions"
      FROM identity.identity_auth_session s JOIN identity.identity_user u ON u.id=s.user_id
      WHERE u.status='active' AND s.expires_at>now() AND s.revoked_at IS NULL
    ) totals`);
  const { rows: days } = await db.query(`
    WITH days AS (SELECT current_date-i AS d FROM generate_series(0,13) i),
      accounts AS (SELECT created_at::date d,count(*)::int n FROM identity.identity_user WHERE created_at>=current_date-13 GROUP BY 1),
      routes AS (SELECT created_at::date d,count(*)::int n FROM planning.planning_route_plan WHERE created_at>=current_date-13 GROUP BY 1)
    SELECT to_char(days.d,'MM/DD') date, coalesce(accounts.n,0) users, coalesce(routes.n,0) plans
    FROM days LEFT JOIN accounts USING(d) LEFT JOIN routes USING(d) ORDER BY days.d`);
  return { ...row, googleEnabled, days };
}

interface StoredContact {
  source: Contact["source"];
  lookup: string | null;
  ciphertext: string | null;
  verified: string | null;
}

export async function directory(db: PoolClient, request: Query, offset: number, hmac: string, key: string) {
  const googleEnabled = await supportsGoogleEmail(db);
  const enabled = await supportsLoginDevices(db);
  const { digest } = createIdentityCryptography(hmac, key);
  const decrypt = createVerifiedEmailReader(key, digest);
  const search = request.search?.trim();
  const args: string[] = [];
  let where = "TRUE";
  if (request.id) {
    where = "u.id=$1";
    args.push(request.id);
  } else if (search?.includes("@")) {
    let email: string;
    try {
      email = normalizeEmail(search);
    } catch {
      throw invalid("请输入完整邮箱");
    }
    args.push(digest("email", email));
    if (googleEnabled) args.push(digest("google-email", email));
    where = `u.id IN (SELECT user_id FROM identity.identity_email_credential WHERE email_lookup_hmac=$1
      ${googleEnabled ? "UNION SELECT user_id FROM identity.identity_external_identity WHERE provider='google' AND email_lookup_hmac=$2" : ""})`;
  } else if (search) {
    args.push(search);
    where = "strpos(lower(u.display_name),lower($1))>0 OR starts_with(u.id::text,lower($1))";
  }
  const {
    rows: [{ total }],
  } = await db.query("SELECT count(*)::int total FROM identity.identity_user u WHERE " + where, args);
  const { rows } = await db.query(
    `
    SELECT u.id, u.display_name AS name, u.created_at AS created, u.status, u.xmin::text stamp,
      activity.*,
      (SELECT count(*)::int FROM planning.planning_route_plan WHERE owner_id=u.id AND deleted_at IS NULL) plans,
      (SELECT count(*)::int FROM planning.planning_route_share WHERE owner_id=u.id) shares,
      (SELECT json_agg(c ORDER BY c.source) FROM (
        SELECT 'email' AS source,email_lookup_hmac AS lookup,email_ciphertext AS ciphertext,verified_at AS verified
        FROM identity.identity_email_credential WHERE user_id=u.id
        UNION ALL
        SELECT 'google',${googleEnabled ? "email_lookup_hmac,email_ciphertext,email_verified_at" : "NULL,NULL,NULL"}
        FROM identity.identity_external_identity WHERE user_id=u.id AND provider='google' AND issuer='https://accounts.google.com'
      ) c) contacts
    FROM identity.identity_user u
    CROSS JOIN LATERAL (
      SELECT max(created_at) AS last,
        ${enabled ? "count(DISTINCT device_hash) FILTER (WHERE valid)::int" : "NULL::int"} devices,
        count(*) FILTER (WHERE valid${enabled ? " AND device_hash IS NULL" : ""})::int AS "unknownSessions"
      FROM (
        SELECT created_at, ${enabled ? "device_hash," : ""}
          u.status='active' AND revoked_at IS NULL AND expires_at>now() AS valid
        FROM identity.identity_auth_session WHERE user_id=u.id
      ) logins
    ) activity
    WHERE ${where}
    ORDER BY u.created_at DESC,u.id LIMIT ${pageSize} OFFSET $${args.length + 1}`,
    [...args, offset],
  );
  const safe: User[] = rows.map((row) => ({
    ...row,
    name: row.name.includes("@") ? "（昵称含邮箱）" : row.name,
    contacts: (row.contacts ?? []).map((c: StoredContact) => {
      const clear =
        c.ciphertext &&
        c.lookup &&
        decrypt(c.ciphertext, c.lookup, c.source === "google" ? "google-email" : "email");
      const address = clear || (c.lookup || c.ciphertext ? "邮箱校验失败" : "未保存邮箱");
      return { source: c.source, address, verified: c.verified };
    }),
  }));
  if (request.id) return safe[0] ?? null;
  return { rows: safe, total, googleEnabled };
}
