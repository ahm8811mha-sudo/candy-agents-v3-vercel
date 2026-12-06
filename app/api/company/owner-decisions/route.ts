import { NextRequest, NextResponse } from "next/server";
import { requireCompanyContext } from "@/lib/company-os/context";
import { companyStartDate, listOwnerDecisions } from "@/lib/company/ownerDecisions";

export const dynamic = "force-dynamic";

/** GET: the owner's recorded decisions (his own words, date, source) and the company start date. Never writes. */
export async function GET(req: NextRequest) {
  const auth = await requireCompanyContext(req);
  if (!auth.ok) return auth.response;
  try {
    const [decisions, startDate] = await Promise.all([listOwnerDecisions(50, auth.context.tenantId), companyStartDate(auth.context.tenantId)]);
    return NextResponse.json({ ok: true, companyStartDate: startDate, ownerDecisions: decisions }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "تعذر قراءة قراراتك المسجلة. حدّث الصفحة." }, { status: 503 });
  }
}
