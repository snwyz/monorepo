// 每条语句仅绑定一个 JSON 参数，运行连接固定到本机管理库，时间以毫秒在 API 边界转换。
const payload =
  "input AS (SELECT convert_from(decode($1,'base64'),'UTF8')::jsonb AS p)";

export const writeBatch = `
WITH ${payload}, task AS (
  INSERT INTO deployment.deployment_task AS t
    (id,kind,source_image,target,stage,result,started_at,observed_at,finished_at)
  SELECT (p->>'id')::uuid,p->>'kind',p->>'source',p->>'target',p->>'stage',p->>'result',
         to_timestamp((p#>>'{events,0,at}')::bigint/1000.0),
         to_timestamp((p->>'observedAt')::bigint/1000.0),
         to_timestamp((p->>'finishedAt')::bigint/1000.0)
  FROM input
  ON CONFLICT (id) DO UPDATE SET stage=excluded.stage,result=excluded.result,
    observed_at=excluded.observed_at,finished_at=excluded.finished_at
  WHERE t.result IS NULL AND t.kind=excluded.kind AND t.target=excluded.target
  RETURNING id
), steps AS (
  INSERT INTO deployment.deployment_step (task_id,step,position,started_at)
  SELECT task.id,e->>'step',pos,to_timestamp((e->>'at')::bigint/1000.0)
  FROM task,input,jsonb_array_elements(p->'events') WITH ORDINALITY AS items(e,pos)
  ON CONFLICT (task_id,step) DO NOTHING
)
INSERT INTO deployment.deployment_log (task_id,step,seq,logged_at,level,message)
SELECT task.id,l->>'step',(l->>'seq')::integer,to_timestamp((l->>'at')::bigint/1000.0),
       l->>'level',l->>'message'
FROM task,input,jsonb_array_elements(p->'lines') l
ON CONFLICT (task_id,step,seq) DO NOTHING`;

export const listTasks = `
WITH ${payload}, page AS (
  SELECT t.* FROM deployment.deployment_task t,input
  WHERE (started_at,id) < (
    coalesce(to_timestamp((p->>'at')::bigint/1000.0),'infinity'::timestamptz),
    coalesce((p->>'id')::uuid,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
  ORDER BY started_at DESC,id DESC LIMIT 11
)
SELECT json_build_object(
  'id',t.id,'kind',t.kind,'source',t.source_image,'target',t.target,'stage',t.stage,'result',t.result,
  'observedAt',(extract(epoch FROM t.observed_at)*1000)::bigint,
  'finishedAt',(extract(epoch FROM t.finished_at)*1000)::bigint,
  'events',(SELECT json_agg(json_build_object('step',s.step,
    'at',(extract(epoch FROM s.started_at)*1000)::bigint) ORDER BY s.position)
    FROM deployment.deployment_step s WHERE s.task_id=t.id))
FROM page t ORDER BY started_at DESC,id DESC`;

export const listLogs = `
WITH ${payload}
SELECT json_build_object('seq',seq,'level',level,'message',message,
  'at',(extract(epoch FROM logged_at)*1000)::bigint)
FROM deployment.deployment_log,input
WHERE task_id=(p->>'id')::uuid AND step=p->>'step'
  AND seq < coalesce((p->>'before')::bigint,2147483648)
  AND (NOT (p->>'errorsOnly')::boolean OR level='error')
ORDER BY seq DESC LIMIT 201`;
