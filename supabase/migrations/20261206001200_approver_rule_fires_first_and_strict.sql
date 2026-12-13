-- C-044 (Hares, conditions 1 and the approver-identifier note).
--
-- 1. The approver rule now fires FIRST among the row triggers of each table (name "00_orvanta_..."; the
--    triggers fire in name order, and "0" sorts before every letter). Until now it fired last
--    ("zz_..."), so on a table with its own guard a bare APPROVED insert could be refused by that
--    guard (or normalised away) before the rule ran, and the test could not show that the rule was
--    what refused. With the rule first, the refusal on every table is APPROVAL_APPROVER_REQUIRED.
--    The other guards still run after it and keep their own codes for a row that names an approver.
-- 2. "A recorded approver" is tightened. A value counts only if it is a real identifier: not blank,
--    not a single character or only punctuation, not a placeholder (null, none, n/a, unknown, system,
--    auto, agent, bot, pending, approved, ... or the "unverified user" label the site uses for a
--    caller it could not identify). owner_decision_id counts only if it names an existing owner
--    decision (of the same tenant when the row has a tenant).

create or replace function public.orvanta_is_recorded_approver(p_col text, p_value text, p_tenant text default null)
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  v text := btrim(coalesce(p_value, ''));
  v_ok boolean := true;
begin
  if v = '' or char_length(v) < 2 or v ~ '^[\s[:punct:]]+$' then
    return false;
  end if;
  if lower(v) in ('null', 'none', 'nil', 'n/a', 'na', 'nan', 'undefined', 'unknown', 'anonymous', 'system', 'auto', 'automatic',
                  'agent', 'ai', 'bot', 'tbd', 'todo', 'pending', 'approved', 'true', 'false', 'default',
                  'مستخدم غير موثّق', 'مستخدم غير موثق', 'غير معروف', 'نظام', 'النظام', 'تلقائي') then
    return false;
  end if;
  if p_col = 'owner_decision_id' then
    if to_regclass('public.company_owner_decisions') is null then
      return false;
    end if;
    execute 'select exists (select 1 from public.company_owner_decisions d where d.id = $1 and ($2 is null or d.tenant_id = $2))'
      into v_ok using v, nullif(btrim(coalesce(p_tenant, '')), '');
  end if;
  return coalesce(v_ok, false);
end
$$;
revoke all on function public.orvanta_is_recorded_approver(text, text, text) from public, anon, authenticated;
grant execute on function public.orvanta_is_recorded_approver(text, text, text) to service_role;

create or replace function public.orvanta_require_recorded_approver()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_new jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  v_col text;
  v_moves boolean := false;
begin
  -- An upsert of a row that already exists fires BEFORE INSERT with the proposed row; read the
  -- stored row so re-saving an already-APPROVED row (an archive mark, an edit) is not a new approval.
  if tg_op = 'INSERT' and v_new ? 'id' and (
       upper(coalesce(v_new ->> 'status', '')) = 'APPROVED'
    or upper(coalesce(v_new ->> 'approval_status', '')) = 'APPROVED'
    or upper(coalesce(v_new ->> 'decision_status', '')) = 'APPROVED') then
    execute format('select to_jsonb(t) from %I.%I t where t.id::text = $1 limit 1', tg_table_schema, tg_table_name)
      into v_old using v_new ->> 'id';
    v_old := coalesce(v_old, '{}'::jsonb);
  end if;
  foreach v_col in array array['status', 'approval_status', 'decision_status'] loop
    if upper(coalesce(v_new ->> v_col, '')) = 'APPROVED'
       and upper(coalesce(v_old ->> v_col, '')) <> 'APPROVED' then
      v_moves := true;
    end if;
  end loop;
  if not v_moves then
    return new;
  end if;
  foreach v_col in array array['approved_by', 'decided_by', 'approver_id', 'reviewed_by', 'owner_decision_id'] loop
    if public.orvanta_is_recorded_approver(v_col, v_new ->> v_col, v_new ->> 'tenant_id') then
      return new;
    end if;
  end loop;
  raise exception 'APPROVAL_APPROVER_REQUIRED: %.% cannot be written as APPROVED without a recorded approver (approved_by / decided_by / approver_id / reviewed_by / owner_decision_id)',
    tg_table_schema, tg_table_name using errcode = 'P0001';
end
$$;
revoke all on function public.orvanta_require_recorded_approver() from public, anon, authenticated;

create or replace function public.orvanta_install_approver_rule()
returns integer
language plpgsql
set search_path = public
as $$
declare
  r record;
  v_count integer := 0;
begin
  perform set_config('client_min_messages', 'warning', true); -- drop trigger if exists is chatty
  for r in
    select distinct c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    join pg_type ty on ty.oid = a.atttypid
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and not c.relispartition
      and a.attname in ('status', 'approval_status', 'decision_status')
      and (ty.typcategory in ('S', 'E'))
  loop
    execute format('drop trigger if exists zz_orvanta_require_recorded_approver on public.%I', r.relname);
    execute format('drop trigger if exists "00_orvanta_require_recorded_approver" on public.%I', r.relname);
    execute format('create trigger "00_orvanta_require_recorded_approver" before insert or update on public.%I for each row execute function public.orvanta_require_recorded_approver()', r.relname);
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;
revoke all on function public.orvanta_install_approver_rule() from public, anon, authenticated;
grant execute on function public.orvanta_install_approver_rule() to service_role;

select public.orvanta_install_approver_rule();

-- Coverage (bridge ?view=closure and the tests): the rule is installed AND no other row trigger that
-- fires on insert or update sorts ahead of it, so it is the first thing to see a new row.
drop function if exists public.orvanta_approver_rule_coverage();
create function public.orvanta_approver_rule_coverage()
returns table (table_name text, status_columns text[], approver_columns text[], rule_installed boolean, rule_first boolean, status_types text[])
language sql
stable
security definer
set search_path = public
as $$
  select c.relname::text,
         array(select a.attname::text from pg_attribute a
               where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                 and a.attname in ('status', 'approval_status', 'decision_status') order by 1),
         array(select a.attname::text from pg_attribute a
               where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                 and a.attname in ('approved_by', 'decided_by', 'approver_id', 'reviewed_by', 'owner_decision_id') order by 1),
         exists (select 1 from pg_trigger tg
                 where tg.tgrelid = c.oid and tg.tgname = '00_orvanta_require_recorded_approver' and not tg.tgisinternal and tg.tgenabled <> 'D'),
         not exists (select 1 from pg_trigger tg
                     where tg.tgrelid = c.oid and not tg.tgisinternal and tg.tgenabled <> 'D'
                       and (tg.tgtype & 1) = 1 and (tg.tgtype & 2) = 2        -- row-level, BEFORE
                       and ((tg.tgtype & 4) = 4 or (tg.tgtype & 16) = 16)     -- insert or update
                       and tg.tgname collate "C" < '00_orvanta_require_recorded_approver' collate "C"),
         array(select format_type(a.atttypid, null) from pg_attribute a
               where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                 and a.attname in ('status', 'approval_status', 'decision_status') order by a.attname)
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
    and exists (select 1 from pg_attribute a join pg_type ty on ty.oid = a.atttypid
                where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                  and a.attname in ('status', 'approval_status', 'decision_status')
                  and ty.typcategory in ('S', 'E'))
  order by 1;
$$;
revoke all on function public.orvanta_approver_rule_coverage() from public, anon, authenticated;
grant execute on function public.orvanta_approver_rule_coverage() to service_role;
