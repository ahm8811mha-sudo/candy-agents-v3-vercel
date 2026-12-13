import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { AGENT_BRIDGE_HEADER, CHAIRMAN_DIGEST_HEADER, authorizeBridgeHeaders } from "@/lib/security/agentBridgeAuth";

export const dynamic = "force-dynamic";

const DAY_MS = 86_400_000;

/**
 * Master bridge key only. Lists the owner cookie issuances since a time, each flagged new_device /
 * new_ip against everything seen before it, for a monitor to read.
 *
 * GET /api/bridge/security/owner-sessions?since=ISO[&limit=1..500][&flagged=1]
 * {
 *   ok, generatedAt, since,
 *   summary: { total, new_device, new_ip, flagged, revoked },
 *   policy: { revoked_before: ISO | null },
 *   issuances: [{ id, issued_at, expires_at, sid, ip_hash, ua_hash, device_fingerprint, hash_version,
 *                 new_device, new_ip, flagged, revoked_at }]   // newest first
 * }
 * Hashes only: the raw IP and user-agent are neither stored nor returned. `flagged` = new_device or new_ip. The first issuance ever logged has both flags true.
 */
export async function GET(req: NextRequest) {
  const access = authorizeBridgeHeaders({
    pathname: req.nextUrl.pathname,
    agentBridgeKey: req.headers.get(AGENT_BRIDGE_HEADER),
    chairmanDigestKey: req.headers.get(CHAIRMAN_DIGEST_HEADER),
  });
  if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });

  const sinceParam = req.nextUrl.searchParams.get("since");
  const sinceMs = sinceParam ? Date.parse(sinceParam) : Date.now() - DAY_MS;
  if (!Number.isFinite(sinceMs)) return NextResponse.json({ ok: false, error: "since must be an ISO time." }, { status: 400 });
  const limit = Math.min(Math.max(Number(req.nextUrl.searchParams.get("limit")) || 200, 1), 500);
  const onlyFlagged = req.nextUrl.searchParams.get("flagged") === "1";

  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ ok: false, error: "يتطلب قاعدة البيانات." }, { status: 503 });

  let query = supabase
    .from("owner_session_issuances")
    .select("id, issued_at, expires_at, sid, ip_hash, ua_hash, device_fingerprint, new_device, new_ip, revoked_at, hash_version")
    .gte("issued_at", new Date(sinceMs).toISOString())
    .order("issued_at", { ascending: false })
    .limit(limit);
  if (onlyFlagged) query = query.or("new_device.eq.true,new_ip.eq.true");
  const [rows, policy] = await Promise.all([
    query,
    supabase.from("owner_session_policy").select("revoked_before").eq("id", true).maybeSingle(),
  ]);
  if (rows.error) return NextResponse.json({ ok: false, error: "تعذر قراءة سجل الجلسات." }, { status: 500 });

  const issuances = (rows.data || []).map((row) => ({
    id: row.id,
    issued_at: row.issued_at,
    expires_at: row.expires_at,
    sid: row.sid,
    ip_hash: row.ip_hash,
    ua_hash: row.ua_hash,
    device_fingerprint: row.device_fingerprint,
    hash_version: row.hash_version ?? "v1",
    new_device: row.new_device === true,
    new_ip: row.new_ip === true,
    flagged: row.new_device === true || row.new_ip === true,
    revoked_at: row.revoked_at,
  }));
  return NextResponse.json({
    ok: true,
    generatedAt: new Date().toISOString(),
    since: new Date(sinceMs).toISOString(),
    summary: {
      total: issuances.length,
      new_device: issuances.filter((row) => row.new_device).length,
      new_ip: issuances.filter((row) => row.new_ip).length,
      flagged: issuances.filter((row) => row.flagged).length,
      revoked: issuances.filter((row) => row.revoked_at).length,
    },
    policy: { revoked_before: policy.data?.revoked_before ?? null },
    issuances,
  });
}
