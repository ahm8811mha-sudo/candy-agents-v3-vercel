-- File attachments (PDFs and images) linked to projects and/or Chairman commands.
-- Additive and idempotent. Server-only table: no client role can read or write it.
-- Supports both Supabase Storage objects (storage_path, up to 20 MB) and small inline base64 fallback.
-- Viewing/downloading goes through the owner-authenticated /api/attachments/[id] route;
-- uploading goes through the master bridge /api/bridge/attachments route.

create table if not exists public.work_attachments (
  id text primary key,
  tenant_id text not null,
  project_id text,
  command_id text,
  title text not null,
  filename text not null,
  mime_type text not null check (mime_type in ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 20971520),
  category text not null default 'deliverable' check (category in ('master_plan', 'design', 'deliverable', 'reference')),
  uploaded_by text not null,
  storage_path text,
  content_base64 text,
  created_at timestamptz not null default now(),
  constraint work_attachments_target_check check (project_id is not null or command_id is not null),
  constraint work_attachments_payload_check check (storage_path is not null or content_base64 is not null)
);

create index if not exists work_attachments_project_idx
  on public.work_attachments (tenant_id, project_id, created_at desc)
  where project_id is not null;

create index if not exists work_attachments_command_idx
  on public.work_attachments (tenant_id, command_id, created_at desc)
  where command_id is not null;

alter table public.work_attachments enable row level security;

drop policy if exists server_only_no_client_access on public.work_attachments;
create policy server_only_no_client_access
  on public.work_attachments
  for all
  to anon, authenticated
  using (false)
  with check (false);

grant select, insert, update, delete on table public.work_attachments to service_role;
revoke all on table public.work_attachments from anon, authenticated, public;
