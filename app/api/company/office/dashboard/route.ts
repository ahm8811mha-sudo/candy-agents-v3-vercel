import { NextRequest, NextResponse } from "next/server";
import { requireCompanyContext } from "@/lib/company-os/context";
import { loadOfficeDashboard } from "@/lib/company/officeDashboardServer";

export const dynamic = "force-dynamic";

/** GET: the /office operations dashboard (KPIs, needs-action, stuck queue, drill-down). Read-only. */
export async function GET(req: NextRequest) {
  const auth = await requireCompanyContext(req);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json({ ok: true, ...(await loadOfficeDashboard(auth.context.tenantId)) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "تعذر قراءة لوحة العمليات. حدّث الصفحة للمحاولة مجدداً." }, { status: 503 });
  }
}
