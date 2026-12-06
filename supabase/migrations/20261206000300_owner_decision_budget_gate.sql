-- Owner-decision gate for budgets and ideas (6/12/2026, commitment C-038).
--
-- Project #7 reached approval_status APPROVED with approved_budget 5,000 while
-- its own gate said AUTO (budget 0), and nothing recorded who approved it.
-- From now on:
--  1. A project holds an approved budget above zero only against a recorded
--     owner decision in company_owner_decisions (decided_by 'ahmad', kind
--     PROJECT_BUDGET_APPROVAL or IDEA_BUDGET_APPROVAL, covering the amount and
--     naming the project or the idea). No other record counts, whoever wrote it.
--  2. A project inserted as APPROVED while it asks for money, without such a
--     decision, is stored as PENDING (the old default of the execution bundle).
--  3. Every change of approval_status or approved_budget on a project leaves an
--     append-only work event (who, when, from, to, the decision id).
--  4. Corrective step (nothing is deleted): a project still APPROVED above zero
--     without a decision goes back to PENDING with approved 0, audited by (3).
--  5. A team-generated idea (the daily generator) is created as a proposal at
--     budget 0, cannot reach PENDING_APPROVAL before Majed's regulatory review is
--     recorded as cleared, and cannot reach APPROVED without Ahmad's decision.
--  6. A project carries `owner_decision_id`: the owner decision that backs its approved budget.
--  7. Cancelling a project resets its approval field to CANCELLED (never left APPROVED), now and from here on.
--  8. A gate stored as AUTO beside any budget above zero is corrected to the owner's gate, keeping the old
--     value inside the snapshot (`approval.correctedFrom`) and in a work event; nothing is deleted.
-- Cancelled projects stay cancelled (20261206000100). Additive and replayable.

alter table public.projects add column if not exists owner_decision_id text;

-- A check on approval_status (if production has one) must allow CANCELLED.
do $$
declare
  r record;
  v_def text;
begin
  for r in
    select c.conname, pg_get_constraintdef(c.oid) as def
    from pg_constraint c
    where c.contype = 'c'
      and c.conrelid = to_regclass('public.projects')
      and pg_get_constraintdef(c.oid) ~ 'approval_status'
      and pg_get_constraintdef(c.oid) !~ '[( ]status[ =:]'
      and pg_get_constraintdef(c.oid) ~ 'ARRAY\['
      and pg_get_constraintdef(c.oid) not like '%CANCELLED%'
  loop
    v_def := regexp_replace(r.def, 'ARRAY\[', 'ARRAY[''CANCELLED''::text, ');
    execute format('alter table public.projects drop constraint %I', r.conname);
    execute format('alter table public.projects add constraint %I %s', r.conname, v_def);
  end loop;
end $$;

create or replace function public.orvanta_project_budget_owner_decision(
  p_tenant_id text,
  p_project_id text,
  p_snapshot jsonb,
  p_amount numeric
) returns text
language sql
stable
set search_path = public
as $$
  select d.id
  from public.company_owner_decisions d
  where d.tenant_id = p_tenant_id
    and lower(btrim(d.decided_by)) = 'ahmad'
    and d.effects ->> 'kind' in ('PROJECT_BUDGET_APPROVAL', 'IDEA_BUDGET_APPROVAL')
    and case when coalesce(d.effects ->> 'amountSAR', '') ~ '^[0-9]+(\.[0-9]+)?$'
             then (d.effects ->> 'amountSAR')::numeric else -1 end >= p_amount
    and (
      d.effects ->> 'projectId' = p_project_id
      or (nullif(d.effects ->> 'ideaId', '') is not null and d.effects ->> 'ideaId' = nullif(p_snapshot ->> 'ideaId', ''))
    )
  order by d.created_at desc
  limit 1;
$$;

create or replace function public.orvanta_guard_project_budget_approval()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_amount numeric := coalesce(new.approved_budget, 0);
  v_decision text;
begin
  if new.approval_status is distinct from 'APPROVED' then
    return new;
  end if;
  if v_amount <= 0 then
    -- APPROVED while asking for money and no decision: stored as PENDING, never as approved.
    if tg_op = 'INSERT' and coalesce(new.budget, 0) > 0
       and public.orvanta_project_budget_owner_decision(new.tenant_id::text, new.id::text, coalesce(new.financial_snapshot, '{}'::jsonb), new.budget) is null then
      new.approval_status := 'PENDING';
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE'
     and old.approval_status = 'APPROVED'
     and coalesce(old.approved_budget, 0) >= v_amount then
    return new; -- unchanged or lowered: nothing new is being approved
  end if;
  v_decision := public.orvanta_project_budget_owner_decision(new.tenant_id::text, new.id::text, coalesce(new.financial_snapshot, '{}'::jsonb), v_amount);
  if v_decision is null then
    raise exception 'PROJECT_BUDGET_APPROVAL_REQUIRED: project % cannot hold an approved budget of % without a recorded owner decision that covers it', new.id, v_amount
      using errcode = 'P0001';
  end if;
  new.owner_decision_id := v_decision;
  return new;
