-- 仅供既有数据库单独授权后由结构所有者执行。新库使用 baseline.sql。
-- 不回填历史用户，不新增邮箱登录凭据，不对外部邮箱施加唯一约束。
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
ALTER TABLE identity.identity_external_identity
  ADD COLUMN email_lookup_hmac varchar(64),
  ADD COLUMN email_ciphertext varchar(768),
  ADD COLUMN email_verified_at timestamptz,
  ADD CONSTRAINT ck_identity_external_identity_email CHECK (
    (email_lookup_hmac IS NULL AND email_ciphertext IS NULL AND email_verified_at IS NULL)
    OR (provider = 'google' AND issuer = 'https://accounts.google.com'
      AND email_lookup_hmac IS NOT NULL AND email_lookup_hmac ~ '^[a-f0-9]{64}$'
      AND email_ciphertext IS NOT NULL AND email_ciphertext LIKE 'v1.%'
      AND email_verified_at IS NOT NULL)
  );
CREATE INDEX ix_identity_external_identity_email ON identity.identity_external_identity(email_lookup_hmac) WHERE email_lookup_hmac IS NOT NULL;
COMMIT;
