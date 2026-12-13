-- C-044 (Hares, condition 2): orvanta_decide_execution_bundle writes the approver.
--
-- Migration 20261206000900 made every APPROVED write need a recorded approver. The decision RPC
-- moved projects and business_actions to APPROVED without naming anyone, so the database refused it
-- and the execution-transaction-smoke gate could not pass. Now:
--   * orvanta_verified_owner_decision(tenant, decision id, approval id) returns the name on an owner
--     decision only if it is verified: not legacy, a valid auth method, a 64-hex session hash, an
--     authentication time, an allow-listed identity, the same tenant, and (when given) made for that
--     approval (effects.approvalId). Otherwise NULL.
--   * orvanta_decide_execution_bundle gets p_owner_decision_id. On APPROVED the approver is that
--     verified name; it is written to company_approvals.decided_by, projects.approved_by and
--     business_actions.approved_by, and recorded in the audit entry and workflow output. An amount above
--     zero without a verified decision is refused (OWNER_DECISION_REQUIRED); a decision that does not
--     verify is refused (OWNER_DECISION_NOT_VERIFIED). A no-spend approval may name the signed-in actor.
--     A rejection needs no approver.
--   * The old five-argument form is dropped; a five-argument call still resolves (the new argument
--     defaults to null) and then follows the rules above.

-- The function writes these columns; make sure they exist (000900 added them where the tables existed).
do $$
begin
  if to_regclass('public.projects') is not null then
    alter table public.projects add column if not exists approved_by text;
    alter table public.projects add column if not exists owner_decision_id text;
  end if;
  if to_regclass('public.business_actions') is not null then
    alter table public.business_actions add column if not exists approved_by text;
  end if;
end
$$;

create or replace function public.orvanta_verified_owner_decision(p_tenant_id text, p_decision_id text, p_approval_id text default null)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select btrim(d.decided_by)
  from public.company_owner_decisions d
  where d.id = p_decision_id
    and d.tenant_id = p_tenant_id
    and d.auth_legacy is not true
    and upper(coalesce(d.auth_method, '')) in ('OWNER_DEVICE', 'SUPABASE')
    and d.session_id_hash ~ '^[0-9a-f]{64}$'
    and d.authenticated_at is not null
    and public.orvanta_owner_identity_allowed(d.decided_by)
    and (p_approval_id is null or d.effects ->> 'approvalId' = p_approval_id)
  limit 1;
$$;
revoke all on function public.orvanta_verified_owner_decision(text, text, text) from public, anon, authenticated;
grant execute on function public.orvanta_verified_owner_decision(text, text, text) to service_role;

drop function if exists public.orvanta_decide_execution_bundle(text, text, text, text, jsonb);

