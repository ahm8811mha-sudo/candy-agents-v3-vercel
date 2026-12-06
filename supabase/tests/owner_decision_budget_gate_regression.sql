\set ON_ERROR_STOP on

-- Rollback-only. A project holds an approved budget above zero only against a
-- recorded owner decision; every change is audited; the daily idea generator
-- creates proposals at budget 0 that need Majed's review and Ahmad's decision.

begin;

create function pg_temp.expect_error(p_sql text, p_expected text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_expected or sqlerrm like '%' || p_expected || '%' then
      return;
    end if;
    raise exception 'expected % from [%], got: %', p_expected, left(p_sql, 140), sqlerrm;
  end;
  raise exception 'expected % from [%], but it succeeded', p_expected, left(p_sql, 140);
end
$$;

do $$
declare
  v_tenant text := 'orvanta-owner-gate-regression';
  v_auto uuid := gen_random_uuid();
  v_gated uuid := gen_random_uuid();
  v_zero uuid := gen_random_uuid();
  v_default uuid := gen_random_uuid();
  v_stale uuid := gen_random_uuid();
  v_budget numeric;
  v_status text;
begin
  -- A zero budget stays allowed whatever the gate said.
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status, financial_snapshot)
  values (v_zero, v_tenant, 'Zero budget', 'AUTO', 'ACTIVE', 0, 0, 'APPROVED', '{"approval":{"gate":"AUTO","budget":0}}');

  -- The #7 shape: APPROVED with a positive budget and no owner decision.
  perform pg_temp.expect_error(format(
    'insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status, financial_snapshot) values (%L, %L, %L, %L, %L, 5000, 5000, %L, %L)',
    v_auto, v_tenant, 'AUTO 5000', 'AUTO', 'ACTIVE', 'APPROVED', '{"approval":{"gate":"AUTO","budget":0}}'), 'PROJECT_BUDGET_APPROVAL_REQUIRED');

  -- The old execution-bundle default: APPROVED while asking for money is stored as PENDING.
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status)
  values (v_default, v_tenant, 'Default approved', 'x', 'ACTIVE', 3000, 0, 'APPROVED');
  select approval_status into v_status from public.projects where id = v_default;
  if v_status <> 'PENDING' then raise exception 'APPROVED without a decision must be stored as PENDING, got %', v_status; end if;

  -- A pending project cannot be flipped to APPROVED 5,000 without a decision.
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status)
  values (v_gated, v_tenant, 'Gated', 'needs money', 'ACTIVE', 5000, 0, 'PENDING');
  perform pg_temp.expect_error(format('update public.projects set approval_status = %L, approved_budget = 5000 where id = %L', 'APPROVED', v_gated), 'PROJECT_BUDGET_APPROVAL_REQUIRED');

  -- A company_approvals row, even one marked APPROVED by an employee or by "ahmad", is not an owner decision.
  insert into public.company_approvals (id, tenant_id, type, title, detail, amount, requested_role, status, created_at, decided_at, decided_by, metadata)
  values ('apr-execution-' || v_gated::text, v_tenant, 'BUDGET', 'Gated budget', 'test', 5000, 'OWNER', 'APPROVED', now(), now(), 'ahmad', jsonb_build_object('entityId', v_gated::text));
  perform pg_temp.expect_error(format('update public.projects set approval_status = %L, approved_budget = 5000 where id = %L', 'APPROVED', v_gated), 'PROJECT_BUDGET_APPROVAL_REQUIRED');

  -- An owner decision by someone else, for another project, of another kind or below the amount does not count.
  insert into public.company_owner_decisions (id, tenant_id, decided_by, decision_text, decided_on, source, effects) values
    ('od-by-sultan', v_tenant, 'sultan', 'x', date '2026-12-06', 't', jsonb_build_object('kind', 'PROJECT_BUDGET_APPROVAL', 'projectId', v_gated::text, 'amountSAR', 5000)),
    ('od-other-project', v_tenant, 'ahmad', 'x', date '2026-12-06', 't', jsonb_build_object('kind', 'PROJECT_BUDGET_APPROVAL', 'projectId', gen_random_uuid()::text, 'amountSAR', 5000)),
    ('od-other-kind', v_tenant, 'ahmad', 'x', date '2026-12-06', 't', jsonb_build_object('kind', 'PROJECTS_CANCELLED', 'projectId', v_gated::text, 'amountSAR', 5000)),
    ('od-too-small', v_tenant, 'ahmad', 'x', date '2026-12-06', 't', jsonb_build_object('kind', 'PROJECT_BUDGET_APPROVAL', 'projectId', v_gated::text, 'amountSAR', 3000));
  perform pg_temp.expect_error(format('update public.projects set approval_status = %L, approved_budget = 5000 where id = %L', 'APPROVED', v_gated), 'PROJECT_BUDGET_APPROVAL_REQUIRED');

  -- The owner's recorded decision for the project that covers the amount releases it, and the change is audited.
  insert into public.company_owner_decisions (id, tenant_id, decided_by, decision_text, decided_on, source, effects)
  values ('od-ok', v_tenant, 'ahmad', 'أعتمد 5000', date '2026-12-06', 'test', jsonb_build_object('kind', 'PROJECT_BUDGET_APPROVAL', 'projectId', v_gated::text, 'amountSAR', 5000));
  update public.projects set approval_status = 'APPROVED', approved_budget = 5000 where id = v_gated;
  select approved_budget into v_budget from public.projects where id = v_gated;
  if v_budget <> 5000 then raise exception 'the owner decision did not release the budget'; end if;
  if not exists (select 1 from public.orvanta_work_events where entity_id = v_gated::text and action = 'project_budget_change' and to_state = 'APPROVED:5000' and evidence::jsonb ->> 'ownerDecisionId' = 'od-ok') then
    raise exception 'the approval was not audited with the owner decision id';
  end if;

  -- Lowering or cancelling is always allowed, and is audited too.
  update public.projects set approved_budget = 0, approval_status = 'REJECTED' where id = v_gated;
  if not exists (select 1 from public.orvanta_work_events where entity_id = v_gated::text and action = 'project_budget_change' and from_state = 'APPROVED:5000' and to_state = 'REJECTED:0') then
    raise exception 'the lowering was not audited';
  end if;
