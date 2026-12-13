-- C-044 (Hares, condition 3): the owner session log stores hashes only. Before this, every issuance kept the
-- raw IP address and the raw user-agent next to their hashes. The raw values are not needed: "new device" is
-- decided by the device fingerprint (already a hash) and "new IP" can be decided by the IP hash.
--
-- What this does:
--   1. ip_address / user_agent stop being required and every existing row has them set to NULL. The hashes
--      (ip_hash, ua_hash, device_fingerprint) on those rows stay as they were, so history still compares.
--   2. orvanta_log_owner_cookie_issuance keeps its signature (the app still passes the request values) but
--      hashes them and stores only the hashes; new_ip is computed against ip_hash.
--   3. The raw-IP index goes; an ip_hash index replaces it.
-- Nothing else is touched: no session is revoked, no cookie changes.

alter table public.owner_session_issuances alter column ip_address drop not null;
update public.owner_session_issuances set ip_address = null, user_agent = null where ip_address is not null or user_agent is not null;
drop index if exists public.owner_session_issuances_ip_idx;
create index if not exists owner_session_issuances_ip_hash_idx on public.owner_session_issuances (ip_hash);
comment on column public.owner_session_issuances.ip_address is 'Deprecated, always NULL: the raw IP is not stored. Use ip_hash.';
comment on column public.owner_session_issuances.user_agent is 'Deprecated, always NULL: the raw user-agent is not stored. Use ua_hash.';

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
  v_ip_hash text := encode(sha256(convert_to(left(coalesce(nullif(btrim(p_ip), ''), 'unknown'), 64), 'UTF8')), 'hex');
  v_ua_hash text := encode(sha256(convert_to(left(coalesce(p_user_agent, ''), 300), 'UTF8')), 'hex');
begin
  if p_sid is null or btrim(p_sid) = '' then
    raise exception 'OWNER_SESSION_SID_REQUIRED' using errcode = 'P0001';
  end if;
  if p_device_fingerprint is null or btrim(p_device_fingerprint) = '' then
    raise exception 'OWNER_SESSION_FINGERPRINT_REQUIRED' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('owner_session_issuances'));
  v_new_device := not exists (select 1 from public.owner_session_issuances i where i.device_fingerprint = p_device_fingerprint);
  v_new_ip := not exists (select 1 from public.owner_session_issuances i where i.ip_hash = v_ip_hash);
  insert into public.owner_session_issuances (sid, expires_at, ip_address, ip_hash, user_agent, ua_hash, device_fingerprint, new_device, new_ip)
  values (p_sid, p_expires_at, null, v_ip_hash, null, v_ua_hash, p_device_fingerprint, v_new_device, v_new_ip);
  return jsonb_build_object('new_device', v_new_device, 'new_ip', v_new_ip);
end
$$;
revoke all on function public.orvanta_log_owner_cookie_issuance(text, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.orvanta_log_owner_cookie_issuance(text, timestamptz, text, text, text) to service_role;
