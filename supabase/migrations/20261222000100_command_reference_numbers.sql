-- Command tracking: a sequential, human-readable transaction number (رقم المعاملة)
-- for every chairman command: ORV-CMD-001, ORV-CMD-002, ...
--
-- Additive and idempotent:
--  * adds chairman_commands.reference_seq (nullable bigint), unique per tenant
--  * backfills existing commands ordered by payload.createdAt ASC (then id)
--  * a BEFORE INSERT/UPDATE trigger gives every new command the next number,
--    serialized per tenant with an advisory lock, and mirrors it into payload
-- No command row is deleted or has its status changed.

alter table public.chairman_commands
  add column if not exists reference_seq bigint;

create unique index if not exists chairman_commands_tenant_reference_seq_idx
  on public.chairman_commands (tenant_id, reference_seq)
  where reference_seq is not null;

-- Backfill: continue after the highest number already given in the tenant.
with ranked as (
  select c.id,
         coalesce((select max(x.reference_seq) from public.chairman_commands x where x.tenant_id = c.tenant_id), 0)
         + row_number() over (
             partition by c.tenant_id
             order by
               case when (c.payload->>'createdAt') ~ '^\d{4}-\d{2}-\d{2}' then (c.payload->>'createdAt')::timestamptz else c.updated_at end asc,
               c.id asc
           ) as seq
  from public.chairman_commands c
  where c.reference_seq is null
)
update public.chairman_commands c
   set reference_seq = ranked.seq
  from ranked
 where c.id = ranked.id
   and c.reference_seq is null;

-- Mirror the number into the stored payload so every reader of payload sees it.
update public.chairman_commands
   set payload = jsonb_set(payload, '{referenceNumber}', to_jsonb('ORV-CMD-' || lpad(reference_seq::text, 3, '0')), true)
 where reference_seq is not null
   and coalesce(payload->>'referenceNumber', '') <> 'ORV-CMD-' || lpad(reference_seq::text, 3, '0');

create or replace function public.chairman_commands_assign_reference()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  next_seq bigint;
begin
  if tg_op = 'UPDATE' and old.reference_seq is not null then
    -- A transaction number never changes once given.
    new.reference_seq := old.reference_seq;
  end if;
  if new.reference_seq is null then
    perform pg_advisory_xact_lock(hashtext('chairman_commands_reference:' || new.tenant_id));
    select coalesce(max(reference_seq), 0) + 1 into next_seq
      from public.chairman_commands
     where tenant_id = new.tenant_id;
    new.reference_seq := next_seq;
  end if;
  if new.payload is not null then
    new.payload := jsonb_set(new.payload, '{referenceNumber}', to_jsonb('ORV-CMD-' || lpad(new.reference_seq::text, 3, '0')), true);
  end if;
  return new;
end
$$;

revoke all on function public.chairman_commands_assign_reference() from public, anon, authenticated;

drop trigger if exists chairman_commands_assign_reference on public.chairman_commands;
create trigger chairman_commands_assign_reference
  before insert or update on public.chairman_commands
  for each row execute function public.chairman_commands_assign_reference();

alter table public.chairman_commands enable row level security;
revoke all on table public.chairman_commands from anon, authenticated, public;
