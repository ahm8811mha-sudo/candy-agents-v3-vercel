-- Hares, 13/12/2026: the owner-session log hashes the IP and the user-agent with HMAC-SHA256 keyed by a NEW,
-- independent secret (ORVANTA_SESSION_HASH_SECRET), instead of plain sha256. A plain hash of an IPv4 address can
-- be reversed by trying every address; a keyed hash cannot, without the key.
--
--   * hash_version: every row that exists before this migration is tagged 'v1' (plain sha256; nothing is deleted
--     or rehashed, the old hashes stay as they are). Every row written from now on is 'v2' (HMAC-SHA256).
--   * new_ip / new_device compare against v2 rows only, so a v1 hash is never compared with a v2 hash.
--   * The key lives in orvanta_private.session_hash_secret, installed by the release job from the env var, and
--     cannot be read or written by service_role. If it is missing or shorter than 32 characters the log function
--     raises OWNER_SESSION_HASH_SECRET_NOT_INSTALLED and writes nothing: no session is logged with a plain or
--     empty hash, and the sign-in route issues no cookie when the log write fails.
-- Nothing here changes a cookie, revokes a session, or rotates any existing secret.

alter table public.owner_session_issuances add column if not exists hash_version text not null default 'v1';
update public.owner_session_issuances set hash_version = 'v1' where hash_version is null or hash_version = '';
alter table public.owner_session_issuances drop constraint if exists owner_session_issuances_hash_version_chk;
alter table public.owner_session_issuances add constraint owner_session_issuances_hash_version_chk check (hash_version in ('v1', 'v2'));
comment on column public.owner_session_issuances.hash_version is 'v1 = plain sha256 (rows written before 13/12/2026); v2 = HMAC-SHA256 with ORVANTA_SESSION_HASH_SECRET.';
create index if not exists owner_session_issuances_hash_version_idx on public.owner_session_issuances (hash_version);

create schema if not exists orvanta_private;
create table if not exists orvanta_private.session_hash_secret (
  k text primary key,
  secret text not null,
  set_at timestamptz not null default now()
);
revoke all on table orvanta_private.session_hash_secret from public, anon, authenticated, service_role;

create or replace function public.orvanta_install_session_hash_secret(p_secret text)
returns void
language plpgsql
security definer
set search_path = orvanta_private, public
as $$
begin
  if current_user is not distinct from 'service_role' then
    raise exception 'SESSION_HASH_SECRET_PRIVILEGED' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_secret, ''))) < 32 then
    raise exception 'SESSION_HASH_SECRET_TOO_SHORT' using errcode = 'P0001';
  end if;
  insert into orvanta_private.session_hash_secret (k, secret, set_at)
  values ('hmac', btrim(p_secret), now())
  on conflict (k) do update set secret = excluded.secret, set_at = now();
end
$$;
revoke all on function public.orvanta_install_session_hash_secret(text) from public, anon, authenticated, service_role;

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
  v_secret text;
  v_ip_hash text;
  v_ua_hash text;
begin
  if p_sid is null or btrim(p_sid) = '' then
    raise exception 'OWNER_SESSION_SID_REQUIRED' using errcode = 'P0001';
  end if;
  if p_device_fingerprint is null or btrim(p_device_fingerprint) = '' then
    raise exception 'OWNER_SESSION_FINGERPRINT_REQUIRED' using errcode = 'P0001';
  end if;
  select s.secret into v_secret from orvanta_private.session_hash_secret s where s.k = 'hmac';
  if v_secret is null or length(v_secret) < 32 then
    raise exception 'OWNER_SESSION_HASH_SECRET_NOT_INSTALLED' using errcode = 'P0001';
  end if;
  v_ip_hash := encode(hmac(convert_to(left(coalesce(nullif(btrim(p_ip), ''), 'unknown'), 64), 'UTF8'), convert_to(v_secret, 'UTF8'), 'sha256'), 'hex');
  v_ua_hash := encode(hmac(convert_to(left(coalesce(p_user_agent, ''), 300), 'UTF8'), convert_to(v_secret, 'UTF8'), 'sha256'), 'hex');

  perform pg_advisory_xact_lock(hashtext('owner_session_issuances'));
  v_new_device := not exists (select 1 from public.owner_session_issuances i where i.hash_version = 'v2' and i.device_fingerprint = p_device_fingerprint);
  v_new_ip := not exists (select 1 from public.owner_session_issuances i where i.hash_version = 'v2' and i.ip_hash = v_ip_hash);
  insert into public.owner_session_issuances (sid, expires_at, ip_address, ip_hash, user_agent, ua_hash, device_fingerprint, new_device, new_ip, hash_version)
  values (p_sid, p_expires_at, null, v_ip_hash, null, v_ua_hash, p_device_fingerprint, v_new_device, v_new_ip, 'v2');
  return jsonb_build_object('new_device', v_new_device, 'new_ip', v_new_ip, 'hash_version', 'v2');
end
$$;
revoke all on function public.orvanta_log_owner_cookie_issuance(text, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.orvanta_log_owner_cookie_issuance(text, timestamptz, text, text, text) to service_role;
