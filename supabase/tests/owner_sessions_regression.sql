\set ON_ERROR_STOP on

-- Rollback-only. C-044 (migration 20261206000800): the log of owner cookie issuances flags new_device /
-- new_ip against what was seen before, and sessions can be revoked one at a time or all at once.
-- Test values are unique (c044-*) so a database that already holds real issuances cannot change the result.

begin;
set search_path = public, extensions, pg_temp;

create function pg_temp.expect_error(p_sql text, p_expected text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_expected or sqlerrm like '%' || p_expected || '%' then return; end if;
    raise exception 'expected % from [%], got: %', p_expected, left(p_sql, 140), sqlerrm;
  end;
  raise exception 'expected % from [%], but it succeeded', p_expected, left(p_sql, 140);
end
$$;

do $$
declare
  r jsonb;
  v_exp timestamptz := now() + interval '30 days';
begin
  -- First sight of a device and an address: both new.
  r := public.orvanta_log_owner_cookie_issuance('c044-sid-1', v_exp, '198.51.100.1', 'UA-1', 'c044-fp-1');
  if r <> '{"new_device": true, "new_ip": true}'::jsonb then raise exception 'first issuance flags: %', r; end if;
  -- Same device, same address: nothing new.
  r := public.orvanta_log_owner_cookie_issuance('c044-sid-2', v_exp, '198.51.100.1', 'UA-1', 'c044-fp-1');
  if r <> '{"new_device": false, "new_ip": false}'::jsonb then raise exception 'repeat issuance flags: %', r; end if;
  -- Same device, other address.
  r := public.orvanta_log_owner_cookie_issuance('c044-sid-3', v_exp, '198.51.100.2', 'UA-1', 'c044-fp-1');
  if r <> '{"new_device": false, "new_ip": true}'::jsonb then raise exception 'new ip flags: %', r; end if;
  -- Other device, known address.
  r := public.orvanta_log_owner_cookie_issuance('c044-sid-4', v_exp, '198.51.100.1', 'UA-2', 'c044-fp-2');
  if r <> '{"new_device": true, "new_ip": false}'::jsonb then raise exception 'new device flags: %', r; end if;
  if (select count(*) from public.owner_session_issuances where sid like 'c044-sid-%') <> 4 then raise exception 'issuances not all logged'; end if;
  if (select ua_hash from public.owner_session_issuances where sid = 'c044-sid-1') <> encode(sha256(convert_to('UA-1', 'UTF8')), 'hex') then
    raise exception 'ua hash is not sha256 of the user agent';
  end if;
  -- Hashes only: the raw IP and user-agent are never stored, and the IP hash is sha256 of the address.
  if exists (select 1 from public.owner_session_issuances where sid like 'c044-sid-%' and (ip_address is not null or user_agent is not null)) then
    raise exception 'a raw ip or user-agent was stored';
  end if;
  if (select ip_hash from public.owner_session_issuances where sid = 'c044-sid-1') <> encode(sha256(convert_to('198.51.100.1', 'UTF8')), 'hex') then
    raise exception 'ip hash is not sha256 of the address';
  end if;
  if exists (select 1 from public.owner_session_issuances where ip_address is not null or user_agent is not null) then
    raise exception 'a stored raw ip or user-agent remains in the log';
  end if;
  perform pg_temp.expect_error($q$select public.orvanta_log_owner_cookie_issuance('c044-sid-1', now(), '198.51.100.1', 'UA-1', 'c044-fp-1')$q$, 'duplicate key');
  perform pg_temp.expect_error($q$select public.orvanta_log_owner_cookie_issuance('', now(), 'x', 'x', 'x')$q$, 'OWNER_SESSION_SID_REQUIRED');
end
$$;

-- Revocation: one session by id, then everything by epoch.
do $$
declare
  s jsonb;
begin
  s := public.orvanta_owner_session_status('c044-sid-1');
  if (s ->> 'sid_revoked')::boolean then raise exception 'a fresh session is revoked'; end if;
  if public.orvanta_revoke_owner_sessions('c044-sid-1', 'test') <> 1 then raise exception 'revoke by sid did not hit one row'; end if;
  if not (public.orvanta_owner_session_status('c044-sid-1') ->> 'sid_revoked')::boolean then raise exception 'revoked sid not reported'; end if;
  if (public.orvanta_owner_session_status('c044-sid-2') ->> 'sid_revoked')::boolean then raise exception 'another session was revoked'; end if;
  if public.orvanta_revoke_owner_sessions('c044-sid-1', 'again') <> 0 then raise exception 'a revoked session was revoked twice'; end if;
  -- A cookie without a row (issued before the log existed) is never revoked per id.
  if (public.orvanta_owner_session_status('legacy-without-row') ->> 'sid_revoked')::boolean then raise exception 'unknown sid reported revoked'; end if;

  perform public.orvanta_revoke_owner_sessions(null, 'revoke all (test)');
  s := public.orvanta_owner_session_status('c044-sid-3');
  if (s ->> 'revoked_before') is null or (s ->> 'sid_revoked')::boolean is not true then raise exception 'epoch did not revoke: %', s; end if;
  if (select count(*) from public.owner_session_issuances where sid like 'c044-sid-%' and revoked_at is null) <> 0 then raise exception 'epoch left a session unrevoked'; end if;
end
$$;

-- The service role reads the log and runs the functions; it cannot write the log or the policy, and a client role sees nothing.
do $$
begin
  perform set_config('role', 'service_role', true);
  perform count(*) from public.owner_session_issuances;
  perform public.orvanta_owner_session_status('x');
  perform pg_temp.expect_error($q$insert into public.owner_session_issuances (sid, expires_at, ip_hash, ua_hash, device_fingerprint, new_device, new_ip) values ('c044-direct', now(), 'h', 'h', 'f', false, false)$q$, 'permission denied');
  perform pg_temp.expect_error($q$update public.owner_session_policy set revoked_before = null$q$, 'permission denied');
  perform pg_temp.expect_error($q$delete from public.owner_session_issuances$q$, 'permission denied');
  perform set_config('role', 'anon', true);
  perform pg_temp.expect_error($q$select * from public.owner_session_issuances$q$, 'permission denied');
  perform pg_temp.expect_error($q$select public.orvanta_owner_session_status('x')$q$, 'permission denied');
  perform set_config('role', 'postgres', true);
end
$$;

rollback;