end
$$;

-- Ideas generated by the team: a proposal at budget 0, Majed first, Ahmad last.
do $$
declare
  v_tenant text := 'orvanta-owner-gate-regression';
begin
  perform pg_temp.expect_error(format('insert into public.company_ideas (id, tenant_id, title, status, source, budget_sar, created_at) values (%L, %L, %L, %L, %L, 1200, now())', 'idea-t-budget', v_tenant, 't', 'UNDER_STUDY', 'TEAM'), 'TEAM_IDEA_BUDGET_ZERO');
  perform pg_temp.expect_error(format('insert into public.company_ideas (id, tenant_id, title, status, source, budget_sar, created_at) values (%L, %L, %L, %L, %L, 0, now())', 'idea-t-status', v_tenant, 't', 'PENDING_APPROVAL', 'TEAM'), 'TEAM_IDEA_STARTS_AS_PROPOSAL');
  perform pg_temp.expect_error(format('insert into public.company_ideas (id, tenant_id, title, status, source, budget_sar, created_at) values (%L, %L, %L, %L, %L, 0, now())', 'idea-t-approved', v_tenant, 't', 'APPROVED', 'TEAM'), 'TEAM_IDEA_STARTS_AS_PROPOSAL');

  insert into public.company_ideas (id, tenant_id, title, status, source, budget_sar, created_at) values ('idea-t-ok', v_tenant, 't', 'UNDER_STUDY', 'TEAM', 0, now());
  -- Re-saving an existing idea (an insert that conflicts) is not blocked.
  insert into public.company_ideas (id, tenant_id, title, status, source, budget_sar, created_at) values ('idea-t-ok', v_tenant, 't2', 'UNDER_STUDY', 'TEAM', 0, now())
    on conflict (id) do update set title = excluded.title;

  -- Not before Majed's regulatory review is cleared.
  perform pg_temp.expect_error('update public.company_ideas set status = ''PENDING_APPROVAL'' where id = ''idea-t-ok''', 'TEAM_IDEA_REGULATORY_REVIEW_REQUIRED');
  update public.company_ideas set aggregate = '{"regulatoryReview":{"status":"CLEARED","by":"hares"}}'::jsonb where id = 'idea-t-ok';
  perform pg_temp.expect_error('update public.company_ideas set status = ''PENDING_APPROVAL'' where id = ''idea-t-ok''', 'TEAM_IDEA_REGULATORY_REVIEW_REQUIRED');
  update public.company_ideas set aggregate = '{"regulatoryReview":{"status":"BLOCKED","by":"majed"}}'::jsonb where id = 'idea-t-ok';
  perform pg_temp.expect_error('update public.company_ideas set status = ''PENDING_APPROVAL'' where id = ''idea-t-ok''', 'TEAM_IDEA_REGULATORY_REVIEW_REQUIRED');
  update public.company_ideas set aggregate = '{"regulatoryReview":{"status":"CLEARED","by":"majed"}}'::jsonb where id = 'idea-t-ok';
  update public.company_ideas set status = 'PENDING_APPROVAL' where id = 'idea-t-ok';

  -- Not without Ahmad's recorded decision.
  perform pg_temp.expect_error('update public.company_ideas set status = ''APPROVED'' where id = ''idea-t-ok''', 'TEAM_IDEA_OWNER_DECISION_REQUIRED');
  insert into public.company_owner_decisions (id, tenant_id, decided_by, decision_text, decided_on, source, effects)
  values ('od-idea-sultan', v_tenant, 'sultan', 'x', date '2026-12-06', 't', jsonb_build_object('kind', 'IDEA_APPROVAL', 'ideaId', 'idea-t-ok'));
  perform pg_temp.expect_error('update public.company_ideas set status = ''APPROVED'' where id = ''idea-t-ok''', 'TEAM_IDEA_OWNER_DECISION_REQUIRED');
  insert into public.company_owner_decisions (id, tenant_id, decided_by, decision_text, decided_on, source, effects)
  values ('od-idea-ahmad', v_tenant, 'ahmad', 'أعتمد الفكرة', date '2026-12-06', 't', jsonb_build_object('kind', 'IDEA_APPROVAL', 'ideaId', 'idea-t-ok'));
  update public.company_ideas set status = 'APPROVED' where id = 'idea-t-ok';

  -- Ideas the owner submits himself are not touched by the team-idea rule.
  insert into public.company_ideas (id, tenant_id, title, status, source, budget_sar, created_at) values ('idea-o-ok', v_tenant, 'o', 'PENDING_APPROVAL', 'OWNER', 900, now());
