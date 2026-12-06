\set ON_ERROR_STOP on

-- Rollback-only. Owner order 5/12: CANCELLED is a legal status, the owner's
-- decision record is append-only, and the company start date is a setting.
begin;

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
create function pg_temp.record_owner(p_id text, p_tenant text, p_by text, p_text text, p_on date, p_source text) returns void
language plpgsql set search_path = public, extensions as $h$
declare
  v_secret text; v_at text := '2026-12-05T06:43:10.000Z'; v_hash text := repeat('cd', 32); v_payload text; v_att text;
begin
  select sec.secret into v_secret from orvanta_private.owner_decision_secret sec where sec.k = 'hmac';
  v_payload := public.orvanta_owner_decision_payload(p_id, p_tenant, p_by, p_on, 'OWNER_DEVICE', v_hash, 'regression/1.0', '203.0.113.10', v_at, p_text, public.orvanta_owner_decision_amount('{}'::jsonb));
  v_att := encode(hmac(v_payload::bytea, v_secret::bytea, 'sha256'), 'hex');
  perform public.orvanta_record_owner_decision(p_id, p_tenant, p_by, p_text, p_on, p_source, null, '{}'::jsonb, 'OWNER_DEVICE', v_hash, 'regression/1.0', '203.0.113.10', v_at, v_att);
end
$h$;

do $$
declare
  v_tenant text := 'orvanta-cancel-regression';
  v_project uuid := gen_random_uuid();
begin
  insert into public.projects (id, tenant_id, name, request, status)
  values (v_project, v_tenant, 'Cancel regression', 'x', 'ACTIVE');
  insert into public.tasks (id, tenant_id, project_id, title, status, priority, metadata)
  values ('cancel-reg-a', v_tenant, v_project, 'Step', 'IN_PROGRESS', 'MEDIUM', '{}'::jsonb);

  update public.tasks set status = 'CANCELLED' where id = 'cancel-reg-a';
  update public.projects set status = 'CANCELLED', cancelled_at = now(), cancelled_by = 'owner',
    cancel_note = 'ملغى بأمر المالك 5/12/2026 — بداية جديدة', cancel_decision_id = 'od-test' where id = v_project;
  if (select status from public.projects where id = v_project) <> 'CANCELLED' then raise exception 'project not cancelled'; end if;

  perform pg_temp.expect_error('update public.tasks set status = ''TODO'' where id = ''cancel-reg-a''', 'CANCELLED_IS_ARCHIVE');
  perform pg_temp.expect_error(format('update public.projects set status = %L where id = %L', 'ACTIVE', v_project), 'CANCELLED_IS_ARCHIVE');
  perform pg_temp.expect_error(format('update public.projects set approved_budget = 100 where id = %L', v_project), 'CANCELLED_IS_ARCHIVE');

  perform pg_temp.record_owner('od-test', v_tenant, 'أحمد ناصر الأحمد', 'نص القرار', date '2026-12-05', 'Ahmad in Sultan chat');
  perform pg_temp.expect_error('update public.company_owner_decisions set decision_text = ''x'' where id = ''od-test''', 'OWNER_DECISIONS_APPEND_ONLY');
  perform pg_temp.expect_error('delete from public.company_owner_decisions where id = ''od-test''', 'OWNER_DECISIONS_APPEND_ONLY');

  insert into public.company_settings (tenant_id, key, value) values (v_tenant, 'company_start_date', '"2026-12-05"'::jsonb);
  if (select value #>> '{}' from public.company_settings where tenant_id = v_tenant and key = 'company_start_date') <> '2026-12-05' then
    raise exception 'start date not stored';
  end if;
end $$;

rollback;
