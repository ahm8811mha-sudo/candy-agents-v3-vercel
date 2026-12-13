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

select public.orvanta_install_owner_decision_secret('c038-test-owner-decision-hmac-secret-ok');
create function pg_temp.record_owner(p_id text, p_tenant text, p_by text, p_text text, p_on date, p_source text, p_effects jsonb) returns void
language plpgsql set search_path = public, extensions as $h$
declare
  v_secret text;
  v_at text := '2026-12-06T07:00:00.000Z';
  v_hash text := repeat('ab', 32);
  v_payload text;
  v_att text;
begin
  select sec.secret into v_secret from orvanta_private.owner_decision_secret sec where sec.k = 'hmac';
  v_payload := public.orvanta_owner_decision_payload(p_id, p_tenant, p_by, p_on, 'OWNER_DEVICE', v_hash, 'regression/1.0', '203.0.113.10', v_at, p_text, public.orvanta_owner_decision_amount(p_effects));
  v_att := encode(hmac(v_payload::bytea, v_secret::bytea, 'sha256'), 'hex');
  perform public.orvanta_record_owner_decision(p_id, p_tenant, p_by, p_text, p_on, p_source, null, p_effects, 'OWNER_DEVICE', v_hash, 'regression/1.0', '203.0.113.10', v_at, v_att);
