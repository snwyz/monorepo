import type { ClientBase } from "pg";

export async function supportsLoginDevices(db: Pick<ClientBase, "query">): Promise<boolean> {
  const { rows } = await db.query<{ devices: boolean }>(`
    SELECT count(*) = 3 AS devices FROM pg_catalog.pg_attribute
    WHERE attrelid = 'identity.identity_auth_session'::regclass AND NOT attisdropped
      AND attname IN ('device_hash', 'device_label', 'last_seen_at')`);
  return rows[0].devices;
}
