import { supportsLoginDevices } from "./login-device-storage";
import { supportsGoogleEmail } from "./google-email-storage";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { AuthError, MAX_CODE_ATTEMPTS, type Account } from "../domain/model";
import type { IdentityRepository, SessionProof, VerifiedGoogleEmail } from "../domain/ports";
import { constantTimeEqual, type ReadMaskedEmail } from "./cryptography";

interface AccountRow {
  id: string;
  display_name: string;
  email_ciphertext: string | null;
  email_lookup_hmac: string | null;
}

export function createPostgresIdentityRepository(pool: Pool, readMaskedEmail: ReadMaskedEmail): IdentityRepository {
  // 旧库可以独立升级，避免每次鉴权都查询结构。
  let deviceSupport: { enabled: boolean; until: number } | undefined;
  async function devicesEnabled(connection: Pool | PoolClient) {
    if (!deviceSupport || deviceSupport.until <= Date.now()) {
      deviceSupport = { enabled: await supportsLoginDevices(connection), until: Date.now() + 60_000 };
    }
    return deviceSupport.enabled;
  }

  function projectAccount(row: AccountRow): Account {
    const account: Account = { id: row.id, displayName: row.display_name };
    if (row.email_ciphertext && row.email_lookup_hmac) {
      const masked = readMaskedEmail(row.email_ciphertext, row.email_lookup_hmac);
      if (masked) account.maskedEmail = masked;
    }
    return account;
  }

  async function transaction<T>(work: (connection: PoolClient) => Promise<T>): Promise<T> {
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN");
      await connection.query("SET LOCAL statement_timeout = '5s'");
      await connection.query("SET LOCAL idle_in_transaction_session_timeout = '10s'");
      const value = await work(connection);
      await connection.query("COMMIT");
      return value;
    } catch (error) {
      await connection.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { connection.release(); }
  }
  const lock = (connection: PoolClient, key: string) => connection.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);
  async function issueSession(connection: PoolClient, userId: string, proof: SessionProof): Promise<Account> {
    const user = await connection.query<AccountRow & { status: string }>(`
      SELECT u.id, u.display_name, u.status, c.email_ciphertext, c.email_lookup_hmac
      FROM identity.identity_user u
      LEFT JOIN identity.identity_email_credential c ON c.user_id = u.id
      WHERE u.id = $1 FOR UPDATE OF u`, [userId]);
    if (user.rows[0]?.status !== "active") throw new AuthError("forbidden");
    const device = proof.device && await devicesEnabled(connection) ? proof.device : undefined;
    const args = [randomUUID(), userId, proof.tokenHash, proof.proofHash, proof.expiresAt];
    if (device) args.push(device.hashFor(userId), device.label);
    const inserted = await connection.query(`
      INSERT INTO identity.identity_auth_session
        (id, user_id, token_hash, login_proof_hash, expires_at${device ? ", device_hash, device_label, last_seen_at" : ""})
      VALUES ($1, $2, $3, $4, $5${device ? ", $6, $7, CURRENT_TIMESTAMP" : ""})
      ON CONFLICT (login_proof_hash) DO NOTHING RETURNING id`, args);
    if (!inserted.rowCount) throw new AuthError("expired");
    return projectAccount(user.rows[0]);
  }
  async function createUser(connection: PoolClient, displayName: string): Promise<string> {
    const id = randomUUID();
    await connection.query("INSERT INTO identity.identity_user (id, display_name) VALUES ($1, $2)", [id, displayName]);
    return id;
  }
  async function emailOwner(connection: PoolClient, hash: string) {
    const result = await connection.query<{ user_id: string }>(
      "SELECT user_id FROM identity.identity_email_credential WHERE email_lookup_hmac = $1 FOR UPDATE", [hash]);
    return result.rows[0]?.user_id;
  }
  async function bindEmail(connection: PoolClient, userId: string, hash: string, ciphertext: string) {
    await connection.query(`INSERT INTO identity.identity_email_credential
      (id, user_id, email_lookup_hmac, email_ciphertext) VALUES ($1, $2, $3, $4)`,
      [randomUUID(), userId, hash, ciphertext]);
  }
  // 两种登录都先锁邮箱，再锁 Google 身份。锁内只补缺失的凭据，绝不移动已有归属。
  async function signInGoogle(connection: PoolClient, subject: string, displayName: string,
    proof: SessionProof, email: VerifiedGoogleEmail | undefined, mailboxVerified: boolean) {
    await lock(connection, `google:${subject}`);
    const identity = await connection.query<{ user_id: string }>(
      "SELECT user_id FROM identity.identity_external_identity WHERE provider = 'google' AND issuer = 'https://accounts.google.com' AND subject = $1 FOR UPDATE", [subject]);
    const linked = identity.rows[0]?.user_id;
    if (!email) {
      if (!linked || mailboxVerified) throw new AuthError("google-failed");
      return issueSession(connection, linked, proof);
    }
    const owner = await emailOwner(connection, email.credentialHash);
    if (!email.gmail && !mailboxVerified && (!linked || owner !== linked)) throw new AuthError("google-email-required");
    if (linked && owner && linked !== owner) throw new AuthError("identity-conflict");
    if (linked && !owner) {
      const other = await connection.query("SELECT 1 FROM identity.identity_email_credential WHERE user_id = $1", [linked]);
      if (other.rowCount) throw new AuthError("identity-conflict");
    }
    if (owner && !linked) {
      const other = await connection.query("SELECT 1 FROM identity.identity_external_identity WHERE user_id = $1 AND provider = 'google'", [owner]);
      if (other.rowCount) throw new AuthError("identity-conflict");
    }
    const userId = linked ?? owner ?? await createUser(connection, displayName);
    if (!owner) await bindEmail(connection, userId, email.credentialHash, email.ciphertext);
    if (!linked) {
      await connection.query(`INSERT INTO identity.identity_external_identity (id, user_id, provider, issuer, subject)
        VALUES ($1, $2, 'google', 'https://accounts.google.com', $3)`, [randomUUID(), userId, subject]);
    }
    if (await supportsGoogleEmail(connection)) {
      await connection.query(`UPDATE identity.identity_external_identity
        SET email_lookup_hmac = $2, email_ciphertext = $3, email_verified_at = clock_timestamp()
        WHERE provider = 'google' AND issuer = 'https://accounts.google.com' AND subject = $1 AND user_id = $4`,
      [subject, email.lookup, email.ciphertext, userId]);
    }
    return issueSession(connection, userId, proof);
  }
  interface ChallengeRow {
    email_lookup_hmac: string;
    email_ciphertext: string;
    browser_hash: string;
    code_digest: string;
    status: string;
    attempt_count: number;
    expired: boolean;
  }
  async function withCode<T>(id: string, browserHash: string, codeDigest: string,
    work: (connection: PoolClient, row: ChallengeRow) => Promise<T>): Promise<T> {
    const result = await transaction(async connection => {
      const query = await connection.query<ChallengeRow>("SELECT email_lookup_hmac, email_ciphertext, browser_hash, code_digest, status, attempt_count, expires_at <= clock_timestamp() AS expired FROM identity.identity_email_challenge WHERE id = $1 FOR UPDATE", [id]);
      const challenge = query.rows[0];
      if (!challenge || !constantTimeEqual(challenge.browser_hash, browserHash)) return { error: "invalid-code" as const };
      if (challenge.status === "locked") return { error: "attempt-limit" as const };
      if (challenge.expired || !["pending", "sent", "unknown"].includes(challenge.status)) return { error: "expired" as const };
      if (!constantTimeEqual(challenge.code_digest, codeDigest)) {
        const attempts = challenge.attempt_count + 1;
        await connection.query("UPDATE identity.identity_email_challenge SET attempt_count = $2::integer, status = CASE WHEN $2::integer >= $3::integer THEN 'locked' ELSE status END WHERE id = $1", [id, attempts, MAX_CODE_ATTEMPTS]);
        // 返回错误结果后提交，避免抛错回滚猜测次数。
        return { error: attempts >= MAX_CODE_ATTEMPTS ? "attempt-limit" as const : "invalid-code" as const };
      }
      await lock(connection, `credential:${challenge.email_lookup_hmac}`);
      return { value: await work(connection, challenge) };
    });
    if (result.error) throw new AuthError(result.error);
    return result.value as T;
  }
  const consume = (connection: PoolClient, id: string) => connection.query(
    "UPDATE identity.identity_email_challenge SET status = 'consumed', consumed_at = CURRENT_TIMESTAMP WHERE id = $1", [id]);
  const touch = (connection: PoolClient, userId: string) => connection.query(
    "UPDATE identity.identity_email_credential SET last_authenticated_at = CURRENT_TIMESTAMP WHERE user_id = $1", [userId]);

  return {
    async reserveEmailChallenge(challenge, dailyLimit) {
      await transaction(async connection => {
        await lock(connection, `email:${challenge.emailHash}`);
        const recent = await connection.query("SELECT id FROM identity.identity_email_challenge WHERE email_lookup_hmac = $1 AND created_at > clock_timestamp() - interval '60 seconds' LIMIT 1", [challenge.emailHash]);
        if (recent.rowCount) throw new AuthError("rate-limited", 60);
        const budget = await connection.query("INSERT INTO identity.identity_email_budget (budget_day, reserved_count) VALUES ((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date, 1) ON CONFLICT (budget_day) DO UPDATE SET reserved_count = identity.identity_email_budget.reserved_count + 1 WHERE identity.identity_email_budget.reserved_count < $1 RETURNING reserved_count", [dailyLimit]);
        if (!budget.rowCount) throw new AuthError("rate-limited", 3600);
        await connection.query("UPDATE identity.identity_email_challenge SET status = 'superseded' WHERE email_lookup_hmac = $1 AND status IN ('pending', 'sent', 'unknown')", [challenge.emailHash]);
        await connection.query("INSERT INTO identity.identity_email_challenge (id, email_lookup_hmac, email_ciphertext, browser_hash, code_digest, expires_at) VALUES ($1, $2, $3, $4, $5, $6)", [challenge.id, challenge.emailHash, challenge.emailCiphertext, challenge.browserHash, challenge.codeDigest, challenge.expiresAt]);
      });
    },
    async finishEmailDelivery(id, status) {
      await pool.query("UPDATE identity.identity_email_challenge SET status = $2 WHERE id = $1 AND status = 'pending'", [id, status]);
    },
    async consumeEmailChallenge(id, browserHash, codeDigest, proof) {
      return withCode(id, browserHash, codeDigest, async (connection, challenge) => {
        const existing = await emailOwner(connection, challenge.email_lookup_hmac);
        const userId = existing ?? await createUser(connection, "旅行者");
        if (!existing) await bindEmail(connection, userId, challenge.email_lookup_hmac, challenge.email_ciphertext);
        await touch(connection, userId);
        const account = await issueSession(connection, userId, proof);
        await consume(connection, id);
        return account;
      });
    },
    async loginGoogle(subject, displayName, proof, email, verification) {
      if (verification) {
        return withCode(verification.id, verification.browserHash, verification.digest, async (connection, row) => {
          if (!email || !constantTimeEqual(email.credentialHash, row.email_lookup_hmac)) throw new AuthError("invalid-email");
          const account = await signInGoogle(connection, subject, displayName, proof, email, true);
          await consume(connection, verification.id);
          return account;
        });
      }
      return transaction(async connection => {
        if (email) await lock(connection, `credential:${email.credentialHash}`);
        return signInGoogle(connection, subject, displayName, proof, email, false);
      });
    },
    async findSession(tokenHash) {
      const touch = await devicesEnabled(pool) ? `
        WITH activity AS (
          UPDATE identity.identity_auth_session s SET last_seen_at = CURRENT_TIMESTAMP
          FROM identity.identity_user u
          WHERE s.token_hash = $1 AND s.user_id = u.id AND u.status = 'active'
            AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
            AND s.last_seen_at < CURRENT_TIMESTAMP - interval '5 minutes'
        )` : "";
      const result = await pool.query<AccountRow>(`${touch}
        SELECT u.id, u.display_name, c.email_ciphertext, c.email_lookup_hmac
        FROM identity.identity_auth_session s
        JOIN identity.identity_user u ON u.id = s.user_id
        LEFT JOIN identity.identity_email_credential c ON c.user_id = u.id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL
          AND s.expires_at > clock_timestamp() AND u.status = 'active'`, [tokenHash]);
      return result.rows[0] ? projectAccount(result.rows[0]) : null;
    },
    async revokeSession(tokenHash) {
      await pool.query("UPDATE identity.identity_auth_session SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = $1 AND revoked_at IS NULL", [tokenHash]);
    },
  };
}
