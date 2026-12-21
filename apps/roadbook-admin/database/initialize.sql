-- 仅用于首次初始化本机管理库。禁止作为服务启动脚本。
\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_database() <> 'postgres' OR current_user <> 'roadbook_admin'
     OR inet_client_addr() IS NOT NULL OR NOT EXISTS (SELECT FROM pg_database WHERE datname='roadbook_dev')
     OR EXISTS (SELECT FROM pg_database WHERE datname IN ('roadbook_admin','roadbook_production'))
     OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('roadbook_release_owner','roadbook_release_runtime'))
  THEN RAISE EXCEPTION '本机管理库初始化前置条件不符'; END IF;
END $$;
BEGIN;
CREATE ROLE roadbook_release_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE roadbook_release_runtime LOGIN PASSWORD NULL NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 4;
COMMIT;
CREATE DATABASE roadbook_admin OWNER roadbook_release_owner TEMPLATE template0;
REVOKE ALL ON DATABASE roadbook_admin FROM PUBLIC;
GRANT CONNECT ON DATABASE roadbook_admin TO roadbook_release_runtime;
\connect roadbook_admin
BEGIN;
SET LOCAL ROLE roadbook_release_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA deployment AUTHORIZATION roadbook_release_owner;
CREATE TABLE deployment.deployment_task (
  id uuid CONSTRAINT pk_deployment_task PRIMARY KEY,
  kind text NOT NULL,
  source_image text NOT NULL,
  target text NOT NULL,
  stage varchar(500) NOT NULL,
  result text,
  started_at timestamptz NOT NULL,
  observed_at timestamptz NOT NULL,
  finished_at timestamptz,
  CONSTRAINT ck_deployment_task_source CHECK (source_image='' OR source_image ~ '^sha256:[0-9a-f]{64}$'),
  CONSTRAINT ck_deployment_task_target CHECK (
    (kind='publish' AND target ~ '^[0-9a-f]{40}$') OR (kind='rollback' AND target ~ '^sha256:[0-9a-f]{64}$')),
  CONSTRAINT ck_deployment_task_result CHECK (result IN ('success','restored','failed','aborted','unknown')),
  CONSTRAINT ck_deployment_task_finished CHECK ((result IS NULL) = (finished_at IS NULL))
);
CREATE INDEX ix_deployment_task_started ON deployment.deployment_task (started_at DESC, id DESC);
CREATE TABLE deployment.deployment_step (
  task_id uuid NOT NULL,
  step text NOT NULL,
  position smallint NOT NULL,
  started_at timestamptz NOT NULL,
  CONSTRAINT pk_deployment_step PRIMARY KEY (task_id,step),
  CONSTRAINT uq_deployment_step_position UNIQUE (task_id,position),
  CONSTRAINT fk_deployment_step_task FOREIGN KEY (task_id) REFERENCES deployment.deployment_task(id) ON DELETE RESTRICT,
  CONSTRAINT ck_deployment_step_position CHECK (position BETWEEN 1 AND 8),
  CONSTRAINT ck_deployment_step_name CHECK (step IN ('review','types','tests','build','upload','switch','probe','restore'))
);
CREATE TABLE deployment.deployment_log (
  task_id uuid NOT NULL,
  step text NOT NULL,
  seq integer NOT NULL,
  logged_at timestamptz NOT NULL,
  level text NOT NULL,
  message varchar(360) NOT NULL,
  CONSTRAINT pk_deployment_log PRIMARY KEY (task_id,step,seq),
  CONSTRAINT fk_deployment_log_step FOREIGN KEY (task_id,step) REFERENCES deployment.deployment_step(task_id,step) ON DELETE RESTRICT,
  CONSTRAINT ck_deployment_log_seq CHECK (seq > 0),
  CONSTRAINT ck_deployment_log_level CHECK (level IN ('info','success','error'))
);
GRANT USAGE ON SCHEMA deployment TO roadbook_release_runtime;
GRANT SELECT, INSERT ON deployment.deployment_task, deployment.deployment_step, deployment.deployment_log TO roadbook_release_runtime;
GRANT UPDATE (stage,result,observed_at,finished_at) ON deployment.deployment_task TO roadbook_release_runtime;
COMMIT;
