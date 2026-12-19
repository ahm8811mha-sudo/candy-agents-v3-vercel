import { effectivePolicy } from "@/lib/company/policySchedule";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCompanyContext } from "@/lib/company-os/context";
import { getMeetingsStore } from "@/lib/company/meetingsStore";
import { employeeName, RuleError } from "@/lib/company/meetings";
import { decidePolicyAsChairman, policyReviews } from "@/lib/company/policies";
import { isChairmanSession } from "@/lib/company/meetingsBridge";

export const dynamic = "force-dynamic";

/** GET: one policy with its versions and the meeting it came from. `canApprove` is true only for the chairman's own session. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCompanyContext(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  try {
    const store = getMeetingsStore();
    const policy = await store.getPolicy(auth.context.tenantId, decodeURIComponent(id));
    if (!policy) return NextResponse.json({ ok: false, error: "السياسة غير موجودة." }, { status: 404 });
    const [versions, meeting] = await Promise.all([store.listVersions(auth.context.tenantId, policy.id), policy.meetingId ? store.getMeeting(auth.context.tenantId, policy.meetingId) : null]);
    const checks = policyReviews(policy);
    return NextResponse.json({
      nextReviewerName: checks.next ? employeeName(checks.next) : null,
      checks: (policy.reviewTrail || []).map(r=>({...r,name:employeeName(r.by)})),
      ok: true, policy, effective: effectivePolicy(policy,versions), versions: versions.map((v) => ({ ...v, authorName: employeeName(v.author) })), authorName: employeeName(policy.author),
      reviewedByName: policy.reviewedBy ? employeeName(policy.reviewedBy) : null,
      meeting: meeting ? { id: meeting.id, title: meeting.title, meetingDate: meeting.meetingDate } : null,
      awaitingChairman: policy.status === "REVIEWED" && Boolean(policy.submittedAt),
      canApprove: isChairmanSession(auth.context.actor) && policy.status === "REVIEWED" && Boolean(policy.submittedAt),
    }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "تعذر قراءة السياسة." }, { status: 503 });
  }
}

const decisionSchema = z.object({ action: z.enum(["approve", "return"]), version: z.number().int().min(1), note: z.string().trim().max(1000).optional() });

/** POST: the chairman approves a policy or sends it back with a note. Owner session only: the bridge keys, the system key and the scheduler are refused. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCompanyContext(req, "OWNER");
  if (!auth.ok) return auth.response;
  if (!isChairmanSession(auth.context.actor)) {
    return NextResponse.json({ ok: false, code: "CHAIRMAN_ONLY", error: "الاعتماد النهائي لرئيس مجلس الإدارة وحده من جلسته داخل الموقع." }, { status: 403 });
  }
  const { id } = await params;
  try {
    const body = decisionSchema.parse(await req.json().catch(() => ({})));
    const policy = await decidePolicyAsChairman({ store: getMeetingsStore(), tenant: auth.context.tenantId }, decodeURIComponent(id), auth.context.actor.name, body);
    return NextResponse.json({ ok: true, status: policy.status, version: policy.version });
  } catch (error) {
    if (error instanceof RuleError) return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
    if (error instanceof z.ZodError) return NextResponse.json({ ok: false, error: "بيانات القرار غير صالحة." }, { status: 400 });
    return NextResponse.json({ ok: false, error: "تعذر حفظ القرار." }, { status: 503 });
  }
}