end
$$;

-- T11: a cancelled project is never left APPROVED, now and from here on.
do $$
declare
  v_tenant text := 'orvanta-owner-gate-regression';
  v_id uuid := gen_random_uuid();
  v_pend uuid := gen_random_uuid();
  v_status text;
begin
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status)
  values (v_id, v_tenant, 'Zero approved', 'x', 'ACTIVE', 0, 0, 'APPROVED');
  -- The way the owner's cancellation works: status and approved budget only.
  update public.projects set status = 'CANCELLED', approved_budget = 0 where id = v_id;
  select approval_status into v_status from public.projects where id = v_id;
  if v_status <> 'CANCELLED' then raise exception 'T11: a cancelled project must not stay APPROVED, got %', v_status; end if;
  if not exists (select 1 from public.orvanta_work_events where entity_id = v_id::text and action = 'project_budget_change' and from_state = 'APPROVED:0' and to_state = 'CANCELLED:0') then
    raise exception 'T11: the correction must be audited';
  end if;
  -- It cannot be switched back.
  perform pg_temp.expect_error(format('update public.projects set status = %L where id = %L', 'ACTIVE', v_id), 'CANCELLED');
  update public.projects set approval_status = 'APPROVED' where id = v_id;
  select approval_status into v_status from public.projects where id = v_id;
  if v_status <> 'CANCELLED' then raise exception 'T11: approval of a cancelled project must stay CANCELLED, got %', v_status; end if;

  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status)
  values (v_pend, v_tenant, 'Pending cancelled', 'x', 'ACTIVE', 800, 0, 'PENDING');
  update public.projects set status = 'CANCELLED' where id = v_pend;
  select approval_status into v_status from public.projects where id = v_pend;
  if v_status <> 'CANCELLED' then raise exception 'T11: a cancelled pending project must read CANCELLED, got %', v_status; end if;