end
$h$;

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
  -- A zero budget stays allowed whatever the gate said (C-044: the approver is still recorded).
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status, financial_snapshot, approved_by)
  values (v_zero, v_tenant, 'Zero budget', 'AUTO', 'ACTIVE', 0, 0, 'APPROVED', '{"approval":{"gate":"AUTO","budget":0}}', 'test-owner');

  -- The #7 shape: APPROVED with a positive budget and no owner decision.
  perform pg_temp.expect_error(format(
    'insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status, financial_snapshot, approved_by) values (%L, %L, %L, %L, %L, 5000, 5000, %L, %L, %L)',
    v_auto, v_tenant, 'AUTO 5000', 'AUTO', 'ACTIVE', 'APPROVED', '{"approval":{"gate":"AUTO","budget":0}}', 'test-owner'), 'PROJECT_BUDGET_APPROVAL_REQUIRED');
  -- C-044: the same row naming no approver is refused by the approver rule, which fires first.
  perform pg_temp.expect_error(format(
    'insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status) values (%L, %L, %L, %L, %L, 5000, 5000, %L)',
    gen_random_uuid(), v_tenant, 'AUTO 5000 bare', 'AUTO', 'ACTIVE', 'APPROVED'), 'APPROVAL_APPROVER_REQUIRED');

  -- The old execution-bundle default: APPROVED while asking for money is stored as PENDING.
  perform pg_temp.expect_error(format('insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status) values (%L, %L, %L, %L, %L, 3000, 0, %L)', v_default, v_tenant, 'Default approved', 'x', 'ACTIVE', 'APPROVED'), 'APPROVAL_APPROVER_REQUIRED');
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status, approved_by)
  values (v_default, v_tenant, 'Default approved', 'x', 'ACTIVE', 3000, 0, 'APPROVED', 'test-owner');
  select approval_status into v_status from public.projects where id = v_default;
  if v_status <> 'PENDING' then raise exception 'APPROVED without a decision must be stored as PENDING, got %', v_status; end if;

  -- A pending project cannot be flipped to APPROVED 5,000 without a decision.
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status)
  values (v_gated, v_tenant, 'Gated', 'needs money', 'ACTIVE', 5000, 0, 'PENDING');
  perform pg_temp.expect_error(format('update public.projects set approval_status = %L, approved_budget = 5000, approved_by = ''test-owner'' where id = %L', 'APPROVED', v_gated), 'PROJECT_BUDGET_APPROVAL_REQUIRED');

  -- A company_approvals row, even one marked APPROVED by an employee or by "ahmad", is not an owner decision.
  insert into public.company_approvals (id, tenant_id, type, title, detail, amount, requested_role, status, created_at, decided_at, decided_by, metadata)
  values ('apr-execution-' || v_gated::text, v_tenant, 'BUDGET', 'Gated budget', 'test', 5000, 'OWNER', 'APPROVED', now(), now(), 'ahmad', jsonb_build_object('entityId', v_gated::text));
  perform pg_temp.expect_error(format('update public.projects set approval_status = %L, approved_budget = 5000, approved_by = ''test-owner'' where id = %L', 'APPROVED', v_gated), 'PROJECT_BUDGET_APPROVAL_REQUIRED');

  -- An owner decision by someone else, for another project, of another kind or below the amount does not count.
  perform pg_temp.record_owner('od-other-project', v_tenant, 'أحمد ناصر الأحمد', 'x', date '2026-12-06', 't', jsonb_build_object('kind', 'PROJECT_BUDGET_APPROVAL', 'projectId', gen_random_uuid()::text, 'amountSAR', 5000));
  perform pg_temp.record_owner('od-other-kind', v_tenant, 'أحمد ناصر الأحمد', 'x', date '2026-12-06', 't', jsonb_build_object('kind', 'PROJECTS_CANCELLED', 'projectId', v_gated::text, 'amountSAR', 5000));
  perform pg_temp.record_owner('od-too-small', v_tenant, 'أحمد ناصر الأحمد', 'x', date '2026-12-06', 't', jsonb_build_object('kind', 'PROJECT_BUDGET_APPROVAL', 'projectId', v_gated::text, 'amountSAR', 3000));
  perform pg_temp.expect_error(format('update public.projects set approval_status = %L, approved_budget = 5000, approved_by = ''test-owner'' where id = %L', 'APPROVED', v_gated), 'PROJECT_BUDGET_APPROVAL_REQUIRED');

  -- The owner's recorded decision for the project that covers the amount releases it, and the change is audited.
  perform pg_temp.record_owner('od-ok', v_tenant, 'أحمد ناصر الأحمد', 'أعتمد 5000', date '2026-12-06', 'test', jsonb_build_object('kind', 'PROJECT_BUDGET_APPROVAL', 'projectId', v_gated::text, 'amountSAR', 5000));
  update public.projects set approval_status = 'APPROVED', approved_budget = 5000, approved_by = 'test-owner' where id = v_gated;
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
  perform pg_temp.expect_error(format('insert into public.company_ideas (id, tenant_id, title, status, source, budget_sar, created_at) values (%L, %L, %L, %L, %L, 0, now())', 'idea-t-approved', v_tenant, 't', 'APPROVED', 'TEAM'), 'APPROVAL_APPROVER_REQUIRED');
  perform pg_temp.expect_error(format('insert into public.company_ideas (id, tenant_id, title, status, source, budget_sar, created_at, approved_by) values (%L, %L, %L, %L, %L, 0, now(), %L)', 'idea-t-approved-2', v_tenant, 't', 'APPROVED', 'TEAM', 'test-owner'), 'TEAM_IDEA_STARTS_AS_PROPOSAL');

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
  perform pg_temp.expect_error('update public.company_ideas set status = ''APPROVED'' where id = ''idea-t-ok''', 'APPROVAL_APPROVER_REQUIRED');
  perform pg_temp.expect_error('update public.company_ideas set status = ''APPROVED'', approved_by = ''test-owner'' where id = ''idea-t-ok''', 'TEAM_IDEA_OWNER_DECISION_REQUIRED');
  perform pg_temp.record_owner('od-idea-wrong', v_tenant, 'أحمد ناصر الأحمد', 'x', date '2026-12-06', 't', jsonb_build_object('kind', 'IDEA_APPROVAL', 'ideaId', 'idea-other'));
  perform pg_temp.expect_error('update public.company_ideas set status = ''APPROVED'', approved_by = ''test-owner'' where id = ''idea-t-ok''', 'TEAM_IDEA_OWNER_DECISION_REQUIRED');
  perform pg_temp.record_owner('od-idea-ok', v_tenant, 'أحمد ناصر الأحمد', 'أعتمد الفكرة', date '2026-12-06', 't', jsonb_build_object('kind', 'IDEA_APPROVAL', 'ideaId', 'idea-t-ok'));
  update public.company_ideas set status = 'APPROVED', approved_by = 'أحمد ناصر الأحمد' where id = 'idea-t-ok';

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
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status, approved_by)
  values (v_id, v_tenant, 'Zero approved', 'x', 'ACTIVE', 0, 0, 'APPROVED', 'test-owner');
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
  perform pg_temp.record_owner('od-t3-ok', v_tenant, 'أحمد ناصر الأحمد', 'أعتمد 1500', date '2026-12-06', 't', jsonb_build_object('kind', 'PROJECT_BUDGET_APPROVAL', 'projectId', v_id::text, 'amountSAR', 1500));
  update public.projects set approval_status = 'APPROVED', approved_budget = 1500, approved_by = 'test-owner' where id = v_id;
  select owner_decision_id into v_got from public.projects where id = v_id;
  if v_got is distinct from 'od-t3-ok' then raise exception 'T3: owner_decision_id must hold the backing decision, got %', v_got; end if;
end
$$;

rollback;
