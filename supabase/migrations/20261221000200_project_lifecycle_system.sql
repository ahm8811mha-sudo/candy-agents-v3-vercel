-- Project Lifecycle System (Phases 1-3):
-- 1) Lifecycle stage + approval metadata on public.projects
-- 2) Stage-gating, schedule, priority, contact link, and gate override columns on public.tasks
-- 3) Server-only RLS tables: public.project_notes, public.project_revisions, public.project_contacts
-- Additive and idempotent. Zero client-role access on all new tables.

-- 1. Projects lifecycle columns
alter table public.projects
  add column if not exists lifecycle_stage text not null default 'STUDY_READY';

alter table public.projects
  add column if not exists study_approved_at timestamptz;

alter table public.projects
  add column if not exists study_approved_by text;

alter table public.projects
  add column if not exists stage_gating_enabled boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'projects_lifecycle_stage_check'
      and conrelid = 'public.projects'::regclass
  ) then
    alter table public.projects
      add constraint projects_lifecycle_stage_check
      check (lifecycle_stage in ('STUDY_READY', 'REVISION_REQUESTED', 'IN_EXECUTION', 'COMPLETED'));
  end if;
end
$$;

-- 2. Project step / task stage-gating & scheduling columns
alter table public.tasks
  add column if not exists phase_order integer not null default 1;

alter table public.tasks
  add column if not exists phase_label text;

alter table public.tasks
  add column if not exists step_priority text not null default 'P2';

alter table public.tasks
  add column if not exists depends_on_step_ids jsonb not null default '[]'::jsonb;

alter table public.tasks
  add column if not exists scheduled_start_at timestamptz;

alter table public.tasks
  add column if not exists due_at timestamptz;

alter table public.tasks
  add column if not exists contact_id text;

alter table public.tasks
  add column if not exists contact_channel text;

alter table public.tasks
  add column if not exists gate_override_reason text;

alter table public.tasks
  add column if not exists gate_override_by text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'tasks_phase_order_check'
      and conrelid = 'public.tasks'::regclass
  ) then
    alter table public.tasks
      add constraint tasks_phase_order_check
      check (phase_order >= 1);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'tasks_step_priority_check'
      and conrelid = 'public.tasks'::regclass
  ) then
    alter table public.tasks
      add constraint tasks_step_priority_check
      check (step_priority in ('P1', 'P2', 'P3'));
  end if;
end
$$;

create index if not exists tasks_project_phase_idx
  on public.tasks (tenant_id, project_id, phase_order, created_at)
  where project_id is not null;

-- 3. Append-only project notes (owner & team audit trail)
create table if not exists public.project_notes (
  id text primary key,
  tenant_id text not null,
  project_id text not null,
  author_type text not null check (author_type in ('owner', 'agent')),
  author_id text not null,
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists project_notes_project_idx
  on public.project_notes (tenant_id, project_id, created_at desc);

alter table public.project_notes enable row level security;

drop policy if exists server_only_no_client_access on public.project_notes;
create policy server_only_no_client_access
  on public.project_notes
  for all
  to anon, authenticated
  using (false)
  with check (false);

grant select, insert, update, delete on table public.project_notes to service_role;
revoke all on table public.project_notes from anon, authenticated, public;

-- 4. Directed project revision requests (with version history)
create table if not exists public.project_revisions (
  id text primary key,
  tenant_id text not null,
  project_id text not null,
  target_agent_id text not null,
  requested_by text not null,
  instruction text not null,
  status text not null default 'OPEN' check (status in ('OPEN', 'IN_PROGRESS', 'RESOLVED')),
  resolution_note text,
  resolution_attachment_id text,
  version_tag text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists project_revisions_project_idx
  on public.project_revisions (tenant_id, project_id, created_at desc);

alter table public.project_revisions enable row level security;

drop policy if exists server_only_no_client_access on public.project_revisions;
create policy server_only_no_client_access
  on public.project_revisions
  for all
  to anon, authenticated
  using (false)
  with check (false);

grant select, insert, update, delete on table public.project_revisions to service_role;
revoke all on table public.project_revisions from anon, authenticated, public;

create or replace trigger "00_orvanta_require_recorded_approver"
before insert or update on public.project_revisions
for each row execute function public.orvanta_require_recorded_approver();

-- 5. Project contacts directory (4 categories)
create table if not exists public.project_contacts (
  id text primary key,
  tenant_id text not null,
  project_id text not null,
  category text not null check (category in ('executive', 'employee', 'client', 'vendor')),
  name text not null,
  role_title text not null,
  responsibility text,
  phone text,
  whatsapp text,
  email text,
  channel_note text,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists project_contacts_project_idx
  on public.project_contacts (tenant_id, project_id, category, created_at asc);

alter table public.project_contacts enable row level security;

drop policy if exists server_only_no_client_access on public.project_contacts;
create policy server_only_no_client_access
  on public.project_contacts
  for all
  to anon, authenticated
  using (false)
  with check (false);

grant select, insert, update, delete on table public.project_contacts to service_role;
revoke all on table public.project_contacts from anon, authenticated, public;
