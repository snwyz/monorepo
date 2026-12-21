import type { ClientBase } from "pg";

// 结构升级独立于发版。旧库不引用新列，查询工具也能明确报告未启用。
export async function supportsGoogleEmail(connection: Pick<ClientBase, "query">): Promise<boolean> {
  const result = await connection.query<{ enabled: boolean }>(`
    SELECT count(*) = 3 AS enabled FROM pg_catalog.pg_attribute
    WHERE attrelid = 'identity.identity_external_identity'::regclass AND NOT attisdropped
      AND attname IN ('email_lookup_hmac', 'email_ciphertext', 'email_verified_at')`);
  return result.rows[0].enabled;
}
