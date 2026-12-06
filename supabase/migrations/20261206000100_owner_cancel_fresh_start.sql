-- Owner order 5/12/2026 ("cancel every earlier idea and project; today is the
-- company's fresh start"). Additive and idempotent; nothing is deleted.
--  1. CANCELLED becomes a legal status for tasks, projects and ideas (only when a
--     status check exists and does not already allow it).
--  2. Projects keep who cancelled them, when, the note and the decision id.
--  3. company_owner_decisions: the owner's decisions in his own words, append-only.
--  4. company_settings: simple key/value settings (the company start date).

do $$
declare
  r record;
  v_def text;
begin
  for r in
    select c.conrelid::regclass::text as tbl, c.conname, pg_get_constraintdef(c.oid) as def
    from pg_constraint c
    where c.contype = 'c'
      and c.conrelid in (
        to_regclass('public.tasks'), to_regclass('public.projects'), to_regclass('public.company_ideas')
      )
      and pg_get_constraintdef(c.oid) ~ '\mstatus\M'
      and pg_get_constraintdef(c.oid) ~ 'ARRAY\['
      and pg_get_constraintdef(c.oid) not like '%CANCELLED%'
      and pg_get_constraintdef(c.oid) not like '%approval_status%'
  loop
    v_def := regexp_replace(r.def, 'ARRAY\[', 'ARRAY[''CANCELLED''::text, ');
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
    execute format('alter table %s add constraint %I %s', r.tbl, r.conname, v_def);
  end loop;
end $$;

alter table public.projects add column if not exists cancelled_at timestamptz;
alter table public.projects add column if not exists cancelled_by text;
alter table public.projects add column if not exists cancel_note text;
alter table public.projects add column if not exists cancel_decision_id text;

create table if not exists public.company_owner_decisions (
  id text primary key,
  tenant_id text not null,
  decided_by text not null default 'owner',
  decision_text text not null,
  decided_on date not null,
  source text not null,
  relayed_by text,
  effects jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists company_owner_decisions_tenant_idx
  on public.company_owner_decisions (tenant_id, decided_on desc, created_at desc);

create table if not exists public.company_settings (
  tenant_id text not null,
  key text not null,
  value jsonb not null,
  set_by text,
  note text,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, key)
);

alter table public.company_owner_decisions enable row level security;
alter table public.company_settings enable row level security;
drop policy if exists server_only_no_client_access on public.company_owner_decisions;
create policy server_only_no_client_access on public.company_owner_decisions
  for all to anon, authenticated using (false) with check (false);
drop policy if exists server_only_no_client_access on public.company_settings;
create policy server_only_no_client_access on public.company_settings
  for all to anon, authenticated using (false) with check (false);
revoke all on table public.company_owner_decisions from anon, authenticated, public;
revoke all on table public.company_settings from anon, authenticated, public;
grant select, insert, update, delete on table public.company_owner_decisions to service_role;
grant select, insert, update, delete on table public.company_settings to service_role;

-- The owner's decisions are a record: they are never edited or removed.
create or replace function public.company_owner_decisions_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'OWNER_DECISIONS_APPEND_ONLY';
end
$$;
revoke all on function public.company_owner_decisions_append_only() from public, anon, authenticated;

drop trigger if exists company_owner_decisions_no_change on public.company_owner_decisions;
create trigger company_owner_decisions_no_change
  before update or delete on public.company_owner_decisions
  for each row execute function public.company_owner_decisions_append_only();

-- A cancelled task or project is a read-only archive: it cannot be reopened and a
-- cancelled project cannot hold an approved budget. Reopening is a deliberate
-- act by migration, never a side effect of a sweep, a form or a script.
create or replace function public.orvanta_cancelled_task_is_archive()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.status = 'CANCELLED' and new.status is distinct from 'CANCELLED' then
    raise exception 'CANCELLED_IS_ARCHIVE: task % was cancelled by the owner and cannot be reopened', old.id
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

create or replace function public.orvanta_cancelled_project_is_archive()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.status = 'CANCELLED' and new.status is distinct from 'CANCELLED' then
    raise exception 'CANCELLED_IS_ARCHIVE: project % was cancelled by the owner and cannot be reopened', old.id
      using errcode = 'P0001';
  end if;
  if new.status = 'CANCELLED' and coalesce(new.approved_budget, 0) > 0 then
    raise exception 'CANCELLED_IS_ARCHIVE: a cancelled project holds no approved budget' using errcode = 'P0001';
  end if;
  return new;
end
$$;
revoke all on function public.orvanta_cancelled_task_is_archive() from public, anon, authenticated;
revoke all on function public.orvanta_cancelled_project_is_archive() from public, anon, authenticated;

drop trigger if exists orvanta_cancelled_is_archive on public.tasks;
create trigger orvanta_cancelled_is_archive
  before update of status on public.tasks
  for each row execute function public.orvanta_cancelled_task_is_archive();

drop trigger if exists orvanta_cancelled_is_archive on public.projects;
create trigger orvanta_cancelled_is_archive
  before update of status, approved_budget on public.projects
  for each row execute function public.orvanta_cancelled_project_is_archive();
