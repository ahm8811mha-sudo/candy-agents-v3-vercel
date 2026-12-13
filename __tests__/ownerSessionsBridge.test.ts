// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { authorizeBridgeHeaders } from "@/lib/security/agentBridgeAuth";

const db = vi.hoisted(() => ({ rows: [] as unknown[], policy: null as unknown, error: null as unknown, lastQuery: [] as string[] }));
vi.mock("@/lib/supabase", () => {
  const chain = (data: unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "gte", "order", "limit", "or", "eq"]) c[m] = (...args: unknown[]) => { db.lastQuery.push(`${m}:${args.join(",")}`); return c; };
    c.maybeSingle = async () => ({ data: db.policy, error: null });
    c.then = (resolve: (v: unknown) => void) => resolve({ data, error: db.error });
    return c;
  };
  return { getSupabaseAdmin: () => ({ from: (table: string) => (table === "owner_session_policy" ? chain(null) : chain(db.rows)) }) };
});
import { GET } from "@/app/api/bridge/security/owner-sessions/route";

const row = (over: Record<string, unknown>) => ({
  id: "1", issued_at: "2026-12-06T09:00:00Z", expires_at: "2027-01-05T09:00:00Z", sid: "a".repeat(32), ip_hash: "h",
  ua_hash: "u", device_fingerprint: "f", hash_version: "v2", new_device: false, new_ip: false, revoked_at: null, ...over,
});
const req = (query = "", headers: Record<string, string> = { "x-agent-bridge-key": "master-key-for-tests" }) =>
  new NextRequest(`http://localhost/api/bridge/security/owner-sessions${query}`, { headers });

beforeEach(() => {
  vi.stubEnv("AGENT_BRIDGE_KEY", "master-key-for-tests");
  vi.stubEnv("CHAIRMAN_DIGEST_KEY", "digest-key-for-tests");
  db.rows = []; db.policy = null; db.error = null; db.lastQuery = [];
});

describe("GET /api/bridge/security/owner-sessions", () => {
  it("needs the master bridge key: no key, a wrong key, and the digest key are refused", async () => {
    expect((await GET(req("", {}))).status).toBe(401);
    expect((await GET(req("", { "x-agent-bridge-key": "wrong" }))).status).toBe(401);
    expect((await GET(req("", { "x-chairman-digest-key": "digest-key-for-tests" }))).status).toBe(401);
    expect(authorizeBridgeHeaders({ pathname: "/api/bridge/security/owner-sessions", agentBridgeKey: "master-key-for-tests", chairmanDigestKey: null, env: { AGENT_BRIDGE_KEY: "master-key-for-tests" } as unknown as NodeJS.ProcessEnv }).ok).toBe(true);
  });

  it("lists issuances with flags, a summary and the revocation policy", async () => {
    db.rows = [row({ id: "3", new_device: true, new_ip: true }), row({ id: "2", new_ip: true }), row({ id: "1", revoked_at: "2026-12-06T10:00:00Z" })];
    db.policy = { revoked_before: "2026-12-06T08:00:00Z" };
    const response = await GET(req("?since=2026-12-06T00:00:00Z"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ ok: true, since: "2026-12-06T00:00:00.000Z", summary: { total: 3, new_device: 1, new_ip: 2, flagged: 2, revoked: 1 }, policy: { revoked_before: "2026-12-06T08:00:00Z" } });
    expect(body.issuances[0]).toMatchObject({ id: "3", ip_hash: "h", ua_hash: "u", device_fingerprint: "f", hash_version: "v2", new_device: true, new_ip: true, flagged: true });
    expect(Object.keys(body.issuances[0]).sort()).toEqual(["device_fingerprint", "expires_at", "flagged", "hash_version", "id", "ip_hash", "issued_at", "new_device", "new_ip", "revoked_at", "sid", "ua_hash"]);
    expect(JSON.stringify(body)).not.toContain("master-key-for-tests");
    expect(JSON.stringify(body)).not.toMatch(/"(ip|ip_address|user_agent)"/);
    expect(db.lastQuery.join("|")).not.toMatch(/ip_address|user_agent/);
    expect(db.lastQuery).toContain("gte:issued_at,2026-12-06T00:00:00.000Z");
  });

  it("rejects a bad since and can list flagged only", async () => {
    expect((await GET(req("?since=yesterday"))).status).toBe(400);
    await GET(req("?flagged=1"));
    expect(db.lastQuery.some((q) => q.startsWith("or:"))).toBe(true);
  });
});
