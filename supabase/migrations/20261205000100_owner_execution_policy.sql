-- Owner-execution policy (Chairman's decision, 5/12): the responsible
-- employee executes a real-world step and closes it with evidence; Sultan or
-- the project lead reviews it after the fact. The Chairman's own confirmation
-- with proof is still required for his three categories only
-- (metadata.requiresChairman): spend, an external send on his behalf, and a
-- legal signature or government filing. A step that spends money (requiresFunding
-- or an estimated cost) always counts as spend, whatever its category says.
--
-- A real-world task reaches DONE when either holds:
--  1. the Chairman's confirmation: ownerConfirmed = true and a proof note of
--     at least 10 characters (unchanged from 20261022000100);
--  2. the employee's evidence, outside the Chairman's categories:
--     executedBy set, evidenceNote of at least 10 characters, evidenceDoneOn set.

create or replace function public.orvanta_real_world_done_allowed(p_metadata jsonb)
returns boolean
language sql
immutable
set search_path = public
as $$
  select
    (coalesce(p_metadata ->> 'ownerConfirmed', 'false') = 'true'
       and length(trim(coalesce(p_metadata ->> 'proofNote', ''))) >= 10)
    or (
      coalesce(p_metadata ->> 'requiresChairman', 'none') not in ('spend', 'external_send', 'legal_signature')
      and coalesce(p_metadata ->> 'requiresFunding', 'false') <> 'true'
      and coalesce(nullif(p_metadata ->> 'estimatedCostSAR', ''), '0') ~ '^\s*0*(\.0*)?\s*$'
      and length(trim(coalesce(p_metadata ->> 'executedBy', ''))) > 0
      and length(trim(coalesce(p_metadata ->> 'evidenceNote', ''))) >= 10
      and length(trim(coalesce(p_metadata ->> 'evidenceDoneOn', ''))) > 0
    );
$$;

create or replace function public.orvanta_guard_real_world_task()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'DONE'
     and (tg_op = 'INSERT' or old.status is distinct from 'DONE')
     and coalesce(new.metadata ->> 'executionKind', 'INTERNAL') = 'REAL_WORLD'
     and not public.orvanta_real_world_done_allowed(coalesce(new.metadata, '{}'::jsonb)) then
    raise exception 'REAL_WORLD task % cannot be DONE without its owner''s evidence (executedBy, evidenceNote of at least 10 characters, evidenceDoneOn) or, for spend, external sends and legal signatures, the Chairman''s confirmation with a proof note of at least 10 characters', new.id
      using hint = 'close it with the employee''s evidence, or confirm the real execution with proof';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_real_world_task on public.tasks;
create trigger trg_guard_real_world_task
before insert or update on public.tasks
for each row execute function public.orvanta_guard_real_world_task();

create or replace function public.orvanta_reopen_unproven_real_tasks(p_tenant_id text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.tasks
    set status = 'REVIEW',
        progress_percent = least(coalesce(progress_percent, 0), 60),
        metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
          'reopenedBy', 'honesty-sweep',
          'reopenedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        ),
        updated_at = now()
  where tenant_id = p_tenant_id
    and status = 'DONE'
    and coalesce(metadata ->> 'executionKind', 'INTERNAL') = 'REAL_WORLD'
    and not public.orvanta_real_world_done_allowed(coalesce(metadata, '{}'::jsonb));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.orvanta_real_world_done_allowed(jsonb) from public, anon, authenticated;
revoke all on function public.orvanta_guard_real_world_task() from public, anon, authenticated;
revoke all on function public.orvanta_reopen_unproven_real_tasks(text) from public, anon, authenticated;
grant execute on function public.orvanta_real_world_done_allowed(jsonb) to service_role;
grant execute on function public.orvanta_reopen_unproven_real_tasks(text) to service_role;

notify pgrst, 'reload schema';
