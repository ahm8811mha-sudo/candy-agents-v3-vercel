import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { _clearOwnerSessionCache } from "@/lib/security/ownerSessionGuard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z.union([
  z.object({ scope: z.literal("all"), reason: z.string().trim().max(200).optional() }),
  z.object({ scope: z.literal("session"), sid: z.string().trim().regex(/^[0-9a-f]{32}$/), reason: z.string().trim().max(200).optional() }),
]);

/**
 * The owner ends sessions on the server. scope "session" ends one session id; scope "all" ends every
 * cookie issued up to now, this one included (sign in again afterwards). Only a signed-in owner session
 * reaches this: a bridge or system key does not.
 */
export async function POST(req: NextRequest) {
  const user = await authenticateRequest(req);
  if (!user || user.authMethod !== "OWNER_DEVICE") {
    return NextResponse.json({ ok: false, error: "يلزم جلسة المالك." }, { status: 401 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "طلب غير صالح." }, { status: 400 });
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ ok: false, error: "يتطلب قاعدة البيانات." }, { status: 503 });
  const { data, error } = await supabase.rpc("orvanta_revoke_owner_sessions", {
    p_sid: parsed.data.scope === "session" ? parsed.data.sid : null,
    p_reason: parsed.data.reason || (parsed.data.scope === "all" ? "revoke all by owner" : "revoke session by owner"),
  });
  if (error) return NextResponse.json({ ok: false, error: "تعذر تنفيذ الإلغاء." }, { status: 500 });
  _clearOwnerSessionCache();
  return NextResponse.json({ ok: true, scope: parsed.data.scope, revoked: Number(data) || 0 });
}
