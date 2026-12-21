import { NextRequest, NextResponse } from "next/server";
import { requireCompanyContext } from "@/lib/company-os/context";
import { logError } from "@/lib/logger";
import { getProjectDetail } from "@/lib/company/projectLifecycle";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCompanyContext(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!id || id.trim().length < 2) {
    return NextResponse.json({ ok: false, error: "معرّف المشروع غير صالح." }, { status: 400 });
  }

  try {
    const project = await getProjectDetail(id.trim(), auth.context.tenantId);
    if (!project) {
      return NextResponse.json({ ok: false, error: "المشروع غير موجود." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, project }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    await logError("PROJECT_DETAIL_FAILED", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "تعذر تحميل تفاصيل المشروع." },
      { status: 500 },
    );
  }
}
