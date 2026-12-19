import { NextRequest, NextResponse } from "next/server";
import {
  listApprovals,
  getApprovalCritical,
  decideApprovalCritical,
  deferApprovalCritical,
  reviveDueDeferrals,
  reopenApprovalCritical,
  approvalStats,
  type ApprovalStatus,
  type ApprovalItem,
  writeApprovalCritical,
} from "@/lib/approvals";
import { applyTaskFundingDecision } from "@/lib/companyExecutionSystem";
import { executeApprovedTrade } from "@/lib/trading/executeApproval";
import { recognizeIncome, applySalesChange } from "@/lib/company/sales";
import { executeApprovedIdea } from "@/lib/company/ideaExecution";
import {
  decideCompanyExecutionApprovalCritical,
  executeGovernedApprovalDecision,
  isCompanyExecutionApproval,
} from "@/lib/company/governedApprovalExecution";
import { authenticateRequest, isAuthEnabled } from "@/lib/auth";
import { canSignOff, canSignOffMoney } from "@/lib/company/access";
import { recordBudgetOwnerDecision, recordExecutionApprovalOwnerDecision, recordIdeaOwnerDecision } from "@/lib/company/projectGovernance";
import { ownerDecisionAuthFromRequest } from "@/lib/company/ownerDecisionAuth";
import { approvalTierForDecision } from "@/lib/company/governance";
import { isChairmanSession } from "@/lib/company/meetingsBridge";
import { isOwnerReadySpend, chairmanSpendBlock, approvalVisibleToChairman, readSpendChain, type SpendOption } from "@/lib/company/spendChain";
import { settleChairmanCommandForSpend } from "@/lib/company/chairmanCommands";
import { recordAuditCritical } from "@/lib/company/audit";
import { hydrateCompany } from "@/lib/company/hydrate";
import { executeProjectInternalActions } from "@/lib/company/internalAgentExecutor";
import { restoreProgressedSteps, snapshotProjectSteps } from "@/lib/company/projectSteps";
import { runProjectSweep } from "@/lib/company/projectStepsBridge";
import { assertApprovalDecisionAllowedDuringOwnerAbsence } from "@/lib/company/ownerAbsence";
import { requireCompanyContext } from "@/lib/company-os/context";
import { assertIdeaDecisionReady } from "@/lib/company/ideas";
import { getTenantId } from "@/lib/tenant";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** GET: the actionable decision queue (trades / budget / CEO items). */
export async function GET(req: NextRequest) {
  const auth = await requireCompanyContext(req);
  if (!auth.ok) return auth.response;
  if (auth.context.tenantId !== getTenantId()) return NextResponse.json({ ok: false, error: "هذه الواجهة تخص شركة النشر الحالية." }, { status: 403 });
  await hydrateCompany();
  // Deferred items whose reminder date passed come back on every queue read.
  await reviveDueDeferrals();
  const status = req.nextUrl.searchParams.get("status") as ApprovalStatus | null;
  const approvals = listApprovals(status || undefined).filter(approvalVisibleToChairman);
  return NextResponse.json({
    ok: true,
    approvals,
    stats: {
      pending: approvals.filter((item) => item.status === "PENDING").length,
      approved: approvals.filter((item) => item.status === "APPROVED").length,
      rejected: approvals.filter((item) => item.status === "REJECTED").length,
      deferred: approvals.filter((item) => item.status === "DEFERRED").length,
      total: approvals.length,
    },
  });
}

