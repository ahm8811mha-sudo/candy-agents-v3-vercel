create table if not exists public.correspondence_messages (
  tenant_id text not null,
  revision integer not null default 0,
  reviews jsonb not null default '[]'::jsonb,
  id text primary key,
  reference text not null,
  direction text not null check (direction in ('INBOUND', 'OUTBOUND')),
  mailbox text not null check (mailbox in ('INBOX', 'SENT', 'DRAFTS', 'ARCHIVED')),
  from_email text not null,
  from_name text,
  to_email text not null,
  to_name text,
  cc text,
  bcc text,
  subject text not null,
  body_text text not null default '',
  body_html text,
  status text not null check (status in ('RECEIVED', 'DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'FAILED', 'ARCHIVED')),
  priority text not null default 'NORMAL' check (priority in ('NORMAL', 'IMPORTANT', 'URGENT')),
  contact_type text not null default 'COMPANY' check (contact_type in ('GOVERNMENT', 'COMPANY', 'INDIVIDUAL')),
  provider text default 'MANUAL',
  provider_message_id text,
  thread_id text,
  needs_approval boolean not null default false,
  approved_by text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  received_at timestamptz,
  archived_at timestamptz
);


alter table public.correspondence_messages enable row level security;
revoke all on public.correspondence_messages from public, anon, authenticated;
grant select, insert, update on public.correspondence_messages to service_role;
create index if not exists correspondence_by_tenant on public.correspondence_messages(tenant_id,created_at desc);
create unique index if not exists correspondence_receipt on public.correspondence_messages(tenant_id,provider,provider_message_id)
where provider_message_id is not null;

create or replace trigger "00_orvanta_require_recorded_approver"
before insert or update on public.correspondence_messages
for each row execute function public.orvanta_require_recorded_approver();