end
$$;

-- T5 / M4: a gate stored as AUTO beside a budget above zero is corrected, not deleted.
do $$
declare
  v_tenant text := 'orvanta-owner-gate-regression';
  v_a uuid := gen_random_uuid();
  v_b uuid := gen_random_uuid();
  v_c uuid := gen_random_uuid();
  v_snap jsonb;
begin
  -- Inserted with a default planner budget behind an AUTO gate.
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status, financial_snapshot)
  values (v_a, v_tenant, 'AUTO then planned', 'x', 'ACTIVE', 0, 0, 'PENDING',
    '{"approval":{"gate":"AUTO","budget":0,"requiredRole":"NONE"},"requestedBudget":5000,"initiativePlan":{"plannedBudget":5000}}');
  select financial_snapshot into v_snap from public.projects where id = v_a;
  if v_snap #>> '{approval,gate}' <> 'OWNER' or (v_snap #>> '{approval,budget}')::numeric <> 5000
     or v_snap #>> '{approval,correctedFrom,gate}' <> 'AUTO' then
    raise exception 'T5: AUTO beside 5000 must become OWNER with the old gate kept, got %', v_snap -> 'approval';
  end if;
  if not exists (select 1 from public.orvanta_work_events where entity_id = v_a::text and action = 'project_gate_corrected') then
    raise exception 'T5: the correction must leave a work event';
  end if;

  -- A budget added later to a budget-0 AUTO project.
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status, financial_snapshot)
  values (v_b, v_tenant, 'AUTO zero', 'x', 'ACTIVE', 0, 0, 'NOT_REQUIRED', '{"approval":{"gate":"AUTO","budget":0}}');
  select financial_snapshot into v_snap from public.projects where id = v_b;
  if v_snap #>> '{approval,gate}' <> 'AUTO' then raise exception 'T5: AUTO at budget 0 must stay AUTO'; end if;
  update public.projects set budget = 2500 where id = v_b;
  select financial_snapshot into v_snap from public.projects where id = v_b;
  if v_snap #>> '{approval,gate}' <> 'OWNER' then raise exception 'T5: a budget added behind an AUTO gate must flip it to OWNER, got %', v_snap -> 'approval'; end if;

  -- The #3 shape: AUTO with an approval budget of 10.
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status, financial_snapshot)
  values (v_c, v_tenant, 'AUTO ten', 'x', 'CANCELLED', 10, 0, 'REJECTED', '{"approval":{"gate":"AUTO","budget":10}}');
  select financial_snapshot into v_snap from public.projects where id = v_c;
  if v_snap #>> '{approval,gate}' <> 'OWNER' then raise exception 'T5: AUTO with budget 10 must be corrected'; end if;
end
$$;

-- T3: the owner decision that backs an approved budget is stored on the project.
do $$
declare
  v_tenant text := 'orvanta-owner-gate-regression';
  v_id uuid := gen_random_uuid();
  v_got text;
begin
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status)
  values (v_id, v_tenant, 'Backed', 'x', 'ACTIVE', 1500, 0, 'PENDING');
  insert into public.company_owner_decisions (id, tenant_id, decided_by, decision_text, decided_on, source, effects)
  values ('od-t3-ahmad', v_tenant, 'ahmad', 'أعتمد 1500', date '2026-12-06', 't', jsonb_build_object('kind', 'PROJECT_BUDGET_APPROVAL', 'projectId', v_id::text, 'amountSAR', 1500));
  update public.projects set approval_status = 'APPROVED', approved_budget = 1500 where id = v_id;
  select owner_decision_id into v_got from public.projects where id = v_id;
  if v_got is distinct from 'od-t3-ahmad' then raise exception 'T3: owner_decision_id must hold the backing decision, got %', v_got; end if;
end
$$;

rollback;
