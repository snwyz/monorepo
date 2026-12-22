-- 既有库仅在单独授权后由结构所有者执行。历史会话不回填。
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
ALTER TABLE identity.identity_auth_session
  ADD COLUMN device_hash varchar(64),
  ADD COLUMN device_label varchar(64),
  ADD COLUMN last_seen_at timestamptz,
  ADD CONSTRAINT ck_identity_auth_session_device CHECK (
    (device_hash IS NULL AND device_label IS NULL AND last_seen_at IS NULL)
    OR (device_hash IS NOT NULL AND device_hash ~ '^[a-f0-9]{64}$'
      AND device_label IS NOT NULL AND length(device_label) > 0 AND last_seen_at IS NOT NULL)
  );
COMMIT;
