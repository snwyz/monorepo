-- 身份基线之后单独授权执行一次。运行进程不执行本文件。
BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE SCHEMA planning;
CREATE SCHEMA platform;
REVOKE ALL ON SCHEMA planning, platform FROM PUBLIC;

CREATE TABLE planning.planning_route_plan (
  id uuid CONSTRAINT pk_planning_route_plan PRIMARY KEY,
  owner_id uuid NOT NULL CONSTRAINT fk_planning_route_plan_owner REFERENCES identity.identity_user(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  name varchar(200) NOT NULL CONSTRAINT ck_planning_route_plan_name CHECK (length(btrim(name)) > 0),
  strategy varchar(32) NOT NULL CONSTRAINT ck_planning_route_plan_strategy CHECK (strategy IN ('highway','avoid-highway')),
  version bigint NOT NULL DEFAULT 1 CONSTRAINT ck_planning_route_plan_version CHECK (version BETWEEN 1 AND 9007199254740991),
  forked_from_plan_id uuid,
  forked_from_revision_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT uq_planning_route_plan_owner UNIQUE (id,owner_id),
  CONSTRAINT ck_planning_route_plan_source CHECK ((forked_from_plan_id IS NULL) = (forked_from_revision_id IS NULL) AND forked_from_plan_id <> id)
);
CREATE INDEX ix_planning_route_plan_catalog ON planning.planning_route_plan(owner_id,updated_at DESC,id DESC) WHERE deleted_at IS NULL;
CREATE INDEX ix_planning_route_plan_source ON planning.planning_route_plan(forked_from_plan_id,forked_from_revision_id);
CREATE INDEX ix_planning_route_plan_owner ON planning.planning_route_plan(owner_id);

CREATE TABLE planning.planning_route_revision (
  id uuid CONSTRAINT pk_planning_route_revision PRIMARY KEY,
  plan_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  version bigint NOT NULL CONSTRAINT ck_planning_route_revision_version CHECK (version BETWEEN 1 AND 9007199254740991),
  schema_version integer NOT NULL DEFAULT 1 CONSTRAINT ck_planning_route_revision_schema_version CHECK (schema_version = 1),
  snapshot jsonb NOT NULL CONSTRAINT ck_planning_route_revision_snapshot CHECK (jsonb_typeof(snapshot)='object' AND octet_length(snapshot::text) <= 262144),
  change_source varchar(16) NOT NULL CONSTRAINT ck_planning_route_revision_change_source CHECK (change_source IN ('user','fork','restore','deletion')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_planning_route_revision_intent CHECK (change_source='deletion' OR
    (snapshot ?& ARRAY['provider','scope','strategy','name'] AND
     snapshot->>'scope' IN ('one-way','round-trip') AND snapshot->>'provider' IN ('amap','tencent'))),
  CONSTRAINT fk_planning_route_revision_plan FOREIGN KEY(plan_id,owner_id) REFERENCES planning.planning_route_plan(id,owner_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT uq_planning_route_revision_version UNIQUE(plan_id,version),
  CONSTRAINT uq_planning_route_revision_source UNIQUE(plan_id,id),
  CONSTRAINT uq_planning_route_revision_owner UNIQUE(plan_id,id,owner_id)
);
ALTER TABLE planning.planning_route_plan
  ADD CONSTRAINT fk_planning_route_plan_source FOREIGN KEY(forked_from_plan_id,forked_from_revision_id)
    REFERENCES planning.planning_route_revision(plan_id,id) ON DELETE SET NULL ON UPDATE RESTRICT,
  ADD CONSTRAINT fk_planning_route_plan_current FOREIGN KEY(id,version)
    REFERENCES planning.planning_route_revision(plan_id,version) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE planning.planning_control_point (
  plan_id uuid NOT NULL,
  version bigint NOT NULL,
  point_id varchar(128) NOT NULL,
  position integer NOT NULL CONSTRAINT ck_planning_control_point_position CHECK (position >= 0),
  name varchar(200) NOT NULL,
  address varchar(1000) NOT NULL,
  latitude numeric(9,6) NOT NULL CONSTRAINT ck_planning_control_point_latitude CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9,6) NOT NULL CONSTRAINT ck_planning_control_point_longitude CHECK (longitude BETWEEN -180 AND 180),
  coordinate_system varchar(16) NOT NULL DEFAULT 'gcj02' CONSTRAINT ck_planning_control_point_coordinate_system CHECK (coordinate_system='gcj02'),
  travel_mode_to_next varchar(16) NOT NULL CONSTRAINT ck_planning_control_point_travel_mode_to_next CHECK (travel_mode_to_next IN ('driving','cycling','walking')),
  CONSTRAINT pk_planning_control_point PRIMARY KEY(plan_id,version,point_id),
  CONSTRAINT uq_planning_control_point_position UNIQUE(plan_id,version,position),
  CONSTRAINT fk_planning_control_point_revision FOREIGN KEY(plan_id,version) REFERENCES planning.planning_route_revision(plan_id,version) ON DELETE CASCADE ON UPDATE RESTRICT
);

CREATE TABLE planning.planning_route_share (
  id uuid CONSTRAINT pk_planning_route_share PRIMARY KEY,
  plan_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  token_hash varchar(64) NOT NULL CONSTRAINT ck_planning_route_share_token_hash CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  allow_fork boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT ck_planning_route_share_expiry CHECK (expires_at IS NULL OR expires_at > created_at),
  CONSTRAINT uq_planning_route_share_token UNIQUE(token_hash),
  CONSTRAINT fk_planning_route_share_revision FOREIGN KEY(plan_id,revision_id,owner_id) REFERENCES planning.planning_route_revision(plan_id,id,owner_id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX ix_planning_route_share_plan ON planning.planning_route_share(plan_id,revision_id,owner_id);
CREATE TABLE platform.platform_idempotency_record (
  actor_id uuid NOT NULL CONSTRAINT fk_platform_idempotency_record_actor REFERENCES identity.identity_user(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  operation varchar(32) NOT NULL,
  idempotency_key uuid NOT NULL,
  request_hash varchar(64) NOT NULL CONSTRAINT ck_platform_idempotency_record_request_hash CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  result_ref jsonb NOT NULL CONSTRAINT ck_platform_idempotency_record_result_ref CHECK (jsonb_typeof(result_ref)='object' AND octet_length(result_ref::text) <= 1024),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT pk_platform_idempotency_record PRIMARY KEY(actor_id,operation,idempotency_key)
);
CREATE INDEX ix_platform_idempotency_record_expiry ON platform.platform_idempotency_record(expires_at);
REVOKE ALL ON ALL TABLES IN SCHEMA planning,platform FROM PUBLIC;
-- 运行账号名称因环境而异，按设计卡另授最小权限。
COMMIT;
