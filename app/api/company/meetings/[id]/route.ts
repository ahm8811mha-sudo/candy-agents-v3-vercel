import { NextRequest, NextResponse } from "next/server";
import { requireCompanyContext } from "@/lib/company-os/context";
import { getMeetingsStore } from "@/lib/company/meetingsStore";
import { meetingDetail, RuleError } from "@/lib/company/meetings";
import { POLICY_DEPARTMENTS } from "@/lib/company/policyDepartments";

export const dynamic = "force-dynamic";

/** GET: one meeting with its agenda, contributions, decisions, attachments and the policies that came from it. Read-only. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCompanyContext(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  try {
    const store = getMeetingsStore();
    const detail = await meetingDetail(store, auth.context.tenantId, decodeURIComponent(id));
    const policies = (await store.listPolicies(auth.context.tenantId)).filter((p) => p.meetingId === detail.meeting.id).map((p) => ({ id: p.id, department: p.department, departmentName: POLICY_DEPARTMENTS[p.department] || p.departmentName, title: p.title, status: p.status, version: p.version, awaitingChairman: p.status === "REVIEWED" && Boolean(p.submittedAt) }));
    return NextResponse.json({ ok: true, ...detail, policies }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof RuleError) return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
    return NextResponse.json({ ok: false, error: "تعذر قراءة الاجتماع." }, { status: 503 });
  }
}