/** POST: approve or reject an item. */
export async function POST(req: NextRequest) {
  const auth = await requireCompanyContext(req, "MANAGER");
  if (!auth.ok) return auth.response;
  if (auth.context.tenantId !== getTenantId()) return NextResponse.json({ ok: false, error: "هذه الواجهة تخص شركة النشر الحالية." }, { status: 403 });
  try {
    await hydrateCompany();
    const body = await req.json().catch(() => ({}));
    const id = String(body.id || "");
    let decision: "APPROVED" | "REJECTED" | "DEFERRED" | null =
      body.decision === "REJECTED"
        ? "REJECTED"
        : body.decision === "APPROVED"
          ? "APPROVED"
          : body.decision === "DEFERRED"
            ? "DEFERRED"
            : null;

    if (!id || !decision) {
      return NextResponse.json({ ok: false, error: "يلزم معرّف العنصر والقرار (APPROVED/REJECTED/DEFERRED)" }, { status: 400 });
    }

    const target = await getApprovalCritical(id, auth.context.tenantId);
    if (!target) return NextResponse.json({ ok: false, error: "العنصر غير موجود" }, { status: 404 });
    // Choosing one of Sultan's scored options: a paid option approves up to its
    // amount; a zero-riyal option closes the spend request with no money out.
    let chosenOption: SpendOption | null = null;
    if (body.optionKey) {
      chosenOption = readSpendChain(target)?.optionSet?.find((o) => o.key === String(body.optionKey)) || null;
      if (!chosenOption) return NextResponse.json({ ok: false, error: "الخيار غير موجود في هذا الطلب." }, { status: 400 });
      decision = chosenOption.amountSAR > 0 ? "APPROVED" : "REJECTED";
    }
    const tier = approvalTierForDecision(target.amount, target.metadata);
    const user = auth.context.actor;
    const access = canSignOff(user.role, tier);
    if (!access.allowed) return NextResponse.json({ ok: false, error: access.reason }, { status: 403 });
    // Money is the Chairman's alone: only a signed-in OWNER session approves an amount above zero (C-038).
    const amountSAR = Math.max(Number(target.amount) || 0, Number(target.metadata?.requestedBudget) || 0, chosenOption?.amountSAR || 0);
    if (decision === "APPROVED") {
      const money = canSignOffMoney(user?.role ?? null, amountSAR);
      if (!money.allowed) return NextResponse.json({ ok: false, error: money.reason }, { status: 403 });
    }
    if (decision === "APPROVED" && target.status !== "APPROVED") {
      if ((amountSAR > 0 || target.type === "IDEA") && !isChairmanSession(user)) {
        return NextResponse.json({ ok: false, error: "القرار يتطلب جلسة رئيس مجلس الإدارة داخل الموقع." }, {status:403});
      }
      if (amountSAR > 0 && (Number(target.amount) !== amountSAR || !isOwnerReadySpend(readSpendChain(target)))) {
        return NextResponse.json({ok:false,error:"أكمل سلسلة المراجعة للمبلغ نفسه قبل الاعتماد."},{status:409});
      }
      if (target.metadata?.actionKind === "OPPORTUNITY_RADAR_PILOT") {
        const { getIdeaCritical } = await import("@/lib/company/ideas");
        const { radarStudyReady } = await import("@/lib/company/opportunityPolicy");
        const studyId = String(target.metadata.studyIdeaId || "");
        const title = String((target.metadata.opportunity as {title?:string})?.title || "");
        if (!studyId || !radarStudyReady(await getIdeaCritical(studyId, auth.context.tenantId),title)) {
          return NextResponse.json({ok:false,error:"لا يمكن اعتماد التجربة قبل فحص الفرصة واعتماد دراستها."},{status:409});
        }
      }
    }
    if (decision === "APPROVED" && target.type === "IDEA" && target.status !== "APPROVED") {
      await assertIdeaDecisionReady(String(target.metadata?.ideaId || ""), auth.context.tenantId);
    }
    if (["APPROVED", "REJECTED"].includes(target.status) && target.status !== decision) {
      return NextResponse.json({ ok: false, error: "صدر قرار مختلف بالفعل. حدّث الصفحة." }, { status: 409 });
    }
    // Deferral: leaves the queue with a reason + reminder date + an assignee
    // who prepares the item, then returns automatically when the date passes.
    if (decision === "DEFERRED") {
      const deferringUser = await authenticateRequest(req);
      const deferredBy = deferringUser?.name || String(body.decidedBy || "المالك");
      const item = await deferApprovalCritical(id, {
        reason: String(body.note || ""),
        remindAt: String(body.remindAt || ""),
        assignedTo: body.assignedTo ? String(body.assignedTo) : undefined,
        deferredBy,
      });
      if (!item) {
        return NextResponse.json({ ok: false, error: "العنصر غير موجود" }, { status: 404 });
      }
      if (!getSupabaseAdmin()) await recordAuditCritical({
        id: `aud-approval-${item.id}-deferred-${Date.now()}`,
        actor: deferredBy,
        role: deferringUser?.role,
        action: "DEFER",
        entityType: (item.type || "APPROVAL").toLowerCase(),
        entityId: item.id,
        detail: `تأجيل: ${item.title} · حتى ${String(body.remindAt).slice(0, 10)}${body.assignedTo ? ` · المسؤول: ${body.assignedTo}` : ""}`,
        metadata: { approvalId: item.id, approvalType: item.type, decision: "DEFERRED" },
      });
      return NextResponse.json({ ok: true, item, execution: null, stats: approvalStats() });
    }

    // F2 — enforce the authority matrix in the API, not just the UI.
    // Read-through lookup: the item may live on another serverless instance.

    // The approver is the signed-in session, never a name the caller sends (C-038).
    const decidedBy = user?.name || "مستخدم غير موثّق";
    const ownerAuth = ownerDecisionAuthFromRequest(req, user);
    const note = chosenOption
      ? `اختار رئيس مجلس الإدارة الخيار (${chosenOption.key}): ${chosenOption.label}${chosenOption.amountSAR > 0 ? ` · بسقف ${chosenOption.amountSAR} ر.س` : " · بلا صرف"}${body.note ? ` · ${String(body.note)}` : ""}`
      : body.note ? String(body.note) : undefined;
    if (decision === "APPROVED" || decision === "REJECTED") {
      const spendBlock = chairmanSpendBlock(user?.role || (!isAuthEnabled() ? "OWNER" : null), target);
      if (spendBlock) return NextResponse.json({ ok: false, error: spendBlock }, { status: 403 });
    }
    let result: ApprovalItem | null = null;
    let execution: unknown = null;

    if (target) {
      await assertApprovalDecisionAllowedDuringOwnerAbsence({
        tenantId: user?.tenantId,
        approval: target,
        actorRole: user?.role || (!isAuthEnabled() ? "OWNER" : null),
        decision,
      });
    }

    // The owner's decision is recorded in his name BEFORE any approved budget is written;
    // the database refuses an approved budget above zero without it (20261206000300).
    // The approver written on every APPROVED row is the name on this decision (C-044), so an execution
    // approval by the owner records one even when it asks for no money.
    let ownerDecisionId: string | undefined;
    if (target && decision === "APPROVED" && user?.role === "OWNER") {
      if (isCompanyExecutionApproval(target)) {
        if (!ownerAuth && amountSAR > 0) return NextResponse.json({ ok: false, error: "يلزم جلسة رئيس مجلس الإدارة المصادق عليها لتسجيل قرار الميزانية." }, { status: 403 });
        // Later release: a no-spend approval also needs the verified owner decision, so it too needs his authenticated session.
        if (!ownerAuth && target.status !== "APPROVED") return NextResponse.json({ ok: false, code: "OWNER_DECISION_REQUIRED", error: "يلزم جلسة رئيس مجلس الإدارة المصادق عليها لتسجيل قرار الاعتماد." }, { status: 403 });
        if (ownerAuth) {
          const recorded = amountSAR > 0
            ? await recordBudgetOwnerDecision({ kind: "PROJECT_BUDGET_APPROVAL", approvalId: target.id, projectId: String(target.metadata?.entityId || ""), amountSAR, title: target.title, note, sessionName: decidedBy, auth: ownerAuth }, auth.context.tenantId)
            : await recordExecutionApprovalOwnerDecision({ approvalId: target.id, projectId: String(target.metadata?.entityId || ""), title: target.title, note, sessionName: decidedBy, auth: ownerAuth }, auth.context.tenantId);
          ownerDecisionId = recorded.decision.id;
        }
      } else if (target.type === "IDEA" && target.metadata?.ideaId) {
        if (!ownerAuth) return NextResponse.json({ ok: false, error: "يلزم جلسة رئيس مجلس الإدارة المصادق عليها لتسجيل قرار الفكرة." }, { status: 403 });
        await recordIdeaOwnerDecision({ approvalId: target.id, ideaId: String(target.metadata.ideaId), title: target.title, amountSAR, sessionName: decidedBy, auth: ownerAuth }, auth.context.tenantId);
      }
    }

    if (target && isCompanyExecutionApproval(target)) {
      // The canonical execution path commits the approval and every dependent
      // state change in one transaction; there is nothing to reopen on error.
      // The decision RPC rewrites every step of the project (TODO on approval,
      // BLOCKED on rejection). Steps already under way or delivered keep their
      // state, and a rejection stops only the spend: no-spend steps go back to
      // their owners (project #5 stayed frozen for three months otherwise).
      const projectIdForSteps = String(target.metadata?.entityId || "");
      const stepSnapshot = projectIdForSteps ? await snapshotProjectSteps(projectIdForSteps).catch(() => []) : [];
      // Later release: approving an execution project, with or without money, needs the verified owner decision id.
      if (decision === "APPROVED" && target.status !== "APPROVED" && !ownerDecisionId) {
        return NextResponse.json({ ok: false, code: "OWNER_DECISION_REQUIRED", error: "اعتماد مشروع تنفيذ، بصرف أو بلا صرف، يحتاج قرار رئيس مجلس الإدارة المسجّل من جلسته المصادق عليها." }, { status: 403 });
      }
      const atomic = await decideCompanyExecutionApprovalCritical({
        approval: target,
        decision,
        decidedBy,
        note,
        actorRole: user?.role,
        tier,
        ownerDecisionId,
      });
      result = atomic.approval;
      execution = atomic.execution;
      if (projectIdForSteps) {
        await restoreProgressedSteps(stepSnapshot).catch(() => undefined);
        await runProjectSweep({ projectId: projectIdForSteps, actor: decidedBy }).catch(() => undefined);
      }
      if (decision === "APPROVED") {
        const projectId = String(target.metadata?.entityId || atomic.execution.entityId || "");
        try {
          const delivery = await executeProjectInternalActions(projectId, decidedBy, user?.tenantId);
          execution = { ...atomic.execution, delivery };
        } catch (executionError) {
          execution = {
            ...atomic.execution,
            delivery: {
              status: "EXECUTION_ATTENTION",
              error: executionError instanceof Error ? executionError.message : "تعذر تشغيل الوكلاء بعد الاعتماد.",
            },
          };
        }
      }
    } else {
      result = await decideApprovalCritical(id, decision, decidedBy, note, auth.context.tenantId);
      if (!result) {
        return NextResponse.json({ ok: false, error: "العنصر غير موجود" }, { status: 404 });
      }

      try {
        // F1 — append-only, retry-safe audit trail for every sign-off.
        if (!getSupabaseAdmin()) await recordAuditCritical({
          id: `aud-approval-${result.id}-${decision.toLowerCase()}`,
          actor: decidedBy,
          role: user?.role,
          action: decision === "APPROVED" ? "APPROVE" : "REJECT",
          entityType: (result.type || "APPROVAL").toLowerCase(),
          entityId: result.id,
          detail: `${decision === "APPROVED" ? "اعتماد" : "رفض"}: ${result.title}`,
          tier,
          metadata: {
            approvalId: result.id,
            approvalType: result.type,
            decision,
            governanceTier: tier,
          },
        });

        // Run the allow-listed business transition. IDEA is also converted to
        // an execution project instead of only changing color in the inbox.
        if (result.type === "GENERAL" && result.metadata?.source === "governanceOS") {
          execution = await executeGovernedApprovalDecision(result.metadata || {}, decision, decidedBy);
        } else if (decision === "APPROVED") {
          if (result.type === "TRADE") execution = await executeApprovedTrade({ ...(result.metadata || {}), approvalId: result.id });
          else if (result.type === "INCOME") execution = await recognizeIncome(result.metadata || {});
          else if (result.type === "SALES_CHANGE") execution = await applySalesChange(result.metadata || {});
          else if (result.type === "IDEA") execution = await executeApprovedIdea(result.metadata || {}, decidedBy, auth.context.tenantId);
        }
        // Funding sign-offs on money-bearing plan steps react to BOTH
        // outcomes: WAITING_FUNDING → TODO on approval, ON_HOLD on rejection.
        if (result.type === "BUDGET" && execution === null) {
          execution = await applyTaskFundingDecision(result.metadata || {}, decision);
        }
      } catch (transitionError) {
        // Do not hide an approved-but-unexecuted item. Restore it to the queue;
        // every compatibility transition above is idempotent and safe to retry.
        if (result.type === "IDEA") {
          return NextResponse.json({ ok: true, item: result, execution: { ok: false, saved: false, status: "RETRY_REQUIRED", reason: "حُفظ قرار الفكرة. تعذر استكمال التحويل؛ أعد المحاولة من صفحة الأفكار دون تغيير الاعتماد." }, stats: approvalStats() });
        }
        await reopenApprovalCritical(result.id);
        throw transitionError;
      }
    }

    if (result && (decision === "APPROVED" || decision === "REJECTED")) {
      await settleChairmanCommandForSpend(result.id, decision);
      // Close the review chain on the record itself, with the option the Chairman chose.
      const chain = readSpendChain(result);
      if (chain && !chain.decision) {
        const decided: ApprovalItem = result;
        try {
          result = await writeApprovalCritical({ ...decided, metadata: { ...decided.metadata, spendChain: { ...chain, stage: "decided", decision, decidedAt: decided.decidedAt || new Date().toISOString(), note: note || chain.note }, ...(chosenOption ? { chosenOption, approvedAmountSAR: chosenOption.amountSAR } : {}) } });
        } catch {
          // The decision itself is committed; the chain record is informational.
          result = decided;
        }
      }
    }
    return NextResponse.json({ ok: true, item: result, execution, stats: approvalStats() });
  } catch (error) {
    const typed = error as Error & { code?: string; decision?: unknown };
    const refusal = ["OWNER_DECISION_REQUIRED", "OWNER_DECISION_NOT_VERIFIED"].find((code) => String(typed.message || "").includes(code));
    if (refusal) return NextResponse.json({ ok: false, code: refusal, error: "الاعتماد يحتاج قرار رئيس مجلس الإدارة المسجّل والمتحقق منه لهذا الطلب." }, { status: 409 });
    return NextResponse.json(
      { ok: false, code: typed.code, policy: typed.decision, error: typed.message || "Approval action failed" },
      { status: ["OWNER_ABSENCE_ESCALATION", "STUDY_REQUIRED", "REGULATORY_REVIEW_REQUIRED"].includes(typed.code || "") ? 409 : 500 }
    );
  }
}
