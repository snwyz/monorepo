import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { expect, it } from "vitest";
import { localDatabaseUrl } from "../server/database";
import { directory, overview } from "../server/directory";
import { editRecord } from "../server/edit";
import { loginDevices } from "../server/login-devices";
import { hash } from "../server/backend";
import { createPostgresIdentityRepository } from "../../backend/src/modules/identity-access/infrastructure/postgres-identity-repository";

it.skipIf(process.env.ROADBOOK_LOCAL_DEVICE_TEST !== "1")("本机设备归并、活跃时间与下线隔离，测试数据全部回滚", async () => {
  const pool = new Pool({ connectionString: localDatabaseUrl });
  const db = await pool.connect();
  try {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    expect((await db.query("SELECT current_database() db")).rows[0].db).toBe("roadbook_dev");
    const before = await overview(db);
    const id = randomUUID(), other = randomUUID();
    await db.query("INSERT INTO identity.identity_user(id,display_name) VALUES ($1,'设备测试甲'),($2,'设备测试乙')", [id, other]);
    async function issue(user: string, label: string | null, state = "active") {
      const token = hash(randomUUID());
      await db.query(`INSERT INTO identity.identity_auth_session
        (id,user_id,token_hash,login_proof_hash,created_at,expires_at,revoked_at,device_hash,device_label,last_seen_at)
        VALUES ($1,$2,$3,$4,now()-interval '1 hour',
          now() + CASE WHEN $5='expired' THEN -interval '1 minute' ELSE interval '1 day' END,
          CASE WHEN $5='revoked' THEN now() END,$6,$7,
          CASE WHEN $7::varchar IS NOT NULL THEN now()-interval '10 minutes' END)`,
        [randomUUID(), user, token, hash(randomUUID()), state, label && hash(label), label]);
      return token;
    }
    const first = await issue(id, "Chrome");
    const phone = await issue(id, "Safari");
    const separate = await issue(other, "Chrome");
    await issue(id, "过期", "expired");
    await issue(id, "已撤销", "revoked");
    await issue(id, null);
    const lookup = () => directory(db, { action: "user", id }, 0, "1".repeat(64), "2".repeat(64));
    expect(await lookup()).toMatchObject({ devices: 2, unknownSessions: 1 });
    const device = async () => (await loginDevices(db, id, 0)).rows.find(row => row.label === "Chrome")!;
    const edit = { entity: "device" as const, id, stamp: (await device()).stamp, values: {} };
    const preview = await editRecord(db, edit, randomUUID(), false);
    expect(preview.changes[0].before).toContain("1 个有效会话");
    // 将仓储的内部事务映射为保存点，走真实签发路径，外层事务始终回滚。
    const subject = randomUUID();
    await db.query(`INSERT INTO identity.identity_external_identity(id,user_id,provider,issuer,subject)
      VALUES ($1,$2,'google','https://accounts.google.com',$3)`, [randomUUID(), id, subject]);
    const boundaries = new Map([
      ["BEGIN", "SAVEPOINT login"], ["COMMIT", "RELEASE SAVEPOINT login"], ["ROLLBACK", "ROLLBACK TO SAVEPOINT login"],
    ]);
    const repo = createPostgresIdentityRepository({
      query: db.query.bind(db),
      connect: async () => ({
        query: (sql: string, args?: unknown[]) => db.query(boundaries.get(sql) ?? sql, args),
        release() {},
      }),
    } as unknown as Pool, () => undefined);
    const second = hash(randomUUID());
    await repo.loginGoogle(subject, "设备测试甲", {
      tokenHash: second, proofHash: hash(randomUUID()), expiresAt: new Date(Date.now() + 3600_000),
      device: { label: "Chrome", hashFor: user => { expect(user).toBe(id); return hash("Chrome"); } },
    });
    expect((await overview(db)).devices).toBe(before.devices! + 3);
    expect((await loginDevices(db, id, 0)).total).toBe(2);
    expect((await device()).sessions).toBe(2);
    await expect(editRecord(db, edit, randomUUID(), true)).rejects.toThrow("设备登录状态已变化");
    edit.stamp = (await device()).stamp;
    await expect(editRecord(db, { ...edit, id: other }, randomUUID(), true)).rejects.toThrow("设备登录状态已变化");
    expect(await repo.findSession(first)).toMatchObject({ id });
    const touched = await db.query("SELECT last_seen_at=now() recent FROM identity.identity_auth_session WHERE token_hash=$1", [first]);
    expect(touched.rows[0].recent).toBe(true);
    await editRecord(db, edit, randomUUID(), true);
    expect(await repo.findSession(first)).toBeNull();
    expect(await repo.findSession(second)).toBeNull();
    expect(await repo.findSession(phone)).toMatchObject({ id });
    expect(await repo.findSession(separate)).toMatchObject({ id: other });
    expect(await lookup()).toMatchObject({ devices: 1, unknownSessions: 1 });
  } finally {
    await db.query("ROLLBACK");
    db.release();
    await pool.end();
  }
});