end
$$;

drop trigger if exists orvanta_guard_project_budget_approval on public.projects;
create trigger orvanta_guard_project_budget_approval
  before insert or update of approval_status, approved_budget on public.projects
  for each row execute function public.orvanta_guard_project_budget_approval();

-- Every change of the approval or the approved budget is a record.
create or replace function public.orvanta_audit_project_budget_change()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_from text;
  v_to text := coalesce(new.approval_status, '') || ':' || coalesce(new.approved_budget, 0)::text;
  v_decision text;
begin
  if tg_op = 'UPDATE' then
    if old.approval_status is not distinct from new.approval_status
       and coalesce(old.approved_budget, 0) = coalesce(new.approved_budget, 0) then
      return new;
    end if;
    v_from := coalesce(old.approval_status, '') || ':' || coalesce(old.approved_budget, 0)::text;
  else
    v_from := null;
  end if;
  v_decision := public.orvanta_project_budget_owner_decision(new.tenant_id::text, new.id::text, coalesce(new.financial_snapshot, '{}'::jsonb), greatest(coalesce(new.approved_budget, 0), 0.01));
  insert into public.orvanta_work_events (id, tenant_id, entity_type, entity_id, actor, action, from_state, to_state, note, evidence)
  values (
    'we-budget-' || gen_random_uuid()::text,
    new.tenant_id::text,
    'project',
    new.id::text,
    coalesce(nullif(current_setting('orvanta.actor', true), ''), 'database'),
    'project_budget_change',
    v_from,
    v_to,
    case when coalesce(new.approved_budget, 0) > 0
         then 'الميزانية المعتمدة ' || coalesce(new.approved_budget, 0)::text || ' ر.س، قرار المالك: ' || coalesce(v_decision, 'لا قرار مسجّل')
         else 'الميزانية المعتمدة 0 ر.س' end,
    jsonb_build_object('operation', tg_op, 'status', new.status, 'requestedSAR', new.budget, 'ownerDecisionId', v_decision)::text
  );
  return new;
end
$$;

drop trigger if exists orvanta_audit_project_budget_change on public.projects;
create trigger orvanta_audit_project_budget_change
  after insert or update of approval_status, approved_budget on public.projects
  for each row execute function public.orvanta_audit_project_budget_change();

-- A cancelled project is never left APPROVED (or waiting for approval).
create or replace function public.orvanta_cancelled_project_approval()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'CANCELLED' and coalesce(new.approval_status, '') in ('APPROVED', 'PENDING', 'DEFERRED') then
    new.approval_status := 'CANCELLED';
  end if;
  return new;
end
$$;

drop trigger if exists orvanta_cancelled_project_approval on public.projects;
create trigger orvanta_cancelled_project_approval
  before insert or update of status, approval_status on public.projects
  for each row execute function public.orvanta_cancelled_project_approval();

-- AUTO means a zero budget everywhere. A snapshot that says AUTO beside a budget above zero
-- (the request text named none and the planner added one afterwards) is corrected to the owner's
-- gate; the old value stays in the snapshot and in a work event.
create or replace function public.orvanta_safe_numeric(p_text text)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case when coalesce(p_text, '') ~ '^[0-9]+(\.[0-9]+)?$' then p_text::numeric else 0 end;
$$;

create or replace function public.orvanta_project_gate_consistency()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_snap jsonb := coalesce(new.financial_snapshot, '{}'::jsonb);
  v_max numeric;
