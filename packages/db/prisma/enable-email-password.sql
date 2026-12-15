-- 仅用于已有六表的环境，需单独授权后由结构管理角色执行。空库直接使用 baseline.sql。
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE identity.identity_email_credential
  ADD COLUMN password_hash varchar(128),
  ADD CONSTRAINT ck_identity_email_credential_password CHECK (password_hash IS NULL OR password_hash ~ '^s1:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{43}$');
ALTER TABLE identity.identity_email_challenge
  ADD COLUMN purpose varchar(16) NOT NULL DEFAULT 'login',
  ADD COLUMN reset_token_hash varchar(64),
  ADD CONSTRAINT ck_identity_email_challenge_purpose CHECK (purpose IN ('login','register','reset')),
  ADD CONSTRAINT ck_identity_email_challenge_ticket CHECK (reset_token_hash IS NULL OR (purpose = 'reset' AND reset_token_hash ~ '^[a-f0-9]{64}$'));
COMMIT;
