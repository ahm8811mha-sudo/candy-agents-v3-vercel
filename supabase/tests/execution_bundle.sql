-- Rollback-only proof that execution cannot leave partial state and retries do
-- not duplicate projects, tasks, approvals, audit, events, or outbox records.

begin;
set local search_path = public, extensions, pg_temp;

do $$
declare
  v_bundle jsonb := jsonb_build_object(
    'tenantId', 'orvanta-execution-test',
    'correlationId', 'company-execution:test-atomic-idempotency',
    'workflowInstanceId', '00000000-0000-4000-8000-000000000201',
    'actorId', 'database-regression',
    'source', 'company-execution',
    'project', jsonb_build_object(
      'id', '00000000-0000-4000-8000-000000000202',
      'name', 'Rollback execution proof',
      'request', 'Prove atomic execution',
      'status', 'PENDING_APPROVAL',
      'budget', 5000,
      'approvedBudget', 0,
      'healthScore', 90,
      'riskLevel', 'MEDIUM',
      'approvalStatus', 'PENDING',
      'strategicDirection', 'Run safely',
      'financialSnapshot', jsonb_build_object('test', true),
      'nextReviewAt', (now() + interval '14 days')::text
    ),
    'tasks', jsonb_build_array(jsonb_build_object(
      'id', 'execution-task-database-regression',
      'title', 'Atomic task',
      'description', 'Must roll back with the project',
      'content', 'Must roll back with the project',
      'status', 'BLOCKED',
      'priority', 'HIGH',
      'progressPercent', 0
    )),
    'kpis', jsonb_build_array(jsonb_build_object(
      'id', '00000000-0000-4000-8000-000000000203',
      'name', 'Atomic KPI',
      'target', 1,
      'current', 0,
      'unit', 'count',
      'status', 'WATCH'
    )),
    'actions', jsonb_build_array(jsonb_build_object(
      'id', '00000000-0000-4000-8000-000000000204',
      'actionType', 'INTERNAL',
      'title', 'Atomic action',
      'status', 'WAITING_APPROVAL',
      'executionMode', 'INTERNAL',
      'provider', 'internal',
      'requiresApproval', true,
      'approvalStatus', 'PENDING',
      'payload', jsonb_build_object('test', true)
    )),
    'alerts', jsonb_build_array(jsonb_build_object(
      'id', '00000000-0000-4000-8000-000000000205',
      'severity', 'MEDIUM',
      'title', 'Atomic alert',
      'message', 'Rollback proof',
      'source', 'database-regression'
    )),
    'memory', jsonb_build_object(
      'id', '00000000-0000-4000-8000-000000000206',
      'eventType', 'COMPANY_EXECUTION',
      'title', 'Atomic memory',
      'summary', 'Rollback proof',
      'decisionQuality', 'WATCH'
    ),
    'approval', jsonb_build_object(
      'id', 'apr-execution-database-regression',
      'type', 'GENERAL',
      'title', 'Approve rollback proof',
      'detail', 'Database regression',
      'amount', 5000,
      'requestedRole', 'CEO',
      'dedupeKey', 'company-execution:database-regression',
      'metadata', jsonb_build_object(
        'source', 'governanceOS',
        'actionKind', 'COMPANY_EXECUTION_PROJECT',
        'governanceTier', 'T2',
        'requestedBudget', 5000
      )
    ),
    'audit', jsonb_build_object(
      'id', 'aud-execution-database-regression',
      'actor', 'database-regression',
      'role', 'ADMIN',
      'action', 'EXECUTION_BUNDLE_CREATED',
      'detail', 'Rollback proof',
      'tier', 'T2'
    ),
    'eventId', 'evt-execution-database-regression',
    'outboxId', 'out-execution-database-regression'
  );
  v_first jsonb;
  v_second jsonb;