create or replace function public.orvanta_decide_execution_bundle(
  p_approval_id text,
  p_decision text,
  p_decided_by text,
  p_note text,
  p_audit jsonb,
  p_owner_decision_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_approval public.company_approvals%rowtype;
  v_project public.projects%rowtype;
  v_workflow public.workflow_instances%rowtype;
  v_audit public.audit_log%rowtype;
  v_tenant_id text;
  v_entity_id uuid;
  v_workflow_id uuid;
  v_correlation_id text;
  v_audit_id text;
  v_now timestamptz := now();
  v_approver text;
  v_decision_id text := nullif(btrim(coalesce(p_owner_decision_id, '')), '');
  v_requested numeric;
begin
  if p_decision not in ('APPROVED', 'REJECTED') then
    raise exception 'decision must be APPROVED or REJECTED';
  end if;
  if trim(coalesce(p_approval_id, '')) = '' or trim(coalesce(p_decided_by, '')) = '' then
    raise exception 'approval id and decision actor are required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('execution-approval:' || p_approval_id, 0));

  select * into v_approval
  from public.company_approvals
  where id = p_approval_id
  for update;

  if not found then
    raise exception 'execution approval not found';
  end if;
  if coalesce(v_approval.metadata ->> 'source', '') <> 'governanceOS'
     or coalesce(v_approval.metadata ->> 'actionKind', '') <> 'COMPANY_EXECUTION_PROJECT' then
    raise exception 'approval is not a company execution decision';
  end if;

  v_tenant_id := v_approval.tenant_id;
  v_entity_id := nullif(v_approval.metadata ->> 'entityId', '')::uuid;
  v_workflow_id := nullif(v_approval.metadata ->> 'workflowInstanceId', '')::uuid;
  v_correlation_id := coalesce(
    nullif(v_approval.metadata ->> 'correlationId', ''),
    'execution-approval:' || p_approval_id
  );
  v_audit_id := coalesce(
    nullif(p_audit ->> 'id', ''),
    'aud-approval-' || p_approval_id || '-' || lower(p_decision)
  );

  if v_entity_id is null or v_workflow_id is null then
    raise exception 'execution approval is missing its project or workflow reference';
  end if;

  -- C-044: an approval is written with the name of whoever approved it. The name comes from the
  -- verified owner decision (recorded through orvanta_record_owner_decision, attested, on the
  -- allow-list, and for THIS approval). Money always needs it; a no-spend approval may name the
  -- signed-in actor instead, and a rejection needs no approver.
  v_requested := coalesce(nullif(v_approval.metadata ->> 'requestedBudget', '')::numeric, 0);
  if p_decision = 'APPROVED' and v_approval.status = 'PENDING' then
    if v_decision_id is not null then
      v_approver := public.orvanta_verified_owner_decision(v_tenant_id, v_decision_id, p_approval_id);
      if v_approver is null then
        raise exception 'OWNER_DECISION_NOT_VERIFIED: % is not a verified owner decision for approval %', v_decision_id, p_approval_id using errcode = 'P0001';
      end if;
    elsif greatest(v_requested, coalesce(v_approval.amount, 0)) > 0 then
      raise exception 'OWNER_DECISION_REQUIRED: approving an amount above zero needs the verified owner decision id' using errcode = 'P0001';
    else
      v_approver := btrim(p_decided_by);
    end if;
  end if;

  if v_approval.status <> 'PENDING' then
    if v_approval.status <> p_decision then
      raise exception 'approval was already decided as %', v_approval.status;
    end if;
    select * into v_project
    from public.projects
    where id = v_entity_id and tenant_id = v_tenant_id;
    select * into v_workflow
    from public.workflow_instances
    where id = v_workflow_id and tenant_id = v_tenant_id;
    select * into v_audit from public.audit_log where id = v_audit_id;
    return jsonb_build_object(
      'idempotent', true,
      'approval', to_jsonb(v_approval),
      'project', to_jsonb(v_project),
      'workflow', to_jsonb(v_workflow),
      'audit', case when v_audit.id is null then null else to_jsonb(v_audit) end
    );
  end if;

  select * into v_project
  from public.projects
  where id = v_entity_id
    and tenant_id = v_tenant_id
    and workflow_instance_id = v_workflow_id
  for update;
  if not found then
    raise exception 'execution project does not match the approval workflow';
  end if;

  select * into v_workflow
  from public.workflow_instances
  where id = v_workflow_id
    and tenant_id = v_tenant_id
    and workflow_id = 'company-execution'
  for update;
  if not found then
    raise exception 'company execution workflow not found';
  end if;

  update public.company_approvals
  set status = p_decision,
      decided_at = v_now,
      decided_by = left(case when p_decision = 'APPROVED' then v_approver else p_decided_by end, 160),
      note = nullif(p_note, '')
  where id = p_approval_id
  returning * into v_approval;

  update public.projects
  set status = case when p_decision = 'APPROVED' then 'ACTIVE' else 'REJECTED' end,
      approval_status = p_decision,
      approved_by = case when p_decision = 'APPROVED' then left(v_approver, 160) else approved_by end,
      approved_budget = case
        when p_decision = 'APPROVED' then greatest(
          0,
          coalesce(nullif(v_approval.metadata ->> 'requestedBudget', '')::numeric, budget, 0)
        )
        else 0
      end,
      updated_at = v_now
  where id = v_entity_id and tenant_id = v_tenant_id
  returning * into v_project;

  update public.tasks
  set status = case when p_decision = 'APPROVED' then 'TODO' else 'BLOCKED' end,
      updated_at = v_now
  where project_id = v_entity_id and tenant_id = v_tenant_id;

  update public.business_actions
  set status = case when p_decision = 'APPROVED' then 'QUEUED' else 'CANCELLED' end,
      approval_status = p_decision,
      approved_by = case when p_decision = 'APPROVED' then left(v_approver, 160) else approved_by end,
      updated_at = v_now
  where project_id = v_entity_id
    and tenant_id = v_tenant_id
    and requires_approval = true;

  update public.workflow_steps
  set status = 'COMPLETED',
      attempt = greatest(attempt, 1),
      output = coalesce(output, '{}'::jsonb) || jsonb_build_object(
        'approvalId', p_approval_id,
        'decision', p_decision,
        'decidedBy', p_decided_by,
        'approver', v_approver,
        'ownerDecisionId', v_decision_id
      ),
      started_at = coalesce(started_at, v_now),
      completed_at = v_now,
      updated_at = v_now
  where tenant_id = v_tenant_id
    and workflow_instance_id = v_workflow_id
    and step_key in ('WAIT_FOR_APPROVAL', 'FINALIZE');

  update public.workflow_instances
  set status = 'COMPLETED',
      current_step = null,
      output = coalesce(output, '{}'::jsonb) || jsonb_build_object(
        'approvalId', p_approval_id,
        'decision', p_decision,
        'decidedBy', p_decided_by,
        'projectId', v_entity_id
      ),
      completed_at = v_now,
      next_wake_at = null,
      updated_at = v_now
  where id = v_workflow_id and tenant_id = v_tenant_id
  returning * into v_workflow;

  insert into public.audit_log (
    id, tenant_id, actor, role, action, entity_type, entity_id, detail,
    tier, metadata, created_at
  ) values (
    v_audit_id,
    v_tenant_id,
    left(p_decided_by, 160),
    nullif(p_audit ->> 'role', ''),
    case when p_decision = 'APPROVED' then 'APPROVE' else 'REJECT' end,
    'project',
    v_entity_id::text,
    coalesce(nullif(p_audit ->> 'detail', ''), p_decision || ': ' || v_approval.title),
    nullif(p_audit ->> 'tier', ''),
    coalesce(p_audit -> 'metadata', '{}'::jsonb) || jsonb_build_object(
      'approvalId', p_approval_id,
      'decision', p_decision,
      'workflowInstanceId', v_workflow_id,
      'correlationId', v_correlation_id,
      'atomic', true,
      'approver', v_approver,
      'ownerDecisionId', v_decision_id
    ),
    v_now
  )
  on conflict (id) do nothing;
  select * into v_audit from public.audit_log where id = v_audit_id;

  insert into public.company_events (
    id, tenant_id, event_type, event_version, actor_id, actor_type,
    entity_type, entity_id, correlation_id, causation_id, payload, occurred_at
  ) values (
    'evt-approval-' || p_approval_id || '-' || lower(p_decision),
    v_tenant_id,
    'company.execution.approval_decided',
    1,
    left(p_decided_by, 160),
    'USER',
    'project',
    v_entity_id::text,
    v_correlation_id,
    p_approval_id,
    jsonb_build_object(
      'approvalId', p_approval_id,
      'decision', p_decision,
      'workflowInstanceId', v_workflow_id
    ),
    v_now
  )
  on conflict (id) do nothing;

  insert into public.event_outbox (
    id, tenant_id, event_type, aggregate_type, aggregate_id, correlation_id,
    causation_id, payload, status, attempts, available_at, created_at, updated_at
  ) values (
    'out-approval-' || p_approval_id || '-' || lower(p_decision),
    v_tenant_id,
    'company.execution.approval_decided',
    'project',
    v_entity_id::text,
    v_correlation_id,
    p_approval_id,
    jsonb_build_object(
      'approvalId', p_approval_id,
      'decision', p_decision,
      'workflowInstanceId', v_workflow_id
    ),
    'PENDING',
    0,
    v_now,
    v_now,
    v_now
  )
  on conflict (id) do nothing;

  return jsonb_build_object(
    'idempotent', false,
    'approval', to_jsonb(v_approval),
    'project', to_jsonb(v_project),
    'workflow', to_jsonb(v_workflow),
    'audit', to_jsonb(v_audit)
  );
end;
$$;

revoke all on function public.orvanta_decide_execution_bundle(text, text, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.orvanta_decide_execution_bundle(text, text, text, text, jsonb, text) to service_role;

comment on function public.orvanta_decide_execution_bundle(text, text, text, text, jsonb, text) is
  'Atomically decides a company execution approval (approver taken from the verified owner decision) and transitions the project, work items, workflow, audit log, event, and outbox.';

notify pgrst, 'reload schema';
