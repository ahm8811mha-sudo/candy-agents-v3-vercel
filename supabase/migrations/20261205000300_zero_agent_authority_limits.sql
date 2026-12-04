-- Governance audit 2026-12-05: the old tiered agent spend limits are cancelled.
-- Every agent authority is 0 SAR; any spend goes through the chain
-- (department -> CFO + governance -> CEO -> Chairman). Idempotent and guarded.
do $$
begin
  if to_regclass('public.governance_roles') is not null then
    update public.governance_roles set spend_limit = 0, approval_limit = 0
      where coalesce(spend_limit, 0) <> 0 or coalesce(approval_limit, 0) <> 0;
  end if;
  if to_regclass('public.owner_absence_policies') is not null then
    update public.owner_absence_policies
      set routine_auto_limit_sar = 0, executive_agent_limit_sar = 0
      where routine_auto_limit_sar <> 0 or executive_agent_limit_sar <> 0;
  end if;
end $$;
