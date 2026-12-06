-- C-038 / M11: every new owner decision carries proof of a verified owner
-- session (auth method, a hash of the session, user-agent, IP, time). decided_by
-- is the name on that session, never a constant. The service role cannot insert
-- a decision directly; it must call orvanta_record_owner_decision with a
-- server-side HMAC attestation. Existing rows stay, labelled LEGACY, and are
-- not deleted. They cannot back a new approved budget.

create extension if not exists pgcrypto;

create schema if not exists orvanta_private;
revoke all on schema orvanta_private from public, anon, authenticated, service_role;

create table if not exists orvanta_private.owner_decision_secret (
  k text primary key default 'hmac' check (k = 'hmac'),
  secret text not null,
  set_at timestamptz not null default now()
);
revoke all on table orvanta_private.owner_decision_secret from public, anon, authenticated, service_role;

alter table public.company_owner_decisions
  add column if not exists auth_method text,
  add column if not exists session_id_hash text,
  add column if not exists user_agent text,
  add column if not exists ip_address text,
  add column if not exists authenticated_at timestamptz,
  add column if not exists auth_legacy boolean not null default false;

-- Existing decisions keep their text; they are marked legacy and not deleted.
-- The append-only trigger would refuse an UPDATE, so it is dropped for this
-- statement only.
drop trigger if exists company_owner_decisions_no_change on public.company_owner_decisions;
update public.company_owner_decisions
set auth_legacy = true,
    auth_method = coalesce(nullif(btrim(auth_method), ''), 'LEGACY')
where auth_legacy is not true
  and (session_id_hash is null or btrim(session_id_hash) = '');
-- Recreated at the end of this file.

-- The HMAC secret is installed by the release job (or a local test) as a
-- privileged role. service_role cannot run this and cannot read the secret.
create or replace function public.orvanta_install_owner_decision_secret(p_secret text)
returns void
language plpgsql
security definer
set search_path = orvanta_private, public
as $$
begin
  if pg_has_role(current_user, 'service_role', 'member') and current_user is not distinct from 'service_role' then
    raise exception 'OWNER_DECISION_SECRET_PRIVILEGED' using errcode = '42501';
  end if;
  if length(coalesce(p_secret, '')) < 32 then
    raise exception 'OWNER_DECISION_SECRET_TOO_SHORT' using errcode = 'P0001';
  end if;
  insert into orvanta_private.owner_decision_secret (k, secret, set_at)
  values ('hmac', p_secret, now())
  on conflict (k) do update set secret = excluded.secret, set_at = now();
end
$$;
revoke all on function public.orvanta_install_owner_decision_secret(text) from public, anon, authenticated, service_role;

create or replace function public.orvanta_owner_decision_payload(
  p_id text, p_tenant_id text, p_decided_by text, p_decided_on date,
  p_auth_method text, p_session_id_hash text, p_user_agent text, p_ip_address text,
  p_authenticated_at text
) returns text
language sql
immutable
set search_path = public
as $$
  select concat_ws(E'\n',
    'v1',
    coalesce(p_id, ''),
    coalesce(p_tenant_id, ''),
    coalesce(p_decided_by, ''),
    coalesce(p_decided_on::text, ''),
    coalesce(p_auth_method, ''),
    coalesce(p_session_id_hash, ''),
    coalesce(p_user_agent, ''),
    coalesce(p_ip_address, ''),
    coalesce(p_authenticated_at, '')
  );
$$;
revoke all on function public.orvanta_owner_decision_payload(text, text, text, date, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.orvanta_owner_decision_payload(text, text, text, date, text, text, text, text, text) to service_role;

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
  if p_authenticated_at is null then
    raise exception 'OWNER_DECISION_AUTHENTICATED_AT_REQUIRED' using errcode = 'P0001';
  end if;

  select s.secret into v_secret from orvanta_private.owner_decision_secret s where s.k = 'hmac';
  if v_secret is null then
    raise exception 'OWNER_DECISION_SECRET_NOT_INSTALLED' using errcode = 'P0001';
  end if;

  v_payload := public.orvanta_owner_decision_payload(
    p_id, p_tenant_id, p_decided_by, p_decided_on,
    v_method, p_session_id_hash, p_user_agent, p_ip_address, p_authenticated_at
  );
  if p_authenticated_at is null or p_authenticated_at !~ '^[0-9]{4}-' then
    raise exception 'OWNER_DECISION_AUTHENTICATED_AT_REQUIRED' using errcode = 'P0001';
  end if;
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

revoke all on function public.orvanta_record_owner_decision(text, text, text, text, date, text, text, jsonb, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.orvanta_record_owner_decision(text, text, text, text, date, text, text, jsonb, text, text, text, text, text, text)
  to service_role;

-- Direct writes by the service key (or anyone else) are refused. The RPC above
-- is the only path, and it requires a verified attestation.
create or replace function public.orvanta_guard_owner_decision_auth()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.auth_legacy is true then
    -- Labelling a pre-existing row, never a new decision from the app.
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
  return new;
end
$$;

drop trigger if exists orvanta_guard_owner_decision_auth on public.company_owner_decisions;
create trigger orvanta_guard_owner_decision_auth
  before insert on public.company_owner_decisions
  for each row execute function public.orvanta_guard_owner_decision_auth();

revoke all on function public.orvanta_guard_owner_decision_auth() from public, anon, authenticated, service_role;

-- The service role may read the record, never write it directly.
revoke insert, update, delete on table public.company_owner_decisions from service_role;
grant select on table public.company_owner_decisions to service_role;

create or replace function public.company_owner_decisions_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'OWNER_DECISIONS_APPEND_ONLY';
end
$$;

drop trigger if exists company_owner_decisions_no_change on public.company_owner_decisions;
create trigger company_owner_decisions_no_change
  before update or delete on public.company_owner_decisions
  for each row execute function public.company_owner_decisions_append_only();

-- Budget and idea gates: a new approval is backed only by a decision with a
-- verified session, not by a legacy row and not by a name written in the code.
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
    and btrim(d.decided_by) <> ''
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
        and btrim(d.decided_by) <> ''
        and d.effects ->> 'kind' in ('IDEA_APPROVAL', 'IDEA_BUDGET_APPROVAL')
        and d.effects ->> 'ideaId' = new.id
    ) then
      raise exception 'TEAM_IDEA_OWNER_DECISION_REQUIRED: idea % needs a recorded owner decision before approval', new.id using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;
