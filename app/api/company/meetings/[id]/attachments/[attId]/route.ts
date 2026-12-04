import { NextRequest, NextResponse } from "next/server";
import { requireCompanyContext } from "@/lib/company-os/context";
import { getMeetingsStore } from "@/lib/company/meetingsStore";
import { meetingAttachment, RuleError } from "@/lib/company/meetings";

export const dynamic = "force-dynamic";

/** GET: the text stored with one meeting attachment. Read-only. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; attId: string }> }) {
  const auth = await requireCompanyContext(req);
  if (!auth.ok) return auth.response;
  const { id, attId } = await params;
  try {
    return NextResponse.json({ ok: true, ...(await meetingAttachment(getMeetingsStore(), auth.context.tenantId, decodeURIComponent(id), decodeURIComponent(attId))) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof RuleError) return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
    return NextResponse.json({ ok: false, error: "تعذر قراءة المرفق." }, { status: 503 });
  }
}
