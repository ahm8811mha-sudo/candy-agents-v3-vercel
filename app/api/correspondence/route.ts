import { requireCompanyContext } from "@/lib/company-os/context";
import { isChairmanSession } from "@/lib/company/meetingsBridge";
import { getTenantId } from "@/lib/tenant";
import { z } from "zod";
import { NextRequest, NextResponse } from "next/server";
import {
  archiveCorrespondence,
  canUseRealEmail,
  createDraft,
  currentEmailProvider,
  emailReadiness,
  hasCorrespondenceDb,
  listCorrespondence,
  pendingMailReviewer,
  sendCorrespondence,
  syncGmailInbox,
} from "@/lib/company/correspondence";
import { assignCorrespondenceTask, listCorrespondenceTasks } from "@/lib/company/correspondenceTasks";

async function check(req:NextRequest) {
  const auth = await requireCompanyContext(req,"MANAGER");
  if (!auth.ok) return auth;
  if (auth.context.tenantId !== getTenantId()) return {ok:false as const,response:NextResponse.json({ok:false,error:"صندوق شركة مختلفة."},{status:403})};
  return auth;
}

export async function GET(req:NextRequest) {
  const auth = await check(req);
  if (!auth.ok) return auth.response;
  try { return await mailbox(isChairmanSession(auth.context.actor)); }
  catch { return NextResponse.json({ok:false,error:"تعذّرت قراءة سجل البريد."},{status:503}); }
}

async function mailbox(owner:boolean) {
  const messages = await listCorrespondence();
  const tasks = await listCorrespondenceTasks();
  const gmail = emailReadiness();
  return NextResponse.json({
    ok: true,
    messages: messages.map(m=>({...m,reviewer:pendingMailReviewer(m),canSend:owner && pendingMailReviewer(m)==="owner"})),
    tasks,
    readiness: {
      database: hasCorrespondenceDb(),
      realEmail: canUseRealEmail(),
      provider: currentEmailProvider(),
      fromEmail: process.env.GMAIL_SENDER_EMAIL || process.env.CORRESPONDENCE_FROM_EMAIL || null,
      gmailReady: gmail.ready,
      missingGmailKeys: gmail.missing,
    },
  });
}

export async function POST(req: NextRequest) {
  const auth = await check(req);
  if (!auth.ok) return auth.response;
  try { return await act(req,auth.context.actor); }
  catch (e) { return NextResponse.json({ok:false,error:e instanceof Error ? e.message : "تعذّر تأكيد العملية."},{status:409}); }
}

async function act(req:NextRequest,actor:import("@/lib/auth").AuthUser) {
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "save");

  if (action === "sync") {
    const result = await syncGmailInbox();
    const messages = await listCorrespondence();
    const tasks = await listCorrespondenceTasks();
    return NextResponse.json({ ok: true, ...result, messages, tasks });
  }

  if (action === "assignTask") {
    try {
      const task = await assignCorrespondenceTask({
        messageId: String(body.messageId || ""),
        agentId: String(body.agentId || ""),
        instruction: String(body.instruction || ""),
      });
      const tasks = await listCorrespondenceTasks();
      return NextResponse.json({ ok: true, task, tasks });
    } catch (error) {
      return NextResponse.json(
        { ok: false, error: error instanceof Error ? error.message : "ASSIGN_FAILED" },
        { status: 400 }
      );
    }
  }

  if (action === "send") {
    if (!isChairmanSession(actor) || body.confirm !== true) return NextResponse.json({ok:false,error:"يتطلب الإرسال تأكيد رئيس مجلس الإدارة."},{status:403});
    const result = await sendCorrespondence(body, actor);
    return NextResponse.json({ ok: true, ...result });
  }

  if (action === "archive") {
    const message = await archiveCorrespondence(String(body.id || ""));
    return NextResponse.json({ ok: Boolean(message), message });
  }

  if (action!=="save" && action!=="submit") return NextResponse.json({ok:false,error:"إجراء مجهول."},{status:400});
  const parsed = z.object({toEmail:z.email(),subject:z.string().trim().min(1).max(300).regex(/^[^\r\n]+$/),
    bodyText:z.string().trim().min(1).max(30000),contactType:z.enum(["GOVERNMENT","COMPANY","INDIVIDUAL"]).optional()}).safeParse(body);
  if (!parsed.success) return NextResponse.json({ok:false,error:"أكمل البريد والموضوع والنص."},{status:400});
  const message = await createDraft({ ...parsed.data, needsApproval: action==="submit" });
  return NextResponse.json({ ok: true, message });
}
