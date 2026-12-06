// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { issueOwnerAccessSession } from "@/lib/security/personalAccess";
import { _clearOwnerSessionCache, isRevoked, verifyOwnerAccess } from "@/lib/security/ownerSessionGuard";
import { deviceFingerprint } from "@/lib/security/ownerSessionAudit";

const SECRET = "test-owner-cookie-secret-with-at-least-32-characters";
const NOW = Date.UTC(2026, 11, 6, 9, 0, 0);

function legacyCookie(issuedAtMs: number) {
  const exp = Math.floor(issuedAtMs / 1000) + 365 * 86_400;
  const encoded = Buffer.from(JSON.stringify({ sub: "private-owner", exp, ver: 1 })).toString("base64url");
  return `${encoded}.${createHmac("sha256", SECRET).update(encoded).digest("hex")}`;
}

function answer(status: { revoked_before: string | null; sid_revoked: boolean } | "error") {
  return vi.fn(async () => status === "error"
    ? new Response("nope", { status: 500 })
    : new Response(JSON.stringify(status), { status: 200, headers: { "content-type": "application/json" } }));
}

beforeEach(() => {
  vi.stubEnv("ORVANTA_OWNER_COOKIE_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SECRET_KEY", "service-key-for-tests-only");
  _clearOwnerSessionCache();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("owner cookie revocation", () => {
  it("a current cookie stays valid while nothing is revoked, and is checked with one RPC", async () => {
    const fetchMock = answer({ revoked_before: null, sid_revoked: false });
    vi.stubGlobal("fetch", fetchMock);
    const { token, sid } = await issueOwnerAccessSession(NOW);
    expect((await verifyOwnerAccess(token, NOW + 1000))?.sid).toBe(sid);
    expect((await verifyOwnerAccess(token, NOW + 2000))?.sid).toBe(sid);
    expect(fetchMock).toHaveBeenCalledTimes(1); // cached for a few seconds
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/rest/v1/rpc/orvanta_owner_session_status");
    expect(JSON.parse(String(init.body))).toEqual({ p_sid: sid });
  });

  it("a revoked session id ends that cookie only", async () => {
    vi.stubGlobal("fetch", answer({ revoked_before: null, sid_revoked: true }));
    const { token } = await issueOwnerAccessSession(NOW);
    expect(await verifyOwnerAccess(token, NOW + 1000)).toBeNull();
  });

  it("the epoch ends every cookie issued up to it, and spares a later one; a pre-claim cookie is dated from its expiry", async () => {
    const epoch = new Date(NOW).toISOString();
    vi.stubGlobal("fetch", answer({ revoked_before: epoch, sid_revoked: false }));
    const before = await issueOwnerAccessSession(NOW - 60_000);
    const after = await issueOwnerAccessSession(NOW + 60_000);
    expect(await verifyOwnerAccess(before.token, NOW + 1000)).toBeNull();
    _clearOwnerSessionCache();
    expect((await verifyOwnerAccess(after.token, NOW + 1000))?.sid).toBe(after.sid);
    _clearOwnerSessionCache();
    expect(await verifyOwnerAccess(legacyCookie(NOW - 3_600_000), NOW + 1000)).toBeNull();
    _clearOwnerSessionCache();
    expect(await verifyOwnerAccess(legacyCookie(NOW + 3_600_000), NOW + 3_700_000)).not.toBeNull();
    expect(isRevoked({ iat: 10 }, { revokedBefore: null, sidRevoked: false })).toBe(false);
  });

  it("with the database configured but silent, the first request is refused and a later one uses the last answer", async () => {
    const { token } = await issueOwnerAccessSession(NOW);
    vi.stubGlobal("fetch", answer("error"));
    expect(await verifyOwnerAccess(token, NOW + 1000)).toBeNull(); // no answer yet: refused
    vi.stubGlobal("fetch", answer({ revoked_before: null, sid_revoked: false }));
    expect(await verifyOwnerAccess(token, NOW + 2000)).not.toBeNull();
    vi.stubGlobal("fetch", answer("error"));
    expect(await verifyOwnerAccess(token, NOW + 20_000)).not.toBeNull(); // stale answer reused
  });

  it("without a database configured there is nothing to revoke against", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_URL", "");
    const { token } = await issueOwnerAccessSession(NOW);
    expect(await verifyOwnerAccess(token, NOW + 1000)).not.toBeNull();
  });

  it("an invalid or expired cookie never reaches the database", async () => {
    const fetchMock = answer({ revoked_before: null, sid_revoked: false });
    vi.stubGlobal("fetch", fetchMock);
    const { token } = await issueOwnerAccessSession(NOW);
    expect(await verifyOwnerAccess(token, NOW + 31 * 86_400_000)).toBeNull();
    expect(await verifyOwnerAccess("garbage.token", NOW)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("device fingerprint", () => {
  it("is stable for one browser's headers and differs across browsers", async () => {
    const h = (ua: string, lang = "ar-SA") => new Headers({ "user-agent": ua, "accept-language": lang });
    const a = await deviceFingerprint(h("Mozilla/5.0 A"));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await deviceFingerprint(h("Mozilla/5.0 A"))).toBe(a);
    expect(await deviceFingerprint(h("Mozilla/5.0 B"))).not.toBe(a);
    expect(await deviceFingerprint(h("Mozilla/5.0 A", "en-US"))).not.toBe(a);
  });
});
