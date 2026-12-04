import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCompanyContext } from "@/lib/company-os/context";
import { approveExternalSend } from "@/lib/company/projectSteps";
import { notifyAgent } from "@/lib/company/projectStepsBridge";
import { appendWorkEvent } from "@/lib/company/workEvents";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ taskId: z.string().trim().min(3).max(180), note: z.string().trim().max(600).optional() });

/**
 * The Chairman approves a prepared external send from his own session. An
 * agent key or system call can never reach this: an agent's say-so is never
 * the Chairman's approval.
 */
export async function POST(req: NextRequest) {
  const auth = await requireCompanyContext(req, "EMPLOYEE");
  if (!auth.ok) return auth.response;
  const { actor, tenantId, systemCall } = auth.context;
  if (systemCall || !["OWNER", "ADMIN"].includes(actor.role)) {
    return NextResponse.json({ ok: false, message: "اعتماد الإرسال الخارجي لرئيس مجلس الإدارة من جلسته فقط." }, { status: 403 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "طلب غير صالح." }, { status: 400 });
  try {
    const result = await approveExternalSend({ taskId: parsed.data.taskId, actorId: actor.id, note: parsed.data.note }, tenantId);
    await appendWorkEvent({ entityType: "task", entityId: result.taskId, actor: "owner", action: "external_send_approved", fromState: "awaiting_send_approval", toState: result.dueRule ? "awaiting_reply" : "IN_PROGRESS", note: `${result.title}: اعتمد رئيس المجلس الإرسال الخارجي.${parsed.data.note ? ` ${parsed.data.note}` : ""}`.slice(0, 600), evidence: actor.id }).catch(() => undefined);
    await notifyAgent(result.owner, `اعتمد رئيس المجلس الإرسال الخارجي لخطوة «${result.title}» (${result.taskId}). نفّذ الإرسال المعتمد كما هو، ثم سجّل رد الطرف الخارجي عند وصوله: POST /api/bridge/agents/${result.owner}/steps {"action":"external_reply","taskId":"${result.taskId}","receivedOn":"YYYY-MM-DD","summary":"…"}`).catch(() => undefined);
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "تعذر اعتماد الإرسال." }, { status: 400 });
  }
}
