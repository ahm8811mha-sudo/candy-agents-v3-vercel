-- C-044: every owner cookie issuance is logged (time, IP, user-agent hash, device fingerprint) and
-- flagged new_device / new_ip against what was seen before; owner sessions can be revoked, one by
-- id or all at once (a revocation epoch). Nothing here changes an existing cookie: a cookie issued
-- before this migration has no row and stays valid until it expires or an epoch revokes it.

create table if not exists public.owner_session_issuances (
  id uuid primary key default gen_random_uuid(),
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  sid text not null unique,
  ip_address text not null,
  ip_hash text not null,
  user_agent text,
  ua_hash text not null,
  device_fingerprint text not null,
  new_device boolean not null,
  new_ip boolean not null,
  revoked_at timestamptz,
  revoked_reason text
);
create index if not exists owner_session_issuances_issued_at_idx on public.owner_session_issuances (issued_at desc);
create index if not exists owner_session_issuances_device_idx on public.owner_session_issuances (device_fingerprint);
create index if not exists owner_session_issuances_ip_idx on public.owner_session_issuances (ip_address);

create table if not exists public.owner_session_policy (
  id boolean primary key default true check (id),
  revoked_before timestamptz,
  updated_at timestamptz not null default now(),
  updated_reason text
);
insert into public.owner_session_policy (id) values (true) on conflict do nothing;

alter table public.owner_session_issuances enable row level security;
alter table public.owner_session_policy enable row level security;
revoke all on table public.owner_session_issuances from public, anon, authenticated;
revoke all on table public.owner_session_policy from public, anon, authenticated;
grant select on table public.owner_session_issuances to service_role;
grant select on table public.owner_session_policy to service_role;

-- Logs one issuance and returns what was new about it. The service key can read the log and call these
-- functions, but cannot insert, edit or delete log rows directly.
create or replace function public.orvanta_log_owner_cookie_issuance(
  p_sid text, p_expires_at timestamptz, p_ip text, p_user_agent text, p_device_fingerprint text
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_new_device boolean;
  v_new_ip boolean;
  v_ip text := left(coalesce(nullif(btrim(p_ip), ''), 'unknown'), 64);
  v_ua text := left(coalesce(p_user_agent, ''), 300);
begin
  if p_sid is null or btrim(p_sid) = '' then
    raise exception 'OWNER_SESSION_SID_REQUIRED' using errcode = 'P0001';
  end if;
  if p_device_fingerprint is null or btrim(p_device_fingerprint) = '' then
    raise exception 'OWNER_SESSION_FINGERPRINT_REQUIRED' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('owner_session_issuances'));
  v_new_device := not exists (select 1 from public.owner_session_issuances i where i.device_fingerprint = p_device_fingerprint);
  v_new_ip := not exists (select 1 from public.owner_session_issuances i where i.ip_address = v_ip);
  insert into public.owner_session_issuances (sid, expires_at, ip_address, ip_hash, user_agent, ua_hash, device_fingerprint, new_device, new_ip)
  values (p_sid, p_expires_at, v_ip, encode(sha256(convert_to(v_ip, 'UTF8')), 'hex'), v_ua,
          encode(sha256(convert_to(v_ua, 'UTF8')), 'hex'), p_device_fingerprint, v_new_device, v_new_ip);
  return jsonb_build_object('new_device', v_new_device, 'new_ip', v_new_ip);
end
$$;

-- p_sid: revoke that session. p_sid null: revoke every session issued up to now (the epoch).
create or replace function public.orvanta_revoke_owner_sessions(p_sid text, p_reason text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_sid is not null and btrim(p_sid) <> '' then
    update public.owner_session_issuances set revoked_at = now(), revoked_reason = left(coalesce(p_reason, 'revoked'), 200)
    where sid = p_sid and revoked_at is null;
    get diagnostics v_count = row_count;
    return v_count;
  end if;
  update public.owner_session_policy
  set revoked_before = greatest(coalesce(revoked_before, 'epoch'::timestamptz), now()), updated_at = now(),
      updated_reason = left(coalesce(p_reason, 'revoke all'), 200)
  where id;
  update public.owner_session_issuances set revoked_at = now(), revoked_reason = left(coalesce(p_reason, 'revoke all'), 200)
  where revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- One round trip per check: the epoch, and whether this session id was revoked.
create or replace function public.orvanta_owner_session_status(p_sid text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'revoked_before', (select p.revoked_before from public.owner_session_policy p where p.id),
    'sid_revoked', coalesce((select i.revoked_at is not null from public.owner_session_issuances i where i.sid = p_sid), false)
  );
$$;

revoke all on function public.orvanta_log_owner_cookie_issuance(text, timestamptz, text, text, text) from public, anon, authenticated;
revoke all on function public.orvanta_revoke_owner_sessions(text, text) from public, anon, authenticated;
revoke all on function public.orvanta_owner_session_status(text) from public, anon, authenticated;
grant execute on function public.orvanta_log_owner_cookie_issuance(text, timestamptz, text, text, text) to service_role;
grant execute on function public.orvanta_revoke_owner_sessions(text, text) to service_role;
grant execute on function public.orvanta_owner_session_status(text) to service_role;
