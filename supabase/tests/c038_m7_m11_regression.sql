\set ON_ERROR_STOP on

-- Rollback-only. C-038: M7 (bundle default PENDING), CEO-office follow-ups
-- close when a project is cancelled, and M11 (T12–T14) owner-decision attestation.

begin;
set search_path = public, extensions, pg_temp;

create function pg_temp.expect_error(p_sql text, p_expected text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_expected or sqlerrm like '%' || p_expected || '%' then return; end if;
    raise exception 'expected % from [%], got: %', p_expected, left(p_sql, 140), sqlerrm;
  end;
  raise exception 'expected % from [%], but it succeeded', p_expected, left(p_sql, 140);
end
$$;

select public.orvanta_install_owner_decision_secret('c038-test-owner-decision-hmac-secret-ok');

-- M7: the function default is PENDING, not APPROVED.
do $$
declare
  v_def text := pg_get_functiondef('public.orvanta_create_execution_bundle(jsonb)'::regprocedure);
begin
  if v_def not like '%approvalStatus%), %' || quote_literal('PENDING') || '%'
     and v_def not like '%approvalStatus%PENDING%' then
    raise exception 'M7: execution bundle still defaults approval_status away from PENDING';
  end if;
  if v_def like '%approvalStatus'', ''APPROVED''%' or v_def like '%approvalStatus'', "APPROVED"%' then
    raise exception 'M7: execution bundle still contains the APPROVED default';
  end if;
end
$$;

-- CEO-office follow-ups: existing items on a cancelled project are closed, not deleted;
-- and cancelling a project from here on closes them with the cancellation note.
do $$
declare
  v_tenant text := 'orvanta-ceo-cancel-regression';
  v_id uuid := gen_random_uuid();
  v_item text := 'ceo-item-reg-1';
  v_status text;
  v_notes text;
begin
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status)
  values (v_id, v_tenant, 'Follow-up', 'x', 'ACTIVE', 0, 0, 'PENDING');
  insert into public.ceo_office_items (id, item_type, title, owner_role, status, notes, metadata, tenant_id)
  values (v_item, 'EXECUTION_REVIEW', 'متابعة تنفيذ: اختبار', 'CEO Office', 'PENDING_APPROVAL', 'بند قائم',
          jsonb_build_object('project_id', v_id::text), v_tenant);

  update public.projects
  set status = 'CANCELLED', approved_budget = 0, approval_status = 'CANCELLED',
      cancel_note = 'ملغى بأمر المالك 5/12/2026 — بداية جديدة', cancel_decision_id = 'od-test'
  where id = v_id;

  select status, notes into v_status, v_notes from public.ceo_office_items where id = v_item;
  if v_status <> 'CANCELLED' then raise exception 'CEO item not cancelled, got %', v_status; end if;
  if v_notes not like '%ملغى بأمر المالك 5/12/2026 — بداية جديدة%' then
    raise exception 'CEO item missing cancellation note: %', v_notes;
  end if;
  if v_notes not like '%بند قائم%' then
    raise exception 'CEO item notes were overwritten instead of appended: %', v_notes;
  end if;
  if not exists (select 1 from public.ceo_office_items where id = v_item) then
    raise exception 'CEO item was deleted';
  end if;
end
$$;

-- T12: a valid decision records all five fields; decided_by comes from the session, not a constant.
do $$ -- hmac via pgcrypto
declare
  v_tenant text := 'orvanta-m11-regression';
  -- secret is already installed
  v_secret text;
  v_at text := '2026-12-06T07:41:00.000Z';
  v_hash text := repeat('11', 32);
  v_payload text;
  v_att text;
  v_row public.company_owner_decisions;
begin
  select sec.secret into v_secret from orvanta_private.owner_decision_secret sec where sec.k = 'hmac';
  v_payload := public.orvanta_owner_decision_payload(
    'od-t12', v_tenant, 'أحمد ناصر الأحمد', date '2026-12-06',
    'OWNER_DEVICE', v_hash, 'Mozilla/5.0 Chairman-Test', '203.0.113.25', v_at,
    'أعتمد', public.orvanta_owner_decision_amount(jsonb_build_object('amountSAR', 100)));
  v_att := encode(hmac(v_payload::bytea, v_secret::bytea, 'sha256'), 'hex');
  perform public.orvanta_record_owner_decision(
    'od-t12', v_tenant, 'أحمد ناصر الأحمد', 'أعتمد', date '2026-12-06', 'site', null,
    jsonb_build_object('kind', 'PROJECT_BUDGET_APPROVAL', 'projectId', 'p-t12', 'amountSAR', 100),
    'OWNER_DEVICE', v_hash, 'Mozilla/5.0 Chairman-Test', '203.0.113.25', v_at, v_att);
  select * into v_row from public.company_owner_decisions where id = 'od-t12';
  if v_row.auth_method is distinct from 'OWNER_DEVICE'
     or v_row.session_id_hash is distinct from v_hash
     or v_row.user_agent is distinct from 'Mozilla/5.0 Chairman-Test'
     or v_row.ip_address is distinct from '203.0.113.25'
     or v_row.authenticated_at is null
     or v_row.decided_by is distinct from 'أحمد ناصر الأحمد'
     or v_row.auth_legacy is not false then
    raise exception 'T12: missing auth fields: % % % % % %', v_row.auth_method, v_row.session_id_hash, v_row.user_agent, v_row.ip_address, v_row.authenticated_at, v_row.decided_by;
  end if;
  -- T16: the raw token is not in the row (the test token never appears).
  if to_jsonb(v_row)::text like '%orvanta_owner_access%' or to_jsonb(v_row)::text like '%raw-cookie-token%' then
    raise exception 'T16: a raw token or cookie appeared in the stored row';
  end if;