begin
  if v_snap #>> '{approval,gate}' is distinct from 'AUTO' then
    return new;
  end if;
  v_max := greatest(
    coalesce(new.budget, 0),
    public.orvanta_safe_numeric(v_snap ->> 'requestedBudget'),
    public.orvanta_safe_numeric(v_snap ->> 'proposedBudgetSAR'),
    public.orvanta_safe_numeric(v_snap #>> '{initiativePlan,plannedBudget}'),
    public.orvanta_safe_numeric(v_snap #>> '{approval,budget}')
  );
  if v_max <= 0 then
    return new;
  end if;
  new.financial_snapshot := v_snap || jsonb_build_object('approval',
    coalesce(v_snap -> 'approval', '{}'::jsonb) || jsonb_build_object(
      'gate', 'OWNER',
      'requiredRole', 'OWNER',
      'budget', v_max,
      'reason', 'أي مبلغ أعلى من صفر يعتمده رئيس مجلس الإدارة وحده. صُحّحت بوابة AUTO المحسوبة على ميزانية صفر (C-038).',
      'correctedFrom', jsonb_build_object('gate', 'AUTO', 'budget', v_snap #>> '{approval,budget}', 'reason', v_snap #>> '{approval,reason}'),
      'correctedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    ));
  insert into public.orvanta_work_events (id, tenant_id, entity_type, entity_id, actor, action, from_state, to_state, note, evidence)
  values (
    'we-gate-' || gen_random_uuid()::text, new.tenant_id::text, 'project', new.id::text,
    coalesce(nullif(current_setting('orvanta.actor', true), ''), 'database'),
    'project_gate_corrected', 'AUTO', 'OWNER',
    'بوابة AUTO بجانب ميزانية ' || v_max::text || ' ر.س صُحّحت إلى بوابة المالك؛ القيمة القديمة محفوظة في اللقطة.',
    jsonb_build_object('budget', new.budget, 'maxBudgetSAR', v_max, 'oldGate', v_snap #> '{approval}')::text
  );
  return new;
end
$$;

drop trigger if exists orvanta_project_gate_consistency on public.projects;
create trigger orvanta_project_gate_consistency
  before insert or update of financial_snapshot, budget on public.projects
  for each row execute function public.orvanta_project_gate_consistency();

-- Corrective step. Nothing is deleted; the audit trigger records each change.
update public.projects p
set approved_budget = 0,
    approval_status = 'PENDING'
where p.approval_status = 'APPROVED'
  and coalesce(p.approved_budget, 0) > 0
  and coalesce(p.status, '') <> 'CANCELLED'
  and public.orvanta_project_budget_owner_decision(p.tenant_id::text, p.id::text, coalesce(p.financial_snapshot, '{}'::jsonb), p.approved_budget) is null;

-- Existing rows. A cancelled project stops reading APPROVED; an old AUTO gate beside a budget is corrected.
-- (Each fires the triggers above, so each is audited.)
update public.projects set approval_status = approval_status
where status = 'CANCELLED' and approval_status in ('APPROVED', 'PENDING', 'DEFERRED');

update public.projects set financial_snapshot = financial_snapshot
where financial_snapshot #>> '{approval,gate}' = 'AUTO';

-- The daily generator: a proposal at budget 0, Majed first, Ahmad last.
create or replace function public.orvanta_guard_team_idea()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_cleared boolean;
begin
  if new.source is distinct from 'TEAM' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    -- A re-save of an existing idea arrives as an insert that conflicts; only a new idea is checked here.
    if exists (select 1 from public.company_ideas e where e.id = new.id) then
      return new;
    end if;
    if coalesce(new.budget_sar, 0) <> 0 then
      raise exception 'TEAM_IDEA_BUDGET_ZERO: an idea generated by the team starts at budget 0 (got %)', new.budget_sar using errcode = 'P0001';
    end if;
    if new.status is distinct from 'UNDER_STUDY' then
      raise exception 'TEAM_IDEA_STARTS_AS_PROPOSAL: an idea generated by the team starts under study, not %', new.status using errcode = 'P0001';
    end if;
    return new;
  end if;
  if new.status is not distinct from old.status then
    return new;
  end if;
  if new.status = 'PENDING_APPROVAL' then
    v_cleared := coalesce(new.aggregate #>> '{regulatoryReview,status}', '') in ('CLEARED', 'CLEARED_WITH_CONDITIONS')
      and lower(coalesce(new.aggregate #>> '{regulatoryReview,by}', '')) = 'majed';
    if not v_cleared then
      raise exception 'TEAM_IDEA_REGULATORY_REVIEW_REQUIRED: idea % has no cleared regulatory review by Majed (government relations)', new.id using errcode = 'P0001';
    end if;
  elsif new.status = 'APPROVED' then
    if not exists (
      select 1 from public.company_owner_decisions d
      where d.tenant_id = new.tenant_id
        and lower(btrim(d.decided_by)) = 'ahmad'
        and d.effects ->> 'kind' in ('IDEA_APPROVAL', 'IDEA_BUDGET_APPROVAL')
        and d.effects ->> 'ideaId' = new.id
    ) then
      raise exception 'TEAM_IDEA_OWNER_DECISION_REQUIRED: idea % needs a recorded owner decision before approval', new.id using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists orvanta_guard_team_idea on public.company_ideas;
create trigger orvanta_guard_team_idea
  before insert or update of status, budget_sar on public.company_ideas
  for each row execute function public.orvanta_guard_team_idea();

revoke all on function public.orvanta_project_budget_owner_decision(text, text, jsonb, numeric) from public, anon, authenticated;
grant execute on function public.orvanta_project_budget_owner_decision(text, text, jsonb, numeric) to service_role;
revoke all on function public.orvanta_guard_project_budget_approval() from public, anon, authenticated;
revoke all on function public.orvanta_audit_project_budget_change() from public, anon, authenticated;
revoke all on function public.orvanta_guard_team_idea() from public, anon, authenticated;
revoke all on function public.orvanta_cancelled_project_approval() from public, anon, authenticated;
revoke all on function public.orvanta_project_gate_consistency() from public, anon, authenticated;
revoke all on function public.orvanta_safe_numeric(text) from public, anon, authenticated;
grant execute on function public.orvanta_safe_numeric(text) to service_role;
