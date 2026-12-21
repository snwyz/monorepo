-- 2026-10-14 新基线：仅允许空库初始化；无旧数据导入、升级或演示数据。
BEGIN;
-- 非空库直接拒绝；不能将本文件当作在旧库旁增建新表的升级脚本。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('public', 'information_schema'))
     OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public')
     OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public')
     OR EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public') THEN
    RAISE EXCEPTION '当前基线只允许空库初始化' USING ERRCODE = '55000';
  END IF;
END $$;
CREATE SCHEMA identity;

CREATE TABLE identity.identity_user (
  id uuid NOT NULL,
  display_name varchar(100) NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at timestamptz,
  CONSTRAINT pk_identity_user PRIMARY KEY (id),
  CONSTRAINT ck_identity_user_status CHECK (status IN ('active', 'suspended', 'deletion_pending', 'deleted'))
);

CREATE TABLE identity.identity_external_identity (
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  provider varchar(64) NOT NULL,
  issuer varchar(255) NOT NULL,
  subject varchar(255) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  email_lookup_hmac varchar(64),
  email_ciphertext varchar(768),
  email_verified_at timestamptz,
  CONSTRAINT ck_identity_external_identity_email CHECK (
    (email_lookup_hmac IS NULL AND email_ciphertext IS NULL AND email_verified_at IS NULL)
    OR (provider = 'google' AND issuer = 'https://accounts.google.com'
      AND email_lookup_hmac IS NOT NULL AND email_lookup_hmac ~ '^[a-f0-9]{64}$'
      AND email_ciphertext IS NOT NULL AND email_ciphertext LIKE 'v1.%'
      AND email_verified_at IS NOT NULL)
  ),
  CONSTRAINT pk_identity_external_identity PRIMARY KEY (id),
  CONSTRAINT uq_identity_external_identity_subject UNIQUE (provider, issuer, subject),
  CONSTRAINT fk_identity_external_identity_user FOREIGN KEY (user_id) REFERENCES identity.identity_user(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX ix_identity_external_identity_user ON identity.identity_external_identity(user_id);

CREATE INDEX ix_identity_external_identity_email ON identity.identity_external_identity(email_lookup_hmac) WHERE email_lookup_hmac IS NOT NULL;

CREATE TABLE identity.identity_email_credential (
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  email_lookup_hmac varchar(64) NOT NULL,
  email_ciphertext varchar(768) NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_authenticated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  password_hash varchar(128),
  CONSTRAINT ck_identity_email_credential_password CHECK (password_hash IS NULL OR password_hash ~ '^s1:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{43}$'),
  CONSTRAINT pk_identity_email_credential PRIMARY KEY (id),
  CONSTRAINT uq_identity_email_credential_email UNIQUE (email_lookup_hmac),
  CONSTRAINT uq_identity_email_credential_user UNIQUE (user_id),
  CONSTRAINT fk_identity_email_credential_user FOREIGN KEY (user_id) REFERENCES identity.identity_user(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT ck_identity_email_credential_hash CHECK (email_lookup_hmac ~ '^[a-f0-9]{64}$')
);

CREATE TABLE identity.identity_auth_session (
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  token_hash varchar(64) NOT NULL,
  login_proof_hash varchar(64) NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_identity_auth_session PRIMARY KEY (id),
  CONSTRAINT uq_identity_auth_session_token UNIQUE (token_hash),
  CONSTRAINT uq_identity_auth_session_proof UNIQUE (login_proof_hash),
  CONSTRAINT fk_identity_auth_session_user FOREIGN KEY (user_id) REFERENCES identity.identity_user(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT ck_identity_auth_session_expiry CHECK (expires_at > created_at)
);
CREATE INDEX ix_identity_auth_session_user_expires ON identity.identity_auth_session(user_id, expires_at);
CREATE INDEX ix_identity_auth_session_expires ON identity.identity_auth_session(expires_at);

CREATE TABLE identity.identity_email_challenge (
  id uuid NOT NULL,
  email_lookup_hmac varchar(64) NOT NULL,
  email_ciphertext varchar(768) NOT NULL,
  browser_hash varchar(64) NOT NULL,
  code_digest varchar(64) NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'pending',
  attempt_count integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  purpose varchar(16) NOT NULL DEFAULT 'login',
  reset_token_hash varchar(64),
  CONSTRAINT ck_identity_email_challenge_purpose CHECK (purpose IN ('login','register','reset')),
  CONSTRAINT ck_identity_email_challenge_ticket CHECK (reset_token_hash IS NULL OR (purpose = 'reset' AND reset_token_hash ~ '^[a-f0-9]{64}$')),
  CONSTRAINT pk_identity_email_challenge PRIMARY KEY (id),
  CONSTRAINT ck_identity_email_challenge_status CHECK (status IN ('pending', 'sent', 'unknown', 'failed', 'consumed', 'locked', 'superseded')),
  CONSTRAINT ck_identity_email_challenge_attempts CHECK (attempt_count BETWEEN 0 AND 5),
  CONSTRAINT ck_identity_email_challenge_expiry CHECK (expires_at > created_at),
  CONSTRAINT ck_identity_email_challenge_consumed CHECK ((status = 'consumed') = (consumed_at IS NOT NULL))
);
CREATE INDEX ix_identity_email_challenge_email_created ON identity.identity_email_challenge(email_lookup_hmac, created_at DESC);
CREATE INDEX ix_identity_email_challenge_expires ON identity.identity_email_challenge(expires_at);

-- 每个环境、每个 UTC 日的持久发信预留，不因 Redis 清空、请求超时或发送失败退还。
CREATE TABLE identity.identity_email_budget (
  budget_day date NOT NULL,
  reserved_count integer NOT NULL,
  CONSTRAINT pk_identity_email_budget PRIMARY KEY (budget_day),
  CONSTRAINT ck_identity_email_budget_count CHECK (reserved_count >= 0)
);

-- 运行权限由独立初始化步骤授予；业务进程没有 DDL 权限。
REVOKE ALL ON SCHEMA identity FROM PUBLIC;
REVOKE ALL ON identity.identity_user, identity.identity_external_identity,
  identity.identity_email_credential, identity.identity_auth_session,
  identity.identity_email_challenge, identity.identity_email_budget FROM PUBLIC;
COMMIT;
