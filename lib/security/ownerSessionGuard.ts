/**
 * Server-side revocation of owner cookies. A signed, unexpired cookie is also checked against the
 * revocation state kept in the database:
 *  - the epoch: every cookie issued at or before `revoked_before` is dead;
 *  - the session id: a cookie whose `sid` was revoked is dead (a cookie from before session ids has
 *    no sid and can only be ended by the epoch).
 * One RPC per check, cached for a few seconds per session. With no database configured there is
 * nothing to check (personal mode without a store). If the database is configured but cannot answer,
 * the last answer is used; with no answer yet the request is refused (the cookie itself is untouched,
 * so the next request works once the database answers).
 */
import { readOwnerAccessSession, type OwnerAccessSession } from "./personalAccess";

type Status = { revokedBefore: number | null; sidRevoked: boolean };

const TTL_MS = 10_000;
const STALE_MAX_MS = 10 * 60_000;
const cache = new Map<string, { at: number; status: Status }>();

export function _clearOwnerSessionCache() {
  cache.clear();
}

function endpoint() {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").trim().replace(/\/$/, "");
  const key = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  return url && key ? { url, key } : null;
}

async function fetchStatus(sid: string | null): Promise<Status> {
  const target = endpoint();
  if (!target) throw new Error("no database");
  const response = await fetch(`${target.url}/rest/v1/rpc/orvanta_owner_session_status`, {
    method: "POST",
    headers: { apikey: target.key, authorization: `Bearer ${target.key}`, "content-type": "application/json" },
    body: JSON.stringify({ p_sid: sid ?? "" }),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`status ${response.status}`);
  const body = (await response.json()) as { revoked_before?: string | null; sid_revoked?: boolean } | null;
  if (!body || typeof body !== "object") throw new Error("bad answer");
  return {
    revokedBefore: body.revoked_before ? Date.parse(body.revoked_before) : null,
    sidRevoked: body.sid_revoked === true,
  };
}

export function isRevoked(session: Pick<OwnerAccessSession, "iat">, status: Status): boolean {
  if (status.sidRevoked) return true;
  return status.revokedBefore !== null && Number.isFinite(status.revokedBefore) && session.iat * 1000 <= status.revokedBefore;
}

export async function ownerSessionRevoked(session: OwnerAccessSession, now = Date.now()): Promise<boolean> {
  if (!endpoint()) return false;
  const key = session.sid || "";
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return isRevoked(session, hit.status);
  try {
    const status = await fetchStatus(session.sid);
    cache.set(key, { at: now, status });
    return isRevoked(session, status);
  } catch {
    if (hit && now - hit.at < STALE_MAX_MS) return isRevoked(session, hit.status);
    return true;
  }
}

/** The signed-in owner session, or null when the cookie is invalid, expired, or revoked. */
export async function verifyOwnerAccess(token: string | null | undefined, now = Date.now()): Promise<OwnerAccessSession | null> {
  const session = await readOwnerAccessSession(token, now);
  if (!session) return null;
  return (await ownerSessionRevoked(session, now)) ? null : session;
}