end
$$;

-- T13: a decision without auth method/session is rejected.
do $$
begin
  perform pg_temp.expect_error(
    $q$insert into public.company_owner_decisions (id, tenant_id, decided_by, decision_text, decided_on, source)
       values ('od-t13', 'orvanta-m11-regression', 'session', 'x', date '2026-12-06', 't')$q$,
    'OWNER_DECISION');
  perform set_config('orvanta.owner_attestation_ok', '1', true);
  perform pg_temp.expect_error(
    $q$insert into public.company_owner_decisions (id, tenant_id, decided_by, decision_text, decided_on, source, auth_method)
       values ('od-t13b', 'orvanta-m11-regression', 'session', 'x', date '2026-12-06', 't', 'OWNER_DEVICE')$q$,
    'OWNER_DECISION_AUTH_REQUIRED');
  -- Every field present and the RPC flag set: only the method (and name) can refuse it. A bridge or
  -- system key is not an owner session, and a name outside the allow-list is not an owner.
  perform pg_temp.expect_error(
    $q$insert into public.company_owner_decisions (id, tenant_id, decided_by, decision_text, decided_on, source, auth_method, session_id_hash, user_agent, ip_address, authenticated_at)
       values ('od-t13c', 'orvanta-m11-regression', 'أحمد ناصر الأحمد', 'x', date '2026-12-06', 't', 'SYSTEM_KEY', repeat('33', 32), 'ua', '203.0.113.1', now())$q$,
    'OWNER_DECISION_AUTH_METHOD_INVALID');
  perform pg_temp.expect_error(
    $q$insert into public.company_owner_decisions (id, tenant_id, decided_by, decision_text, decided_on, source, auth_method, session_id_hash, user_agent, ip_address, authenticated_at)
       values ('od-t13d', 'orvanta-m11-regression', 'session', 'x', date '2026-12-06', 't', 'OWNER_DEVICE', repeat('33', 32), 'ua', '203.0.113.1', now())$q$,
    'OWNER_DECISION_NOT_ALLOWED');
  perform set_config('orvanta.owner_attestation_ok', '', true);
  perform pg_temp.expect_error(
    $q$select public.orvanta_record_owner_decision('od-t13e', 'orvanta-m11-regression', 'أحمد ناصر الأحمد', 'x', date '2026-12-06', 't', null, '{}'::jsonb,
         'BRIDGE_KEY', repeat('33', 32), 'ua', '203.0.113.1', '2026-12-06T07:00:00.000Z', repeat('0', 64))$q$,
    'OWNER_DECISION_AUTH_METHOD_INVALID');
end
$$;

-- T14: the service key alone cannot write an owner decision (no insert, no unattested RPC, no secret).
do $$
begin
  perform set_config('role', 'service_role', true);
  perform pg_temp.expect_error(
    $q$insert into public.company_owner_decisions (id, tenant_id, decided_by, decision_text, decided_on, source)
       values ('od-t14', 'orvanta-m11-regression', 'session', 'x', date '2026-12-06', 't')$q$,
    'permission denied');
  perform pg_temp.expect_error(
    $q$select public.orvanta_record_owner_decision(
      'od-t14', 'orvanta-m11-regression', 'أحمد ناصر الأحمد', 'x', date '2026-12-06', 't', null, '{}'::jsonb,
      'OWNER_DEVICE', repeat('22', 32), 'ua', '203.0.113.1', '2026-12-06T07:00:00.000Z', '00')$q$,
    'OWNER_DECISION_ATTESTATION_INVALID');
  perform pg_temp.expect_error(
    $q$select public.orvanta_install_owner_decision_secret('cccccccccccccccccccccccccccccccc') $q$,
    'permission denied');
  perform pg_temp.expect_error(
    $q$select secret from orvanta_private.owner_decision_secret$q$,
    'permission denied');
  perform set_config('role', 'postgres', true);
end
$$;

rollback;
