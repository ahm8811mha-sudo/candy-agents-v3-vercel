-- Project budget approval gate (5/12/2026).
--
-- Project #7 reached approval_status APPROVED with approved_budget 5,000
-- while its own gate said AUTO (budget 0): the execution bundle inserts
-- projects as APPROVED by default, and the execution-approval decision
-- copies the requested budget into approved_budget. From now on a project
-- holds an approved budget above zero only through a decided approval
-- record (the spend chain) that covers the amount, decided by a recorded
-- approver who is not an employee agent (the Chairman is final). AUTO can
-- only ever mean a zero budget. Existing rows are not rewritten.

create or replace function public.orvanta_project_budget_approval_ok(
  p_tenant_id text,
  p_project_id text,
  p_snapshot jsonb,
  p_amount numeric
) returns boolean
language sql
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.company_approvals a
    where a.tenant_id::text = p_tenant_id
      and a.status = 'APPROVED'
      and a.decided_at is not null
      and nullif(btrim(coalesce(a.decided_by, '')), '') is not null
      and lower(btrim(a.decided_by)) not in (
        'ceo', 'system', 'auto', 'sultan', 'abdulrahman', 'noura', 'fahad', 'sara', 'khalid',
        'majed', 'rased', 'ameen', 'hares', 'diwan', 'سلطان', 'عبدالرحمن', 'حارس', 'bridge-master'
      )
      and coalesce(a.amount, 0) >= p_amount
      and coalesce(a.metadata ->> 'kind', '') <> 'CHAIRMAN_DECISION'
      and (
        a.id = 'apr-execution-' || p_project_id
        or a.id = nullif(p_snapshot ->> 'approvalId', '')
        or a.id = nullif(p_snapshot ->> 'budgetApprovalId', '')
        or a.metadata ->> 'entityId' = p_project_id
        or a.metadata ->> 'projectId' = p_project_id
      )
  );
$$;

create or replace function public.orvanta_guard_project_budget_approval()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_amount numeric := coalesce(new.approved_budget, 0);
begin
  if new.approval_status is distinct from 'APPROVED' or v_amount <= 0 then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and old.approval_status = 'APPROVED'
     and coalesce(old.approved_budget, 0) >= v_amount then
    return new; -- unchanged or lowered: nothing new is being approved
  end if;
  if not public.orvanta_project_budget_approval_ok(new.tenant_id::text, new.id::text, coalesce(new.financial_snapshot, '{}'::jsonb), v_amount) then
    raise exception 'PROJECT_BUDGET_APPROVAL_REQUIRED: project % cannot hold an approved budget of % without a decided approval record that covers it (AUTO means a zero budget)', new.id, v_amount
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists orvanta_guard_project_budget_approval on public.projects;
create trigger orvanta_guard_project_budget_approval
  before insert or update of approval_status, approved_budget on public.projects
  for each row execute function public.orvanta_guard_project_budget_approval();

revoke all on function public.orvanta_project_budget_approval_ok(text, text, jsonb, numeric) from public, anon, authenticated;
grant execute on function public.orvanta_project_budget_approval_ok(text, text, jsonb, numeric) to service_role;
revoke all on function public.orvanta_guard_project_budget_approval() from public, anon, authenticated;
grant execute on function public.orvanta_guard_project_budget_approval() to service_role;
