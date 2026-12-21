import { supportsGoogleEmail } from "./google-email-storage";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { AuthError, MAX_CODE_ATTEMPTS, type Account, type EmailPurpose } from "../domain/model";
import type { IdentityRepository, SessionProof } from "../domain/ports";
import { constantTimeEqual, type ReadMaskedEmail } from "./cryptography";

interface AccountRow {
  id: string;
  display_name: string;
  email_ciphertext: string | null;
  email_lookup_hmac: string | null;
}

export function createPostgresIdentityRepository(pool: Pool, readMaskedEmail: ReadMaskedEmail): IdentityRepository {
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
    const inserted = await connection.query("INSERT INTO identity.identity_auth_session (id, user_id, token_hash, login_proof_hash, expires_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (login_proof_hash) DO NOTHING RETURNING id", [randomUUID(), userId, proof.tokenHash, proof.proofHash, proof.expiresAt]);
    if (!inserted.rowCount) throw new AuthError("expired");
    return projectAccount(user.rows[0]);
  }
  async function createUser(connection: PoolClient, displayName: string): Promise<string> {
    const id = randomUUID();
    await connection.query("INSERT INTO identity.identity_user (id, display_name) VALUES ($1, $2)", [id, displayName]);
    return id;
  }
  interface ChallengeRow {
    email_lookup_hmac: string;
    email_ciphertext: string;
    purpose: EmailPurpose;
    browser_hash: string;
    code_digest: string;
    reset_token_hash: string | null;
    status: string;
    attempt_count: number;
    expired: boolean;
  }
  async function withCode<T>(id: string, browserHash: string, codeDigest: string, purpose: EmailPurpose,
    work: (connection: PoolClient, row: ChallengeRow) => Promise<T>): Promise<T> {
    const result = await transaction(async connection => {
      const query = await connection.query<ChallengeRow>("SELECT email_lookup_hmac, email_ciphertext, purpose, reset_token_hash, browser_hash, code_digest, status, attempt_count, expires_at <= clock_timestamp() AS expired FROM identity.identity_email_challenge WHERE id = $1 FOR UPDATE", [id]);
      const challenge = query.rows[0];
      if (!challenge || challenge.purpose !== purpose || !constantTimeEqual(challenge.browser_hash, browserHash)) return { error: "invalid-code" as const };
      if (challenge.status === "locked") return { error: "attempt-limit" as const };
      if (challenge.reset_token_hash || challenge.expired || !["pending", "sent", "unknown"].includes(challenge.status)) return { error: "expired" as const };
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
    "UPDATE identity.identity_email_challenge SET status = 'consumed', consumed_at = CURRENT_TIMESTAMP, reset_token_hash = NULL WHERE id = $1", [id]);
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
        await connection.query("INSERT INTO identity.identity_email_challenge (id, email_lookup_hmac, email_ciphertext, browser_hash, code_digest, expires_at, purpose) VALUES ($1, $2, $3, $4, $5, $6, $7)", [challenge.id, challenge.emailHash, challenge.emailCiphertext, challenge.browserHash, challenge.codeDigest, challenge.expiresAt, challenge.purpose ?? "login"]);
      });
    },
    async finishEmailDelivery(id, status) {
      await pool.query("UPDATE identity.identity_email_challenge SET status = $2 WHERE id = $1 AND status = 'pending'", [id, status]);
    },
    async consumeEmailChallenge(id, browserHash, codeDigest, proof, registrationHash) {
      return withCode(id, browserHash, codeDigest, registrationHash ? "register" : "login", async (connection, challenge) => {
        const existing = await connection.query<{ user_id: string }>("SELECT user_id FROM identity.identity_email_credential WHERE email_lookup_hmac = $1", [challenge.email_lookup_hmac]);
        if (existing.rowCount && registrationHash) throw new AuthError("account-exists");
        const userId = existing.rows[0]?.user_id ?? await createUser(connection, "旅行者");
        if (!existing.rowCount) {
          await connection.query(`INSERT INTO identity.identity_email_credential
            (id, user_id, email_lookup_hmac, email_ciphertext, password_hash) VALUES ($1, $2, $3, $4, $5)`,
            [randomUUID(), userId, challenge.email_lookup_hmac, challenge.email_ciphertext, registrationHash ?? null]);
        }
        await touch(connection, userId);
        const account = await issueSession(connection, userId, proof);
        await consume(connection, id);
        return account;
      });
    },
    async findPasswordHash(emailHash) {
      const result = await pool.query<{ password_hash: string | null }>(
        "SELECT password_hash FROM identity.identity_email_credential WHERE email_lookup_hmac = $1", [emailHash]);
      return result.rows[0]?.password_hash ?? null;
    },
    async loginPassword(emailHash, expectedHash, proof) {
      return transaction(async connection => {
        // 慢哈希在事务外验证，签发会话前持锁复核，避免重置后旧密码仍能登录。
        await lock(connection, `credential:${emailHash}`);
        const result = await connection.query<{ user_id: string }>(
          "SELECT user_id FROM identity.identity_email_credential WHERE email_lookup_hmac = $1 AND password_hash = $2 FOR UPDATE",
          [emailHash, expectedHash]);
        if (!result.rows[0]) throw new AuthError("password-required");
        const userId = result.rows[0].user_id;
        await touch(connection, userId);
        return issueSession(connection, userId, proof);
      });
    },
    async authorizeReset(id, browserHash, codeDigest, ticketHash) {
      await withCode(id, browserHash, codeDigest, "reset", async (connection, challenge) => {
        const found = await connection.query(`SELECT c.user_id FROM identity.identity_email_credential c
          JOIN identity.identity_user u ON u.id = c.user_id WHERE c.email_lookup_hmac = $1 AND u.status = 'active'`, [challenge.email_lookup_hmac]);
        if (!found.rowCount) throw new AuthError("no-account");
        // 验证码仅可换取一次重置许可，不签发会话。再次发码会使此许可同时失效。
        await connection.query("UPDATE identity.identity_email_challenge SET reset_token_hash = $2 WHERE id = $1", [id, ticketHash]);
      });
    },
    async resetPassword(id, browserHash, ticketHash, passwordHash) {
      await transaction(async connection => {
        const result = await connection.query<{ email_lookup_hmac: string }>(`SELECT email_lookup_hmac FROM identity.identity_email_challenge
          WHERE id = $1 AND purpose = 'reset' AND browser_hash = $2 AND reset_token_hash = $3
          AND status IN ('pending','sent','unknown') AND expires_at > clock_timestamp() FOR UPDATE`, [id, browserHash, ticketHash]);
        const emailHash = result.rows[0]?.email_lookup_hmac;
        if (!emailHash) throw new AuthError("expired");
        await lock(connection, `credential:${emailHash}`);
        const owner = await connection.query<{ user_id: string }>(`SELECT c.user_id FROM identity.identity_email_credential c
          JOIN identity.identity_user u ON u.id = c.user_id WHERE c.email_lookup_hmac = $1 AND u.status = 'active' FOR UPDATE`, [emailHash]);
        const userId = owner.rows[0]?.user_id;
        if (!userId) throw new AuthError("forbidden");
        await connection.query("UPDATE identity.identity_email_credential SET password_hash = $2 WHERE user_id = $1", [userId, passwordHash]);
        await connection.query("UPDATE identity.identity_auth_session SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
        await consume(connection, id);
      });
    },
    async loginGoogle(subject, displayName, proof, email) {
      return transaction(async connection => {
        await lock(connection, `google:${subject}`);
        const existing = await connection.query<{ user_id: string }>("SELECT user_id FROM identity.identity_external_identity WHERE provider = 'google' AND issuer = 'https://accounts.google.com' AND subject = $1", [subject]);
        const userId = existing.rows[0]?.user_id ?? await createUser(connection, displayName);
        if (!existing.rowCount) await connection.query("INSERT INTO identity.identity_external_identity (id, user_id, provider, issuer, subject) VALUES ($1, $2, 'google', 'https://accounts.google.com', $3)", [randomUUID(), userId, subject]);
        // 旧库仍可登录。补存与会话同事务，只更新已验签 subject 对应的外部身份。
        if (email && await supportsGoogleEmail(connection)) {
          await connection.query(`UPDATE identity.identity_external_identity
            SET email_lookup_hmac = $2, email_ciphertext = $3, email_verified_at = clock_timestamp()
            WHERE provider = 'google' AND issuer = 'https://accounts.google.com' AND subject = $1 AND user_id = $4`,
          [subject, email.lookup, email.ciphertext, userId]);
        }
        return issueSession(connection, userId, proof);
      });
    },
    async findSession(tokenHash) {
      const result = await pool.query<AccountRow>(`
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
