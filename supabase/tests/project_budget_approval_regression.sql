\set ON_ERROR_STOP on

-- Rollback-only. A project holds an approved budget above zero only through
-- a decided approval record that covers it; AUTO means a zero budget.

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
  v_tenant text := 'orvanta-budget-gate-regression';
  v_auto uuid := gen_random_uuid();
  v_gated uuid := gen_random_uuid();
  v_zero uuid := gen_random_uuid();
  v_budget numeric;
begin
  -- AUTO with a zero budget stays allowed.
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status, financial_snapshot)
  values (v_zero, v_tenant, 'Zero budget', 'AUTO', 'ACTIVE', 0, 0, 'APPROVED', '{"approval":{"gate":"AUTO","budget":0}}');

  -- AUTO can never carry an approved budget above zero (the #7 shape).
  perform pg_temp.expect_error(format(
    'insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status, financial_snapshot) values (%L, %L, %L, %L, %L, 5000, 5000, %L, %L)',
    v_auto, v_tenant, 'AUTO 5000', 'AUTO', 'ACTIVE', 'APPROVED', '{"approval":{"gate":"AUTO","budget":0}}'), 'PROJECT_BUDGET_APPROVAL_REQUIRED');

  -- A pending project cannot be flipped to APPROVED 5,000 without a decided record.
  insert into public.projects (id, tenant_id, name, request, status, budget, approved_budget, approval_status)
  values (v_gated, v_tenant, 'Gated', 'needs money', 'ACTIVE', 5000, 0, 'PENDING');
  perform pg_temp.expect_error(format('update public.projects set approval_status = %L, approved_budget = 5000 where id = %L', 'APPROVED', v_gated), 'PROJECT_BUDGET_APPROVAL_REQUIRED');

  -- An employee's or the CEO agent's decision does not count; nor does a record below the amount.
  insert into public.company_approvals (id, tenant_id, type, title, detail, amount, requested_role, status, created_at, decided_at, decided_by, metadata)
  values ('apr-execution-' || v_gated::text, v_tenant, 'BUDGET', 'Gated budget', 'test', 5000, 'OWNER', 'APPROVED', now(), now(), 'sultan', jsonb_build_object('entityId', v_gated::text));
  perform pg_temp.expect_error(format('update public.projects set approval_status = %L, approved_budget = 5000 where id = %L', 'APPROVED', v_gated), 'PROJECT_BUDGET_APPROVAL_REQUIRED');
  update public.company_approvals set decided_by = 'أحمد', amount = 3000 where id = 'apr-execution-' || v_gated::text;
  perform pg_temp.expect_error(format('update public.projects set approval_status = %L, approved_budget = 5000 where id = %L', 'APPROVED', v_gated), 'PROJECT_BUDGET_APPROVAL_REQUIRED');

  -- The Chairman's decided record that covers the amount releases it.
  update public.company_approvals set amount = 5000 where id = 'apr-execution-' || v_gated::text;
  update public.projects set approval_status = 'APPROVED', approved_budget = 5000 where id = v_gated;
  select approved_budget into v_budget from public.projects where id = v_gated;
  if v_budget <> 5000 then raise exception 'the decided approval did not release the budget'; end if;

  -- Lowering or cancelling is always allowed.
  update public.projects set approved_budget = 0, approval_status = 'REJECTED' where id = v_gated;
end
$$;

rollback;
