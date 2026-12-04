\set ON_ERROR_STOP on

-- Rollback-only. Owner-execution policy (5/12): an employee closes a
-- real-world step with evidence; spend, external sends and legal signatures
-- still need the Chairman's confirmation with proof. Every row written here
-- belongs to a test tenant and is rolled back.

begin;

create function pg_temp.expect_error(p_sql text, p_expected text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_expected or sqlerrm like '%' || p_expected || '%' then
      return;
    end if;
    raise exception 'expected % from [%], got: %', p_expected, left(p_sql, 140), sqlerrm;
  end;
  raise exception 'expected % from [%], but it succeeded', p_expected, left(p_sql, 140);
end
$$;

do $$
declare
  v_tenant text := 'orvanta-owner-policy-regression';
  v_project uuid := gen_random_uuid();
  v_evidence jsonb := '{"executedBy":"fahad","evidenceNote":"اختير المصنع ووثّق القرار","evidenceDoneOn":"2026-12-05"}'::jsonb;
  v_status text;
  v_reopened integer;
begin
  insert into public.projects (id, tenant_id, name, request, status)
  values (v_project, v_tenant, 'Owner policy regression', 'Owner executes', 'ACTIVE');
  insert into public.tasks (id, tenant_id, project_id, title, status, priority, metadata)
  select 'owner-policy-' || letter, v_tenant, v_project, 'Real-world step ' || letter, 'IN_PROGRESS', 'MEDIUM', meta
  from (values
    ('a', '{"executionKind":"REAL_WORLD"}'::jsonb),
    ('b', '{"executionKind":"REAL_WORLD","requiresChairman":"none"}'::jsonb),
    ('c', '{"executionKind":"REAL_WORLD","requiresChairman":"external_send"}'::jsonb),
    ('d', '{"executionKind":"REAL_WORLD","requiresChairman":"legal_signature"}'::jsonb),
    ('e', '{"executionKind":"REAL_WORLD","requiresFunding":true}'::jsonb),
    ('f', '{"executionKind":"REAL_WORLD","estimatedCostSAR":500}'::jsonb),
    ('g', '{"executionKind":"REAL_WORLD","requiresChairman":"legal_signature"}'::jsonb)
  ) as t(letter, meta);

  -- No evidence: refused, as before.
  perform pg_temp.expect_error(format('update public.tasks set status = %L where id = %L', 'DONE', 'owner-policy-a'), 'cannot be DONE');
  -- Evidence without the date, or a note too short: refused.
  perform pg_temp.expect_error(format('update public.tasks set status = %L, metadata = metadata || %L::jsonb where id = %L', 'DONE', '{"executedBy":"fahad","evidenceNote":"اختير المصنع ووثّق القرار"}', 'owner-policy-a'), 'cannot be DONE');
  perform pg_temp.expect_error(format('update public.tasks set status = %L, metadata = metadata || %L::jsonb where id = %L', 'DONE', '{"executedBy":"fahad","evidenceNote":"تم","evidenceDoneOn":"2026-12-05"}', 'owner-policy-a'), 'cannot be DONE');

  -- The employee's evidence closes an ordinary real-world step.
  update public.tasks set status = 'DONE', metadata = metadata || v_evidence where id = 'owner-policy-a';
  update public.tasks set status = 'DONE', metadata = metadata || v_evidence where id = 'owner-policy-b';
  select status into v_status from public.tasks where id = 'owner-policy-b';
  if v_status <> 'DONE' then raise exception 'evidence did not close an ordinary real-world step'; end if;

  -- The Chairman's categories, and any step that spends money, refuse the employee's evidence.
  perform pg_temp.expect_error(format('update public.tasks set status = %L, metadata = metadata || %L::jsonb where id = %L', 'DONE', v_evidence, 'owner-policy-c'), 'cannot be DONE');
  perform pg_temp.expect_error(format('update public.tasks set status = %L, metadata = metadata || %L::jsonb where id = %L', 'DONE', v_evidence, 'owner-policy-d'), 'cannot be DONE');
  perform pg_temp.expect_error(format('update public.tasks set status = %L, metadata = metadata || %L::jsonb where id = %L', 'DONE', v_evidence, 'owner-policy-e'), 'cannot be DONE');
  perform pg_temp.expect_error(format('update public.tasks set status = %L, metadata = metadata || %L::jsonb || %L::jsonb where id = %L', 'DONE', v_evidence, '{"requiresChairman":"none"}', 'owner-policy-f'), 'cannot be DONE');

  -- ... and close with the Chairman's confirmation and proof, as before.
  update public.tasks set status = 'DONE', metadata = metadata || '{"ownerConfirmed":true,"proofNote":"وقّع رئيس المجلس العقد"}'::jsonb where id = 'owner-policy-g';

  -- The honesty sweep keeps every step closed by either path.
  select public.orvanta_reopen_unproven_real_tasks(v_tenant) into v_reopened;
  if v_reopened <> 0 then raise exception 'the honesty sweep reopened % properly closed steps', v_reopened; end if;
  -- A DONE step whose evidence is later stripped is reopened.
  update public.tasks set metadata = metadata - 'evidenceNote' where id = 'owner-policy-b';
  select public.orvanta_reopen_unproven_real_tasks(v_tenant) into v_reopened;
  if v_reopened <> 1 then raise exception 'the honesty sweep reopened % steps, expected 1', v_reopened; end if;
end
$$;

rollback;