begin
  v_first := public.orvanta_create_execution_bundle(v_bundle);
  if coalesce((v_first ->> 'idempotent')::boolean, true) then
    raise exception 'first execution was incorrectly reported as idempotent';
  end if;

  if (select count(*) from public.projects where tenant_id = 'orvanta-execution-test') <> 1
     or (select count(*) from public.tasks where tenant_id = 'orvanta-execution-test') <> 1
     or (select count(*) from public.business_kpis where tenant_id = 'orvanta-execution-test') <> 1
     or (select count(*) from public.business_actions where tenant_id = 'orvanta-execution-test') <> 1
     or (select count(*) from public.company_approvals where tenant_id = 'orvanta-execution-test') <> 1
     or (select count(*) from public.audit_log where tenant_id = 'orvanta-execution-test') <> 1
     or (select count(*) from public.workflow_instances where tenant_id = 'orvanta-execution-test') <> 1
     or (select count(*) from public.workflow_steps where tenant_id = 'orvanta-execution-test') <> 6
     or (select count(*) from public.company_events where tenant_id = 'orvanta-execution-test') <> 1
     or (select count(*) from public.event_outbox where tenant_id = 'orvanta-execution-test') <> 1 then
    raise exception 'execution bundle did not create every durable artifact';
  end if;

  v_second := public.orvanta_create_execution_bundle(v_bundle);
  if not coalesce((v_second ->> 'idempotent')::boolean, false) then
    raise exception 'retry was not reported as idempotent';
  end if;
  if (select count(*) from public.projects where tenant_id = 'orvanta-execution-test') <> 1
     or (select count(*) from public.tasks where tenant_id = 'orvanta-execution-test') <> 1
     or (select count(*) from public.event_outbox where tenant_id = 'orvanta-execution-test') <> 1 then
    raise exception 'idempotent retry created duplicate execution artifacts';
  end if;

  -- The budget gate (20261206000300) lets a project's approved budget in only with a recorded, verified owner
  -- decision. The decision goes through the same RPC and attestation the site uses, signed with the installed
  -- secret, inside this rolled-back transaction.
  declare
    v_at text := '2026-12-06T07:41:00.000Z';
    v_hash text := repeat('ee', 32);
    v_owner text := 'أحمد ناصر الأحمد';
    v_effects jsonb := jsonb_build_object('kind', 'PROJECT_BUDGET_APPROVAL', 'projectId', '00000000-0000-4000-8000-000000000202', 'approvalId', 'apr-execution-database-regression', 'amountSAR', 5000);
    v_secret text;
    v_payload text;
  begin
    select s.secret into v_secret from orvanta_private.owner_decision_secret s where s.k = 'hmac';
    if v_secret is null then raise exception 'owner-decision secret is not installed'; end if;
    v_payload := public.orvanta_owner_decision_payload('od-execution-regression', 'orvanta-execution-test', v_owner, date '2026-12-06',
      'OWNER_DEVICE', v_hash, 'database-regression/1.0', '203.0.113.9', v_at, 'Atomic approval proof', public.orvanta_owner_decision_amount(v_effects));
    perform public.orvanta_record_owner_decision('od-execution-regression', 'orvanta-execution-test', v_owner, 'Atomic approval proof', date '2026-12-06',
      'database-regression', null, v_effects, 'OWNER_DEVICE', v_hash, 'database-regression/1.0', '203.0.113.9', v_at,
      encode(hmac(v_payload, v_secret, 'sha256'), 'hex'));
  end;

  -- C-044: money needs the verified owner decision, and it must be the one made for this approval.
  begin
    perform public.orvanta_decide_execution_bundle('apr-execution-database-regression', 'APPROVED', 'database-regression', null, '{}'::jsonb);
    raise exception 'an approval of money with no owner decision was accepted';
  exception when others then
    if sqlerrm not like 'OWNER_DECISION_REQUIRED%' then raise; end if;
  end;
  begin
    perform public.orvanta_decide_execution_bundle('apr-execution-database-regression', 'APPROVED', 'database-regression', null, '{}'::jsonb, 'od-no-such-decision');
    raise exception 'an approval naming an unknown owner decision was accepted';
  exception when others then
    if sqlerrm not like 'OWNER_DECISION_NOT_VERIFIED%' then raise; end if;
  end;
  if (select status from public.company_approvals where id = 'apr-execution-database-regression') <> 'PENDING' then
    raise exception 'a refused approval changed the approval';
  end if;

  v_first := public.orvanta_decide_execution_bundle(
    'apr-execution-database-regression',
    'APPROVED',
    'database-regression',
    'Atomic approval proof',
    jsonb_build_object(
      'id', 'aud-approval-apr-execution-database-regression-approved',
      'role', 'OWNER',
      'tier', 'T2',
      'detail', 'Atomic approval proof'
    ),
    'od-execution-regression'
  );
  if coalesce((v_first ->> 'idempotent')::boolean, true) then
    raise exception 'first execution approval was incorrectly reported as idempotent';
  end if;
  if (select status from public.company_approvals where id = 'apr-execution-database-regression') <> 'APPROVED'
     or (select status from public.projects where id = '00000000-0000-4000-8000-000000000202') <> 'ACTIVE'
     or (select approved_budget from public.projects where id = '00000000-0000-4000-8000-000000000202') <> 5000
     or (select status from public.tasks where id = 'execution-task-database-regression') <> 'TODO'
     or (select status from public.business_actions where id = '00000000-0000-4000-8000-000000000204') <> 'QUEUED'
     or (select status from public.workflow_instances where id = '00000000-0000-4000-8000-000000000201') <> 'COMPLETED'
     or (select count(*) from public.workflow_steps where workflow_instance_id = '00000000-0000-4000-8000-000000000201' and status <> 'COMPLETED') <> 0
     or (select count(*) from public.audit_log where id = 'aud-approval-apr-execution-database-regression-approved') <> 1
     or (select count(*) from public.event_outbox where tenant_id = 'orvanta-execution-test') <> 2 then
    raise exception 'execution approval did not atomically transition every durable artifact';
  end if;
  -- The approver on every APPROVED row is the name on the verified owner decision.
  if (select decided_by from public.company_approvals where id = 'apr-execution-database-regression') is distinct from 'أحمد ناصر الأحمد'
     or (select approved_by from public.projects where id = '00000000-0000-4000-8000-000000000202') is distinct from 'أحمد ناصر الأحمد'
     or (select approved_by from public.business_actions where id = '00000000-0000-4000-8000-000000000204') is distinct from 'أحمد ناصر الأحمد'
     or (select owner_decision_id from public.projects where id = '00000000-0000-4000-8000-000000000202') is distinct from 'od-execution-regression' then
    raise exception 'the approver was not written from the verified owner decision';
  end if;

  v_second := public.orvanta_decide_execution_bundle(
    'apr-execution-database-regression',
    'APPROVED',
    'database-regression',
    'Atomic approval proof',
    jsonb_build_object('id', 'aud-approval-apr-execution-database-regression-approved'),
    'od-execution-regression'
  );
  if not coalesce((v_second ->> 'idempotent')::boolean, false)
     or (select count(*) from public.audit_log where id = 'aud-approval-apr-execution-database-regression-approved') <> 1
     or (select count(*) from public.event_outbox where tenant_id = 'orvanta-execution-test') <> 2 then
    raise exception 'execution approval retry was not idempotent';
  end if;
  -- Later release: a no-spend execution approval also needs the verified owner decision id.
  declare
    v_ns jsonb := replace(replace(replace(replace(replace(replace(replace(v_bundle::text,
      'orvanta-execution-test', 'orvanta-execution-nospend'),
      '00000000-0000-4000-8000-0000000002', '00000000-0000-4000-8000-0000000003'),
      'execution-task-database-regression', 'execution-task-nospend-regression'),
      'apr-execution-database-regression', 'apr-execution-nospend-regression'),
      'aud-execution-database-regression', 'aud-execution-nospend-regression'),
      'evt-execution-database-regression', 'evt-execution-nospend-regression'),
      'out-execution-database-regression', 'out-execution-nospend-regression')::jsonb;
    v_at text := '2026-12-13T07:00:00.000Z';
    v_hash text := repeat('ab', 32);
    v_owner text := 'أحمد ناصر الأحمد';
    v_effects jsonb;
    v_secret text;
    v_payload text;
    v_res jsonb;
  begin
    v_ns := jsonb_set(v_ns, '{project,budget}', '0'::jsonb);
    v_ns := jsonb_set(v_ns, '{approval,amount}', '0'::jsonb);
    v_ns := jsonb_set(v_ns, '{approval,metadata,requestedBudget}', '0'::jsonb);
    v_ns := jsonb_set(v_ns, '{approval,dedupeKey}', '"company-execution:nospend-regression"'::jsonb);
    v_ns := jsonb_set(v_ns, '{correlationId}', '"company-execution:test-nospend"'::jsonb);
    perform public.orvanta_create_execution_bundle(v_ns);
    if coalesce((select amount from public.company_approvals where id = 'apr-execution-nospend-regression'), 0) <> 0 then
      raise exception 'the no-spend fixture carries an amount';
    end if;

    begin
      perform public.orvanta_decide_execution_bundle('apr-execution-nospend-regression', 'APPROVED', 'database-regression', null, '{}'::jsonb);
      raise exception 'a no-spend approval with no owner decision was accepted';
    exception when others then
      if sqlerrm not like 'OWNER_DECISION_REQUIRED%' then raise; end if;
    end;
    begin
      perform public.orvanta_decide_execution_bundle('apr-execution-nospend-regression', 'APPROVED', 'database-regression', null, '{}'::jsonb, '   ');
      raise exception 'a no-spend approval with a blank owner decision id was accepted';
    exception when others then
      if sqlerrm not like 'OWNER_DECISION_REQUIRED%' then raise; end if;
    end;
    begin
      -- The money decision exists and verifies, but it was made for another approval.
      perform public.orvanta_decide_execution_bundle('apr-execution-nospend-regression', 'APPROVED', 'database-regression', null, '{}'::jsonb, 'od-execution-regression');
      raise exception 'a no-spend approval naming another approval''s owner decision was accepted';
    exception when others then
      if sqlerrm not like 'OWNER_DECISION_NOT_VERIFIED%' then raise; end if;
    end;
    if (select status from public.company_approvals where id = 'apr-execution-nospend-regression') <> 'PENDING'
       or (select status from public.projects where id = '00000000-0000-4000-8000-000000000302') <> 'PENDING_APPROVAL' then
      raise exception 'a refused no-spend approval changed the approval or the project';
    end if;
    raise notice 'no-spend approval without a verified owner decision: refused (OWNER_DECISION_REQUIRED / OWNER_DECISION_NOT_VERIFIED)';

    -- The owner's verified no-spend decision for this approval (kind PROJECT_APPROVAL, as the site records it).
    select s.secret into v_secret from orvanta_private.owner_decision_secret s where s.k = 'hmac';
    v_effects := jsonb_build_object('kind', 'PROJECT_APPROVAL', 'approvalId', 'apr-execution-nospend-regression', 'projectId', '00000000-0000-4000-8000-000000000302', 'amountSAR', 0);
    v_payload := public.orvanta_owner_decision_payload('od-exec-apr-execution-nospend-regression', 'orvanta-execution-nospend', v_owner, date '2026-12-13',
      'OWNER_DEVICE', v_hash, 'database-regression/1.0', '203.0.113.9', v_at, 'No-spend approval proof', public.orvanta_owner_decision_amount(v_effects));
    perform public.orvanta_record_owner_decision('od-exec-apr-execution-nospend-regression', 'orvanta-execution-nospend', v_owner, 'No-spend approval proof', date '2026-12-13',
      'database-regression', null, v_effects, 'OWNER_DEVICE', v_hash, 'database-regression/1.0', '203.0.113.9', v_at,
      encode(hmac(v_payload, v_secret, 'sha256'), 'hex'));

    v_res := public.orvanta_decide_execution_bundle('apr-execution-nospend-regression', 'APPROVED', 'database-regression', 'No-spend approval proof',
      jsonb_build_object('id', 'aud-approval-apr-execution-nospend-regression-approved', 'role', 'OWNER', 'tier', 'T2'), 'od-exec-apr-execution-nospend-regression');
    if coalesce((v_res ->> 'idempotent')::boolean, true)
       or (select status from public.company_approvals where id = 'apr-execution-nospend-regression') <> 'APPROVED'
       or (select decided_by from public.company_approvals where id = 'apr-execution-nospend-regression') is distinct from v_owner
       or (select approved_by from public.projects where id = '00000000-0000-4000-8000-000000000302') is distinct from v_owner
       or (select status from public.projects where id = '00000000-0000-4000-8000-000000000302') <> 'ACTIVE' then
      raise exception 'a no-spend approval with its verified owner decision was not written with the owner as approver';
    end if;
    v_res := public.orvanta_decide_execution_bundle('apr-execution-nospend-regression', 'APPROVED', 'database-regression', null, '{}'::jsonb);
    if not coalesce((v_res ->> 'idempotent')::boolean, false) then
      raise exception 're-sending a decided no-spend approval was not idempotent';
    end if;
    raise notice 'no-spend approval with its verified owner decision: approved, approver = the name on the decision; retry idempotent';
  end;

  -- A no-spend rejection needs no owner decision.
  declare
    v_rj jsonb := replace(replace(replace(replace(replace(replace(replace(v_bundle::text,
      'orvanta-execution-test', 'orvanta-execution-reject'),
      '00000000-0000-4000-8000-0000000002', '00000000-0000-4000-8000-0000000004'),
      'execution-task-database-regression', 'execution-task-reject-regression'),
      'apr-execution-database-regression', 'apr-execution-reject-regression'),
      'aud-execution-database-regression', 'aud-execution-reject-regression'),
      'evt-execution-database-regression', 'evt-execution-reject-regression'),
      'out-execution-database-regression', 'out-execution-reject-regression')::jsonb;
    v_res jsonb;
  begin
    v_rj := jsonb_set(v_rj, '{project,budget}', '0'::jsonb);
    v_rj := jsonb_set(v_rj, '{approval,amount}', '0'::jsonb);
    v_rj := jsonb_set(v_rj, '{approval,metadata,requestedBudget}', '0'::jsonb);
    v_rj := jsonb_set(v_rj, '{approval,dedupeKey}', '"company-execution:reject-regression"'::jsonb);
    v_rj := jsonb_set(v_rj, '{correlationId}', '"company-execution:test-reject"'::jsonb);
    perform public.orvanta_create_execution_bundle(v_rj);
    v_res := public.orvanta_decide_execution_bundle('apr-execution-reject-regression', 'REJECTED', 'database-regression', 'reject proof', '{}'::jsonb);
    if (select status from public.company_approvals where id = 'apr-execution-reject-regression') <> 'REJECTED' then
      raise exception 'a no-spend rejection without an owner decision was refused';
    end if;
    raise notice 'no-spend rejection without an owner decision: rejected as before';
  end;
end;
$$;

rollback;
