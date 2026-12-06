\set ON_ERROR_STOP on

-- Rollback-only. C-044 (migration 20261206000800): no table can be written with an APPROVED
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

-- 1. Coverage: every table with a status-like column has the rule.
do $$
declare
  v_missing text;
  v_total integer;
begin
  select count(*), string_agg(table_name, ', ') filter (where not rule_installed)
    into v_total, v_missing
  from public.orvanta_approver_rule_coverage();
  if v_missing is not null then
    raise exception 'C-044: rule missing on: %', v_missing;
  end if;
  if v_total < 4 then
    raise exception 'C-044: expected the rule on the core tables, found % tables', v_total;
  end if;
  foreach v_missing in array array['financial_transactions', 'company_approvals', 'company_ideas', 'projects', 'tasks'] loop
    if not exists (select 1 from public.orvanta_approver_rule_coverage() c where c.table_name = v_missing and c.rule_installed) then
      raise exception 'C-044: rule missing on core table %', v_missing;
    end if;
  end loop;
end
$$;

-- 2. Per table: INSERT ... APPROVED with no approver is never stored as APPROVED. The rule is the
--    last row trigger and runs before NOT NULL / CHECK, so a bare insert either fails on the rule
--    (or on an earlier approval guard), or reaches the constraints only after a normalizer moved
--    the status off APPROVED. An enum with no APPROVED label (22P02) cannot hold it at all.
do $$
declare
  r record;
  v_col text;
  v_status text;
  v_tested integer := 0;
  v_by_rule integer := 0;
begin
  for r in select * from public.orvanta_approver_rule_coverage() loop
    foreach v_col in array r.status_columns loop
      begin
        execute format('insert into public.%I (%I) values (%L) returning %I::text', r.table_name, v_col, 'APPROVED', v_col) into v_status;
        if upper(coalesce(v_status, '')) = 'APPROVED' then
          raise exception 'C-044: %.% stored APPROVED without an approver', r.table_name, v_col;
        end if;
        raise exception 'C-044-ROLLBACK';
      exception when others then
        if sqlerrm like 'C-044:%' then raise; end if;
        if sqlerrm like '%APPROVAL_APPROVER_REQUIRED%' then v_by_rule := v_by_rule + 1; end if;
      end;
      v_tested := v_tested + 1;
    end loop;
  end loop;
  if v_by_rule = 0 then
    raise exception 'C-044: the rule never fired on a bare APPROVED insert';
  end if;
  raise notice 'C-044: APPROVED without an approver refused on % status columns (% by the rule itself)', v_tested, v_by_rule;
end
$$;

-- 2b. The core tables, explicitly (financial rows, approval requests, ideas, projects, steps).
do $$
declare
  v_t text;
  v_status text;
begin
  foreach v_t in array array['financial_transactions', 'company_approvals', 'company_ideas', 'projects', 'tasks'] loop
    begin
      if v_t = 'projects' then
        execute format('insert into public.%I (approval_status, approved_budget) values (%L, 0) returning approval_status', v_t, 'APPROVED') into v_status;
      else
        execute format('insert into public.%I (status) values (%L) returning status', v_t, 'APPROVED') into v_status;
      end if;
      if upper(coalesce(v_status, '')) = 'APPROVED' then
        raise exception 'C-044: % stored APPROVED without an approver', v_t;
      end if;
      raise exception 'C-044-ROLLBACK';
    exception when others then
      if sqlerrm like 'C-044:%' then raise; end if;
      raise notice 'C-044: % refused: %', v_t, left(sqlerrm, 120);
    end;
  end loop;
end
$$;

-- 3. The update path and the allowed cases, on a scratch table with the same trigger.
create table pg_temp.c044_scratch (id text primary key, status text, approval_status text, approved_by text, decided_by text);
create trigger zz_orvanta_require_recorded_approver before insert or update on pg_temp.c044_scratch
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
alter table pg_temp.c044_scratch disable trigger zz_orvanta_require_recorded_approver;
insert into pg_temp.c044_scratch (id, status) values ('legacy', 'APPROVED');
alter table pg_temp.c044_scratch enable trigger zz_orvanta_require_recorded_approver;
insert into pg_temp.c044_scratch (id, status) values ('legacy', 'APPROVED') on conflict (id) do update set status = excluded.status;
select pg_temp.expect_error($q$insert into pg_temp.c044_scratch (id, status) values ('legacy-2', 'APPROVED') on conflict (id) do update set status = excluded.status$q$, 'APPROVAL_APPROVER_REQUIRED');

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
