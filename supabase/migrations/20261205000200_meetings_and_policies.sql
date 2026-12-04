-- Team meetings with minutes, and company policies (one per department) with versions.
-- Additive and idempotent. Server-only tables: no client role can read or write them.
-- The chairman's final approval of a policy is enforced in application code
-- (owner session in the site UI); the bridge has no approve action.

create table if not exists public.company_meetings (
  id text primary key,
  tenant_id text not null,
  title text not null,
  meeting_date date not null,
  status text not null default 'OPEN' check (status in ('OPEN', 'CLOSED')),
  location text,
  agenda jsonb not null default '[]'::jsonb,
  attendees jsonb not null default '[]'::jsonb,
  summary text,
  minutes text,
  attachments jsonb not null default '[]'::jsonb,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by text
);
create index if not exists company_meetings_tenant_idx on public.company_meetings (tenant_id, meeting_date desc, created_at desc);

create table if not exists public.company_meeting_entries (
  id text primary key,
  tenant_id text not null,
  meeting_id text not null references public.company_meetings (id) on delete cascade,
  kind text not null check (kind in ('contribution', 'decision')),
  agent_id text not null,
  body text not null,
  agenda_item integer,
  attachments jsonb not null default '[]'::jsonb,
  policy_id text,
  created_at timestamptz not null default now()
);
create index if not exists company_meeting_entries_meeting_idx on public.company_meeting_entries (tenant_id, meeting_id, created_at);

create table if not exists public.company_policies (
  id text primary key,
  tenant_id text not null,
  department text not null,
  department_name text not null,
  title text not null,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'REVIEWED', 'APPROVED')),
  version integer not null default 1,
  approved_version integer,
  content text not null,
  meeting_id text,
  author text not null,
  reviewed_by text,
  reviewed_at timestamptz,
  submitted_by text,
  submitted_at timestamptz,
  approved_by text,
  approved_at timestamptz,
  chairman_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, department)
);

create table if not exists public.company_policy_versions (
  id text primary key,
  tenant_id text not null,
  policy_id text not null references public.company_policies (id) on delete cascade,
  version integer not null,
  title text not null,
  content text not null,
  author text not null,
  note text,
  meeting_id text,
  created_at timestamptz not null default now(),
  unique (policy_id, version)
);

alter table public.company_meetings enable row level security;
alter table public.company_meeting_entries enable row level security;
alter table public.company_policies enable row level security;
alter table public.company_policy_versions enable row level security;

drop policy if exists server_only_no_client_access on public.company_meetings;
create policy server_only_no_client_access on public.company_meetings for all to anon, authenticated using (false) with check (false);
drop policy if exists server_only_no_client_access on public.company_meeting_entries;
create policy server_only_no_client_access on public.company_meeting_entries for all to anon, authenticated using (false) with check (false);
drop policy if exists server_only_no_client_access on public.company_policies;
create policy server_only_no_client_access on public.company_policies for all to anon, authenticated using (false) with check (false);
drop policy if exists server_only_no_client_access on public.company_policy_versions;
create policy server_only_no_client_access on public.company_policy_versions for all to anon, authenticated using (false) with check (false);

grant select, insert, update, delete on table public.company_meetings to service_role;
grant select, insert, update, delete on table public.company_meeting_entries to service_role;
grant select, insert, update, delete on table public.company_policies to service_role;
grant select, insert, update, delete on table public.company_policy_versions to service_role;
revoke all on table public.company_meetings from anon, authenticated, public;
revoke all on table public.company_meeting_entries from anon, authenticated, public;
revoke all on table public.company_policies from anon, authenticated, public;
revoke all on table public.company_policy_versions from anon, authenticated, public;
