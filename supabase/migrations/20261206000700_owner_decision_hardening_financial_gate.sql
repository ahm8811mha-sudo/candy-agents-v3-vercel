-- C-038 / C-043 hardening of the owner-decision record:
--  1. HMAC payload v2 binds the decision text and the amount.
--  2. Only an allow-listed owner identity can be recorded or relied on (not any non-empty name).
--  3. financial_transactions: an APPROVED row needs an approver and a verified owner decision
--     that covers its amount; the six pre-existing analysis rows are marked, not deleted.
-- The HMAC secret is installed by the release job from ORVANTA_OWNER_DECISION_SECRET (raw value,
-- at least 32 characters), never derived from the cookie secret.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- allow-list
create table if not exists orvanta_private.owner_decision_allowlist (
  identity text primary key check (identity = lower(btrim(identity)) and identity <> '')
);
revoke all on table orvanta_private.owner_decision_allowlist from public, anon, authenticated, service_role;
insert into orvanta_private.owner_decision_allowlist (identity) values (lower(btrim('أحمد ناصر الأحمد')))
on conflict do nothing;

create or replace function public.orvanta_owner_identity_allowed(p_identity text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from orvanta_private.owner_decision_allowlist a
    where a.identity = lower(btrim(coalesce(p_identity, '')))
  );
$$;
revoke all on function public.orvanta_owner_identity_allowed(text) from public, anon, authenticated;
grant execute on function public.orvanta_owner_identity_allowed(text) to service_role;

-- ---------------------------------------------------------------- payload v2
create or replace function public.orvanta_owner_decision_amount(p_effects jsonb)
returns text
language sql
immutable
set search_path = public
as $$
  select case when coalesce(p_effects ->> 'amountSAR', '') ~ '^[0-9]+(\.[0-9]+)?$'
              then trim_scale((p_effects ->> 'amountSAR')::numeric)::text
              else '' end;
$$;
revoke all on function public.orvanta_owner_decision_amount(jsonb) from public, anon, authenticated;
grant execute on function public.orvanta_owner_decision_amount(jsonb) to service_role;

create or replace function public.orvanta_owner_decision_payload(
  p_id text, p_tenant_id text, p_decided_by text, p_decided_on date,
  p_auth_method text, p_session_id_hash text, p_user_agent text, p_ip_address text,
  p_authenticated_at text, p_decision_text text, p_amount text
) returns text
language sql
immutable
set search_path = public, extensions
as $$
  select concat_ws(E'\n',
    'v2',
    coalesce(p_id, ''),
    coalesce(p_tenant_id, ''),
    coalesce(p_decided_by, ''),
    coalesce(p_decided_on::text, ''),
    coalesce(p_auth_method, ''),
    coalesce(p_session_id_hash, ''),
    coalesce(p_user_agent, ''),
    coalesce(p_ip_address, ''),
    coalesce(p_authenticated_at, ''),
    encode(sha256(convert_to(coalesce(p_decision_text, ''), 'UTF8')), 'hex'),
    coalesce(p_amount, '')
  );
