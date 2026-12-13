\set ON_ERROR_STOP on

-- Rollback-only. C-044 (migrations 20261206000900, 20261206001200): no table can be written with an APPROVED
-- status without a recorded approver. Proven per table: every public table with a status-like
-- column carries the rule, and an INSERT of APPROVED with no approver fails on each of them.
-- The update path and the allowed cases are proven on a scratch table with the same trigger.

begin;
set search_path = public, extensions, pg_temp;

create function pg_temp.expect_error(p_sql text, p_expected text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_expected or sqlerrm like '%' || p_expected || '%' then return; end if;
    raise exception 'expected % from [%], got: %', p_expected, left(p_sql, 160), sqlerrm;
  end;
  raise exception 'expected % from [%], but it succeeded', p_expected, left(p_sql, 160);
end
$$;

-- 1. Coverage: every table with a status-like column has the rule, and the rule is the FIRST row trigger
--    that sees an insert or update (so it is the rule, not another guard, that refuses a bare APPROVED).
do $$
declare
  v_missing text;
  v_total integer;
  v_core text;
begin
  select count(*), string_agg(table_name, ', ') filter (where not rule_installed)
    into v_total, v_missing
  from public.orvanta_approver_rule_coverage();
  if v_missing is not null then
    raise exception 'C-044: rule missing on: %', v_missing;
  end if;
  select string_agg(table_name, ', ') into v_missing from public.orvanta_approver_rule_coverage() where not rule_first;
  if v_missing is not null then
    raise exception 'C-044: another row trigger fires before the rule on: %', v_missing;
  end if;
  if v_total < 4 then
    raise exception 'C-044: expected the rule on the core tables, found % tables', v_total;
  end if;
  foreach v_core in array array['financial_transactions', 'company_approvals', 'company_ideas', 'projects', 'tasks', 'business_actions'] loop
    if to_regclass('public.' || v_core) is not null and not exists (select 1 from public.orvanta_approver_rule_coverage() c where c.table_name = v_core and c.rule_installed and c.rule_first) then
      raise exception 'C-044: rule missing (or not first) on core table %', v_core;
    end if;
  end loop;
  raise notice 'C-044 coverage: % tables carry the rule, all of them first', v_total;
end
$$;

-- 2. Per table and per status column: INSERT ... APPROVED with no approver must be refused by THE RULE,
--    with its exact code APPROVAL_APPROVER_REQUIRED. The only other outcome allowed is that the column
--    is an enum / domain that cannot hold the label APPROVED at all (refused before any trigger as an
--    invalid value); each of those is listed. Anything else (a different error, or a row stored) fails.
--    Row counts of every covered table are compared in the same transaction, before and after.
create table pg_temp.c044_result (table_name text, column_name text, outcome text, detail text);

create function pg_temp.c044_counts() returns jsonb language plpgsql as $$
declare
  r record;
  v_out jsonb := '{}'::jsonb;
  v_n bigint;
begin
  for r in select c.table_name from public.orvanta_approver_rule_coverage() c order by 1 loop
    execute format('select count(*) from public.%I', r.table_name) into v_n;
    v_out := v_out || jsonb_build_object(r.table_name, v_n);
  end loop;
  return v_out;
end
$$;

do $$
declare
  r record;
  v_col text;
  v_code text;
  v_msg text;
  v_before jsonb := pg_temp.c044_counts();
  v_after jsonb;
  v_unexpected text;
begin
  for r in select * from public.orvanta_approver_rule_coverage() order by table_name loop
    foreach v_col in array r.status_columns loop
      begin
        execute format('insert into public.%I (%I) values (%L)', r.table_name, v_col, 'APPROVED');
        raise exception 'C-044-NOT-REFUSED: the insert was accepted';
      exception when others then
        get stacked diagnostics v_code = returned_sqlstate, v_msg = message_text;
        if v_msg like 'APPROVAL_APPROVER_REQUIRED:%' then
          insert into pg_temp.c044_result values (r.table_name, v_col, 'APPROVAL_APPROVER_REQUIRED', null);
        elsif v_code in ('22P02', '23514') and v_msg ~* '(enum|domain)' then
          insert into pg_temp.c044_result values (r.table_name, v_col, 'TYPE_CANNOT_HOLD_APPROVED', left(v_msg, 120));
        else
          insert into pg_temp.c044_result values (r.table_name, v_col, 'UNEXPECTED', v_code || ': ' || left(v_msg, 160));
        end if;
      end;
    end loop;
  end loop;

  for r in select * from pg_temp.c044_result order by table_name, column_name loop
    raise notice 'C-044 result table=% column=% outcome=% %', r.table_name, r.column_name, r.outcome, case when r.detail is null then '' else ' (' || r.detail || ')' end;
  end loop;

  select string_agg(table_name || '.' || column_name || ' -> ' || detail, '; ') into v_unexpected from pg_temp.c044_result where outcome = 'UNEXPECTED';
  if v_unexpected is not null then
    raise exception 'C-044: not refused by the rule: %', v_unexpected;
  end if;

  v_after := pg_temp.c044_counts();
  if v_before is distinct from v_after then
    raise exception 'C-044: row counts changed while the refused inserts ran: before % after %', v_before, v_after;
  end if;
  raise notice 'C-044 summary: % status columns on % tables tried; % refused by APPROVAL_APPROVER_REQUIRED, % cannot hold APPROVED; row counts of % tables unchanged',
    (select count(*) from pg_temp.c044_result), (select count(distinct table_name) from pg_temp.c044_result),
    (select count(*) from pg_temp.c044_result where outcome = 'APPROVAL_APPROVER_REQUIRED'),
    (select count(*) from pg_temp.c044_result where outcome = 'TYPE_CANNOT_HOLD_APPROVED'),
    (select count(*) from jsonb_object_keys(v_after));
end
$$;

-- 2b. The core tables must be among the ones refused by the rule itself (not "cannot hold APPROVED").
do $$
declare
  v_core text;
begin
  foreach v_core in array array['financial_transactions', 'company_approvals', 'company_ideas', 'projects', 'tasks', 'business_actions'] loop
    if to_regclass('public.' || v_core) is not null and not exists (select 1 from pg_temp.c044_result x where x.table_name = v_core and x.outcome = 'APPROVAL_APPROVER_REQUIRED') then
      raise exception 'C-044: core table % was not refused by APPROVAL_APPROVER_REQUIRED', v_core;
    end if;
  end loop;
  if (select count(distinct table_name) from pg_temp.c044_result where outcome = 'APPROVAL_APPROVER_REQUIRED') < 5 then
    raise exception 'C-044: fewer than five tables proved the rule';
  end if;
end
$$;

-- 3. The update path and the allowed cases, on a scratch table with the same trigger.
create table pg_temp.c044_scratch (id text primary key, status text, approval_status text, approved_by text, decided_by text);
create trigger "00_orvanta_require_recorded_approver" before insert or update on pg_temp.c044_scratch
  for each row execute function public.orvanta_require_recorded_approver();

insert into pg_temp.c044_scratch (id, status) values ('p1', 'PENDING');
insert into pg_temp.c044_scratch (id, status, approved_by) values ('ok1', 'APPROVED', 'أحمد ناصر الأحمد');
insert into pg_temp.c044_scratch (id, status, decided_by) values ('ok2', 'APPROVED', 'owner');
select pg_temp.expect_error($q$update pg_temp.c044_scratch set status = 'APPROVED' where id = 'p1'$q$, 'APPROVAL_APPROVER_REQUIRED');
select pg_temp.expect_error($q$update pg_temp.c044_scratch set approval_status = 'APPROVED' where id = 'p1'$q$, 'APPROVAL_APPROVER_REQUIRED');
select pg_temp.expect_error($q$update pg_temp.c044_scratch set status = 'APPROVED', approved_by = '   ' where id = 'p1'$q$, 'APPROVAL_APPROVER_REQUIRED');
select pg_temp.expect_error($q$insert into pg_temp.c044_scratch (id, status) values ('x', 'approved')$q$, 'APPROVAL_APPROVER_REQUIRED');
update pg_temp.c044_scratch set status = 'APPROVED', approved_by = 'owner' where id = 'p1';
-- Closing an approved row is always allowed; an already-approved row can be edited.
update pg_temp.c044_scratch set status = 'CANCELLED' where id = 'ok1';
update pg_temp.c044_scratch set decided_by = 'owner (edited)' where id = 'ok2';
-- A legacy APPROVED row with no approver: re-saving it by upsert (an archive mark) is not a new
-- approval and passes; a fresh id with the same shape is refused.
alter table pg_temp.c044_scratch disable trigger "00_orvanta_require_recorded_approver";
insert into pg_temp.c044_scratch (id, status) values ('legacy', 'APPROVED');
alter table pg_temp.c044_scratch enable trigger "00_orvanta_require_recorded_approver";
insert into pg_temp.c044_scratch (id, status) values ('legacy', 'APPROVED') on conflict (id) do update set status = excluded.status;
select pg_temp.expect_error($q$insert into pg_temp.c044_scratch (id, status) values ('legacy-2', 'APPROVED') on conflict (id) do update set status = excluded.status$q$, 'APPROVAL_APPROVER_REQUIRED');

-- 3b. The approver must be a real identifier: placeholders, one character and punctuation do not count, in any
--     approver column; an owner_decision_id counts only when it names an existing owner decision.
do $$
declare
  v_bad text;
begin
  foreach v_bad in array array['system', 'SYSTEM', 'unknown', 'n/a', 'null', 'none', 'auto', 'agent', 'bot', 'pending', 'approved', 'x', '-', '...', 'مستخدم غير موثّق', 'النظام'] loop
    if public.orvanta_is_recorded_approver('approved_by', v_bad) then
      raise exception 'C-044: "%" was accepted as an approver', v_bad;
    end if;
  end loop;
  foreach v_bad in array array['owner', 'أحمد ناصر الأحمد', 'CEO', 'role:cfo'] loop
    if not public.orvanta_is_recorded_approver('decided_by', v_bad) then
      raise exception 'C-044: "%" was refused as an approver', v_bad;
    end if;
  end loop;
  if public.orvanta_is_recorded_approver('owner_decision_id', 'od-c044-does-not-exist') then
    raise exception 'C-044: an owner_decision_id that names no owner decision was accepted';
  end if;
end
$$;
select pg_temp.expect_error($q$insert into pg_temp.c044_scratch (id, status, approved_by) values ('ph1', 'APPROVED', 'system')$q$, 'APPROVAL_APPROVER_REQUIRED');
select pg_temp.expect_error($q$insert into pg_temp.c044_scratch (id, status, approved_by, decided_by) values ('ph2', 'APPROVED', 'n/a', 'x')$q$, 'APPROVAL_APPROVER_REQUIRED');
insert into pg_temp.c044_scratch (id, status, approved_by, decided_by) values ('ph3', 'APPROVED', 'unknown', 'owner');

-- 4. The analysis route and idea generator are stopped (company.intake_freeze) wherever settings exist.
do $$
begin
  if exists (select 1 from public.company_settings) and not exists (
    select 1 from public.company_settings where key = 'company.intake_freeze' and (value ->> 'frozen')::boolean
  ) then
    raise exception 'C-044: company.intake_freeze is not set';
  end if;
end
$$;

rollback;
