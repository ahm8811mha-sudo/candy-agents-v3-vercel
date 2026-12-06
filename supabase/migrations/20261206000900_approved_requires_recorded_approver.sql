-- C-044 (owner order 6/12/2026, relayed by Sultan): no row in any table can be written with an
-- APPROVED status unless it names the person who approved it.
--
-- One trigger function, installed on every public table that has a status-like column
-- (status, approval_status, decision_status). It fires on INSERT and on an UPDATE that moves a
-- status column to APPROVED (a row that is already APPROVED and keeps that status is left as
-- it is; closing it to CANCELLED is always allowed). The approver must be non-blank in at least
-- one recorded-approver column the table has: approved_by, decided_by, approver_id, reviewed_by,
-- owner_decision_id. A table with none of those columns cannot hold a new APPROVED row at all.
-- The trigger is named to fire last among the row triggers, after the normalizers (an APPROVED
-- project asking for money without a decision is stored as PENDING), and before NOT NULL / CHECK.
-- Tables created later get the rule by running public.orvanta_install_approver_rule().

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
  v_approver text;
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
    v_approver := btrim(coalesce(v_new ->> v_col, ''));
    if v_approver <> '' then
      return new;
    end if;
  end loop;
  raise exception 'APPROVAL_APPROVER_REQUIRED: %.% cannot be written as APPROVED without a recorded approver (approved_by / decided_by / approver_id / reviewed_by / owner_decision_id)',
    tg_table_schema, tg_table_name using errcode = 'P0001';
end
$$;
revoke all on function public.orvanta_require_recorded_approver() from public, anon, authenticated;

-- Tables that legitimately record approvals get an approved_by column if they have no approver
-- column yet, so an approval can be recorded there (the app now fills it).
do $$
declare
  t text;
begin
  foreach t in array array['company_ideas', 'tasks', 'projects', 'business_actions', 'ceo_office_items',
                           'decision_packets', 'employee_work_orders', 'employee_purchase_orders',
                           'employee_payables', 'purchase_orders', 'workflow_instances'] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I add column if not exists approved_by text', t);
    end if;
  end loop;
end
$$;

create or replace function public.orvanta_install_approver_rule()
returns integer
language plpgsql
set search_path = public
as $$
declare
  r record;
  v_count integer := 0;
begin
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
    execute format('create trigger zz_orvanta_require_recorded_approver before insert or update on public.%I for each row execute function public.orvanta_require_recorded_approver()', r.relname);
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;
revoke all on function public.orvanta_install_approver_rule() from public, anon, authenticated;
grant execute on function public.orvanta_install_approver_rule() to service_role;

select public.orvanta_install_approver_rule();

-- Coverage, for the bridge verification (?view=closure): every table with a status-like column,
-- whether the rule is installed, and the approver columns it can use.
create or replace function public.orvanta_approver_rule_coverage()
returns table (table_name text, status_columns text[], approver_columns text[], rule_installed boolean)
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
                 where tg.tgrelid = c.oid and tg.tgname = 'zz_orvanta_require_recorded_approver' and not tg.tgisinternal)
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

-- The analysis route and the idea generator stop until the owner orders otherwise (C-044).
-- Stored as a company setting so the app reads it on every request; the bridge action
-- intake_freeze reverses it. Written for every tenant that has settings.
do $$
begin
  if to_regclass('public.company_settings') is not null then
    insert into public.company_settings (tenant_id, key, value, set_by, note, updated_at)
    select distinct s.tenant_id, 'company.intake_freeze',
      jsonb_build_object('frozen', true, 'since', '2026-12-06', 'covers', jsonb_build_array('analyze', 'daily_idea', 'opportunity_radar'),
                         'order', 'قفل لي كل المعاملات اللي موجودة في النظام… اعتبرها شركة جديدة', 'note', 'مغلق بأمر المالك 6/12/2026 — شركة جديدة'),
      'owner (relayed by sultan)', 'مغلق بأمر المالك 6/12/2026 — شركة جديدة', now()
    from public.company_settings s
    on conflict (tenant_id, key) do nothing;
  end if;
end
$$;
