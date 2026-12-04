import { NextRequest, NextResponse } from "next/server";
import { requireCompanyContext } from "@/lib/company-os/context";
import { getMeetingsStore } from "@/lib/company/meetingsStore";
import { policyList } from "@/lib/company/policies";

export const dynamic = "force-dynamic";

/** GET: one row per department: its policy status, or none yet. Read-only. */
export async function GET(req: NextRequest) {
  const auth = await requireCompanyContext(req);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json({ ok: true, policies: await policyList(getMeetingsStore(), auth.context.tenantId) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "تعذر قراءة السياسات. حدّث الصفحة للمحاولة مجدداً." }, { status: 503 });
  }
}