$$;
revoke all on function public.orvanta_owner_decision_payload(text, text, text, date, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.orvanta_owner_decision_payload(text, text, text, date, text, text, text, text, text, text, text) to service_role;
drop function if exists public.orvanta_owner_decision_payload(text, text, text, date, text, text, text, text, text);

create or replace function public.orvanta_record_owner_decision(
  p_id text,
  p_tenant_id text,
  p_decided_by text,
  p_decision_text text,
  p_decided_on date,
  p_source text,
  p_relayed_by text,
  p_effects jsonb,
  p_auth_method text,
  p_session_id_hash text,
  p_user_agent text,
  p_ip_address text,
  p_authenticated_at text,
  p_attestation text
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_secret text;
  v_payload text;
  v_expect text;
  v_row public.company_owner_decisions;
  v_method text := upper(btrim(coalesce(p_auth_method, '')));
begin
  if exists (select 1 from public.company_owner_decisions d where d.id = p_id and d.tenant_id = p_tenant_id) then
    select * into v_row from public.company_owner_decisions d where d.id = p_id and d.tenant_id = p_tenant_id;
    return to_jsonb(v_row) || jsonb_build_object('created', false);
  end if;

  if p_decided_by is null or btrim(p_decided_by) = '' then
    raise exception 'OWNER_DECISION_DECIDED_BY_REQUIRED' using errcode = 'P0001';
  end if;
  if not public.orvanta_owner_identity_allowed(p_decided_by) then
    raise exception 'OWNER_DECISION_NOT_ALLOWED: this identity is not an approved owner' using errcode = 'P0001';
  end if;
  if v_method not in ('OWNER_DEVICE', 'SUPABASE') then
    raise exception 'OWNER_DECISION_AUTH_METHOD_INVALID: %', v_method using errcode = 'P0001';
  end if;
  if p_session_id_hash is null or p_session_id_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'OWNER_DECISION_SESSION_HASH_REQUIRED' using errcode = 'P0001';
  end if;
  if p_user_agent is null or btrim(p_user_agent) = '' then
    raise exception 'OWNER_DECISION_USER_AGENT_REQUIRED' using errcode = 'P0001';
  end if;
  if p_ip_address is null or btrim(p_ip_address) = '' then
    raise exception 'OWNER_DECISION_IP_REQUIRED' using errcode = 'P0001';
  end if;
  if p_authenticated_at is null or p_authenticated_at !~ '^[0-9]{4}-' then
    raise exception 'OWNER_DECISION_AUTHENTICATED_AT_REQUIRED' using errcode = 'P0001';
  end if;

  select s.secret into v_secret from orvanta_private.owner_decision_secret s where s.k = 'hmac';
  if v_secret is null or length(v_secret) < 32 then
    raise exception 'OWNER_DECISION_SECRET_NOT_INSTALLED' using errcode = 'P0001';
  end if;

  v_payload := public.orvanta_owner_decision_payload(
    p_id, p_tenant_id, p_decided_by, p_decided_on,
    v_method, p_session_id_hash, p_user_agent, p_ip_address, p_authenticated_at,
    p_decision_text, public.orvanta_owner_decision_amount(p_effects)
  );
  v_expect := encode(hmac(v_payload, v_secret, 'sha256'), 'hex');
  if p_attestation is null or length(p_attestation) <> 64
     or v_expect is distinct from lower(p_attestation) then
    raise exception 'OWNER_DECISION_ATTESTATION_INVALID' using errcode = 'P0001';
  end if;

  perform set_config('orvanta.owner_attestation_ok', '1', true);

  insert into public.company_owner_decisions (
    id, tenant_id, decided_by, decision_text, decided_on, source, relayed_by, effects,
    auth_method, session_id_hash, user_agent, ip_address, authenticated_at, auth_legacy
  ) values (
    p_id, p_tenant_id, btrim(p_decided_by), p_decision_text, p_decided_on, p_source, p_relayed_by,
    coalesce(p_effects, '{}'::jsonb),
    v_method, lower(p_session_id_hash), left(p_user_agent, 512), left(p_ip_address, 64),
    p_authenticated_at::timestamptz, false
  ) returning * into v_row;

  return to_jsonb(v_row) || jsonb_build_object('created', true);
end
$$;

-- The row guard also refuses a name that is not on the allow-list.
create or replace function public.orvanta_guard_owner_decision_auth()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.auth_legacy is true then
    if tg_op = 'INSERT' then
      raise exception 'OWNER_DECISION_LEGACY_NOT_INSERTABLE' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if coalesce(current_setting('orvanta.owner_attestation_ok', true), '') is distinct from '1' then
    raise exception 'OWNER_DECISION_RPC_REQUIRED: an owner decision must be written through orvanta_record_owner_decision with a verified session attestation'
      using errcode = 'P0001';
  end if;
  if new.auth_method is null or new.session_id_hash is null or new.user_agent is null
     or new.ip_address is null or new.authenticated_at is null or btrim(new.decided_by) = '' then
    raise exception 'OWNER_DECISION_AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  if upper(new.auth_method) not in ('OWNER_DEVICE', 'SUPABASE') then
    raise exception 'OWNER_DECISION_AUTH_METHOD_INVALID: %', new.auth_method using errcode = 'P0001';
  end if;
  if not public.orvanta_owner_identity_allowed(new.decided_by) then
    raise exception 'OWNER_DECISION_NOT_ALLOWED: this identity is not an approved owner' using errcode = 'P0001';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------- gates: allow-list, not any non-empty name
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
    and d.auth_legacy is not true
    and d.auth_method in ('OWNER_DEVICE', 'SUPABASE')
    and d.session_id_hash ~ '^[0-9a-f]{64}$'
    and d.authenticated_at is not null
    and public.orvanta_owner_identity_allowed(d.decided_by)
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
        and d.auth_legacy is not true
        and d.auth_method in ('OWNER_DEVICE', 'SUPABASE')
        and d.session_id_hash ~ '^[0-9a-f]{64}$'
        and d.authenticated_at is not null
        and public.orvanta_owner_identity_allowed(d.decided_by)
        and d.effects ->> 'kind' in ('IDEA_APPROVAL', 'IDEA_BUDGET_APPROVAL')
        and d.effects ->> 'ideaId' = new.id
    ) then
      raise exception 'TEAM_IDEA_OWNER_DECISION_REQUIRED: idea % needs a recorded owner decision before approval', new.id using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;


-- ---------------------------------------------------------------- financial_transactions
do $$
begin
  if to_regclass('public.financial_transactions') is not null then
    alter table public.financial_transactions
      add column if not exists approved_by text,
      add column if not exists owner_decision_id text,
      add column if not exists duplicate_of text,
      add column if not exists metadata jsonb not null default '{}'::jsonb;
  end if;
end
$$;

create or replace function public.orvanta_guard_financial_transaction_approval()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_tenant text := coalesce(to_jsonb(new) ->> 'tenant_id', '');
  v_decision public.company_owner_decisions;
  v_covered text;
begin
  if new.status is distinct from 'APPROVED' then
    return new;
  end if;
  -- A row already approved before this rule stays as it is until it is changed.
  if tg_op = 'UPDATE' and old.status = 'APPROVED' and new.amount is not distinct from old.amount then
    return new;
  end if;
  if new.duplicate_of is not null then
    raise exception 'FINANCIAL_APPROVAL_DUPLICATE: a duplicate row cannot be approved' using errcode = 'P0001';
  end if;
  if btrim(coalesce(new.approved_by, '')) = '' or btrim(coalesce(new.owner_decision_id, '')) = '' then
    raise exception 'FINANCIAL_APPROVAL_REQUIRED: an APPROVED financial row needs an approver and a recorded owner decision' using errcode = 'P0001';
  end if;
  select * into v_decision from public.company_owner_decisions d
  where d.id = new.owner_decision_id and (v_tenant = '' or d.tenant_id = v_tenant);
  if not found
     or v_decision.auth_legacy is true
     or v_decision.auth_method not in ('OWNER_DEVICE', 'SUPABASE')
     or v_decision.session_id_hash !~ '^[0-9a-f]{64}$'
     or v_decision.authenticated_at is null
     or not public.orvanta_owner_identity_allowed(v_decision.decided_by)
     or lower(btrim(new.approved_by)) <> lower(btrim(v_decision.decided_by)) then
    raise exception 'FINANCIAL_APPROVAL_DECISION_INVALID: the owner decision % is missing, legacy, unverified, or by someone else', new.owner_decision_id using errcode = 'P0001';
  end if;
  v_covered := public.orvanta_owner_decision_amount(v_decision.effects);
  if v_covered = '' or v_covered::numeric < coalesce(new.amount, 0) then
    raise exception 'FINANCIAL_APPROVAL_AMOUNT: the owner decision % does not cover % SAR', new.owner_decision_id, new.amount using errcode = 'P0001';
  end if;
  return new;
end
$$;
revoke all on function public.orvanta_guard_financial_transaction_approval() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.financial_transactions') is not null then
    drop trigger if exists orvanta_guard_financial_transaction_approval on public.financial_transactions;
    create trigger orvanta_guard_financial_transaction_approval
      before insert or update on public.financial_transactions
      for each row execute function public.orvanta_guard_financial_transaction_approval();
  end if;
end
$$;

-- Marks analysis rows as not approved. Nothing is deleted; the original status is kept in
-- metadata.correctedFrom, a duplicate points at the row it duplicates, and every row gets an audit entry.
create or replace function public.orvanta_mark_financial_rows_analysis_only(
  p_ids text[], p_note text, p_reference text, p_duplicate_of jsonb default '{}'::jsonb
) returns integer
language plpgsql
set search_path = public
as $$
declare
  r record;
  v_dup text;
  v_count integer := 0;
begin
  for r in
    select f.id, f.amount, f.description, f.created_at, coalesce(to_jsonb(f) ->> 'tenant_id', '') as tenant_id
    from public.financial_transactions f
    where f.id = any(p_ids) and f.status = 'APPROVED' and coalesce(f.owner_decision_id, '') = ''
    order by f.created_at
  loop
    v_dup := nullif(p_duplicate_of ->> r.id, '');
    update public.financial_transactions
    set status = 'ANALYSIS_ONLY',
        description = r.description || ' — ' || p_note || ' (' || p_reference || ')',
        duplicate_of = v_dup,
        metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
          'correctedFrom', jsonb_build_object('status', 'APPROVED', 'amount', r.amount, 'description', r.description, 'at', now()),
          'note', p_note,
          'reference', p_reference,
          'markedBy', 'C-043 release migration'
        ) || case when v_dup is not null then jsonb_build_object('duplicateOf', v_dup) else '{}'::jsonb end
    where id = r.id;

    insert into public.audit_log (id, tenant_id, actor, action, entity_type, entity_id, detail, created_at, metadata)
    values (
      'aud-c043-fin-' || r.id, nullif(r.tenant_id, ''), 'C-043 release migration',
      'FINANCIAL_ROW_MARKED_ANALYSIS_ONLY', 'financial_transaction', r.id,
      p_note || ' (' || p_reference || '): ' || r.amount::text || ' SAR; original status APPROVED kept in metadata.correctedFrom'
        || case when v_dup is not null then '; duplicate of ' || v_dup else '' end,
      now(),
      jsonb_build_object('correctedFrom', jsonb_build_object('status', 'APPROVED', 'amount', r.amount), 'reference', p_reference, 'duplicateOf', v_dup)
    ) on conflict (id) do nothing;
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;
revoke all on function public.orvanta_mark_financial_rows_analysis_only(text[], text, text, jsonb) from public, anon, authenticated, service_role;

-- The six analysis rows the old analyze route wrote as APPROVED (C-043). Sultan's decision 6/12 11:27,
-- Abdulrahman's written confirmation 11:28: none corresponds to a real spend or commitment.
do $$
begin
  if to_regclass('public.financial_transactions') is not null then
    perform public.orvanta_mark_financial_rows_analysis_only(
      array['fin-1782290099580-bbcdx', 'fin-1782384036972-1lezr', 'fin-1782434303375-p20zg',
            'fin-1784187374802-k5vu8', 'fin-1784201728499-usn4v', 'fin-1784201755120-6o9gp'],
      'غير معتمدة — قيمة تحليل',
      'قرار سلطان 6/12 11:27، تأكيد عبدالرحمن 11:28',
      jsonb_build_object('fin-1784201755120-6o9gp', 'fin-1784201728499-usn4v')
    );
  end if;
end
$$;
