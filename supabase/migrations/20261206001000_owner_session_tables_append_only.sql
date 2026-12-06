-- C-044 follow-up. Migration 000800 granted select to service_role, but Supabase also gives
-- service_role every privilege on a new public table by default, so the app could still insert,
-- update or delete session audit rows directly. The audit and revocation tables are written only
-- through the security-definer functions; the service role may read them (the bridge endpoint).
revoke insert, update, delete, truncate, references, trigger on table public.owner_session_issuances from service_role;
revoke insert, update, delete, truncate, references, trigger on table public.owner_session_policy from service_role;
grant select on table public.owner_session_issuances to service_role;
grant select on table public.owner_session_policy to service_role;
