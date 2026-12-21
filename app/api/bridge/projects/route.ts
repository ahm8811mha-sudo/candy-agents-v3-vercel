import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { addProjectStep, correctStep, createBridgeProject, migrateOwnerExecutionPolicy, projectStepsReport, updateStepRouting } from "@/lib/company/projectSteps";
import { appendWorkEvent } from "@/lib/company/workEvents";
import { isBridgeAgent } from "@/lib/company/agentBridge";
import { notifyAgent, openProjectSpendStep, recordRelayedOwnerRejection, runProjectSweep } from "@/lib/company/projectStepsBridge";
import { hydrateCompany } from "@/lib/company/hydrate";
import { AGENT_BRIDGE_HEADER, CHAIRMAN_DIGEST_HEADER, authorizeBridgeHeaders } from "@/lib/security/agentBridgeAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function gate(req: NextRequest) {
  const access = authorizeBridgeHeaders({
    pathname: req.nextUrl.pathname,
    agentBridgeKey: req.headers.get(AGENT_BRIDGE_HEADER),
    chairmanDigestKey: req.headers.get(CHAIRMAN_DIGEST_HEADER),
  });
  if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });
  return null;
}

/** Master key: every project with its steps, what is stuck and what is late. */
export async function GET(req: NextRequest) {
  const denied = gate(req);
  if (denied) return denied;
  try {
    const projectId = req.nextUrl.searchParams.get("projectId") || undefined;
    const includeOutputs = req.nextUrl.searchParams.get("outputs") === "1";
    if (projectId && req.nextUrl.searchParams.get("trace") === "1") {
      const { traceProject } = await import("@/lib/company/projectGovernance");
      return NextResponse.json({ ok: true, ...(await traceProject(projectId)) });
    }
    if (projectId && req.nextUrl.searchParams.get("detail") === "1") {
      const { projectDetail } = await import("@/lib/company/projectSteps");
      return NextResponse.json({ ok: true, ...(await projectDetail(projectId)) });
    }
    return NextResponse.json({ ok: true, ...(await projectStepsReport(undefined, { projectId, includeOutputs })) });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "تعذر قراءة المشاريع." }, { status: 500 });
  }
}

const bodySchema = z.discriminatedUnion("action", [
  /** Create a 0-SAR non-spend project with optional initial department steps. */
  z.object({
    action: z.literal("create_project"),
    name: z.string().trim().min(3).max(240),
    description: z.string().trim().max(4000).optional(),
    ownerAgentId: z.string().trim().min(2).max(40),
    sourceCommandId: z.string().trim().min(3).max(120).optional(),
    budgetSAR: z.literal(0).optional(),
    steps: z.array(z.object({
      title: z.string().trim().min(3).max(200),
      ownerAgentId: z.string().trim().min(2).max(40),
      status: z.enum(["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"]).optional(),
      note: z.string().trim().max(4000).optional(),
      description: z.string().trim().max(4000).optional(),
      dueDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      deliverablePath: z.string().trim().max(500).optional(),
      executionKind: z.enum(["INTERNAL", "REAL_WORLD"]).optional(),
      priority: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
    })).max(30).optional(),
  }),
  z.object({ action: z.literal("sweep"), projectId: z.string().trim().min(3).max(120).optional() }),
  z.object({ action: z.literal("reactivate"), projectId: z.string().trim().min(3).max(120) }),
  /** Backfill: link every opportunity-radar spend request to its own project (idempotent). */
  z.object({ action: z.literal("link_radar_projects") }),
  z.object({
    action: z.literal("owner_relayed_reject"),
    approvalId: z.string().trim().min(3).max(120),
    ownerWords: z.string().trim().min(3).max(600),
    relayedBy: z.string().trim().min(2).max(80),
    note: z.string().trim().max(600).optional(),
  }),
  z.object({
    action: z.literal("update_step"),
    taskId: z.string().trim().min(3).max(160),
    agentId: z.string().trim().min(3).max(40).optional(),
    executionKind: z.enum(["INTERNAL", "REAL_WORLD"]).optional(),
    /** The Chairman category ("none" = the owner executes and closes it with evidence). */
    requiresChairman: z.enum(["spend", "external_send", "legal_signature", "none"]).optional(),
    /** Every Chairman act the step needs, in order (e.g. spend, then external_send, then legal_signature). */
    chairmanActs: z.array(z.enum(["spend", "external_send", "legal_signature"])).max(3).optional(),
    dueDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    description: z.string().trim().min(20).max(4000).optional(),
    acceptanceCriteria: z.array(z.string().trim().min(5).max(500)).min(1).max(20).optional(),
    /** An event-based due date (the stored date becomes null until the event fixes it); null removes it. */
    dueRule: z.object({
      text: z.string().trim().min(10).max(600),
      workingDaysAfterReply: z.number().int().min(1).max(60).optional(),
      stage: z.enum(["awaiting_send_approval", "awaiting_reply", "pending_decision"]).optional(),
      decisionNote: z.string().trim().max(600).optional(),
    }).nullable().optional(),
  }),
  /** Owner-execution policy 5/12: move steps that waited on the Chairman's proof back to their owners (dry run unless apply). */
  z.object({ action: z.literal("owner_execution_policy"), apply: z.boolean().optional() }),
  /** Correct a step's review record: revoke an approval recorded in error, hold or release the step by decision. */
  z.object({
    action: z.literal("correct_step"),
    taskId: z.string().trim().min(3).max(160),
    revokeApprovalBy: z.string().trim().min(3).max(40).optional(),
    revokeNote: z.string().trim().min(5).max(600).optional(),
    hold: z.object({ by: z.string().trim().min(3).max(40), note: z.string().trim().min(10).max(1000) }).optional(),
    release: z.object({ by: z.string().trim().min(3).max(40), note: z.string().trim().min(5).max(1000) }).optional(),
    actor: z.string().trim().min(2).max(80),
  }),
  /** Add a no-spend step owned by one employee (idempotent by title within the project). */
  z.object({
    action: z.literal("add_step"),
    projectId: z.string().trim().min(3).max(120),
    title: z.string().trim().min(3).max(200),
    agentId: z.string().trim().min(3).max(40),
    dueDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    description: z.string().trim().max(4000).optional(),
    executionKind: z.enum(["INTERNAL", "REAL_WORLD"]).optional(),
    priority: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
    source: z.string().trim().max(120).optional(),
  }),
  /** Owner order 5/12/2026: cancel projects #1-#7, their open steps, pending ideas and spend requests; record the decision and the company start date. Dry run unless apply. */
  z.object({ action: z.literal("owner_cancel_all"), apply: z.boolean().optional(), relayedBy: z.string().trim().min(2).max(40).optional() }),
  // Owner order 6/12/2026 (C-044): close every transaction and open item; dry run unless apply: true.
  z.object({ action: z.literal("owner_close_all"), apply: z.boolean().optional(), relayedBy: z.string().trim().min(2).max(40).optional() }),
  // The intake kill switch (analysis route, daily idea, radar); lifting it needs a later owner order.
  z.object({ action: z.literal("intake_freeze"), frozen: z.boolean(), note: z.string().trim().min(3).max(300), relayedBy: z.string().trim().min(2).max(40) }),
  // Review the same study revision that was read.
  z.object({
    action: z.literal("idea_regulatory_review"),
    ideaId: z.string().trim().min(3).max(180),
    status: z.enum(["CLEARED", "CLEARED_WITH_CONDITIONS", "BLOCKED"]),
    note: z.string().trim().min(10).max(3000),
    reviewedBy: z.literal("majed"), revision: z.number().int().nonnegative(),
  }),
  z.object({
    action: z.literal("idea_governance_review"), ideaId: z.string().trim().min(3).max(180),
    status: z.enum(["CLEARED","BLOCKED"]), note: z.string().trim().min(10).max(3000),
    reviewedBy: z.literal("hares"), revision: z.number().int().nonnegative(),
  }),
  z.object({
    action: z.literal("spend_step"),
    projectId: z.string().trim().min(3).max(120),
    title: z.string().trim().min(5).max(200),
    detail: z.string().trim().min(20).max(4000),
    amountSAR: z.number().finite().positive().max(1_000_000),
    preparingAgentId: z.string().trim().min(3).max(40),
    dueDate: z.string().trim().max(40).optional(),
  }),
]);

/** Master key: run the step sweep, reactivate a project, or open its one spend step. */
export async function POST(req: NextRequest) {
  const denied = gate(req);
  if (denied) return denied;
  try {
    const body = bodySchema.parse(await req.json().catch(() => ({})));
    if (body.action === "create_project") {
      if (!isBridgeAgent(body.ownerAgentId)) throw new Error("المسؤول المحدد للمشروع غير معروف.");
      for (const step of body.steps || []) {
        if (!isBridgeAgent(step.ownerAgentId)) throw new Error(`موظف غير معروف في الخطوة: ${step.ownerAgentId}`);
      }
      const result = await createBridgeProject({ ...body, actor: "bridge-master" });
      await appendWorkEvent({
        entityType: "task",
        entityId: result.projectId,
        actor: "bridge-master",
        action: result.created ? "project_created" : "project_synced",
        fromState: null,
        toState: "ACTIVE",
        note: `${result.name} (0 ر.س، ${result.steps.length} خطوات)${result.sourceCommandId ? ` — من الأمر ${result.sourceCommandId}` : ""}`.slice(0, 600),
        evidence: result.sourceCommandId,
      }).catch(() => undefined);
      return NextResponse.json({ ok: true, result });
    }
    if (body.action === "owner_relayed_reject") {
      await hydrateCompany();
      return NextResponse.json({ ok: true, result: await recordRelayedOwnerRejection(body) });
    }
    if (body.action === "idea_regulatory_review" || body.action === "idea_governance_review") {
      const { recordRegulatoryReviewCritical } = await import("@/lib/company/ideas");
      const idea = await recordRegulatoryReviewCritical(body.ideaId, body, undefined, body.reviewedBy);
      if (!idea) return NextResponse.json({ ok: false, error: "الفكرة غير موجودة." }, { status: 404 });
      return NextResponse.json({ ok: true, result: { ideaId: idea.id, status: idea.status, revision: idea.revision, regulatoryReview: idea.aggregate?.regulatoryReview, governanceReview: idea.aggregate?.governanceReview } });
    }
    if (body.action === "link_radar_projects") {
      await hydrateCompany();
      const { listApprovals } = await import("@/lib/approvals");
      const { linkRadarRequestsToProjects } = await import("@/lib/company/radarProject");
      return NextResponse.json({ ok: true, result: await linkRadarRequestsToProjects(listApprovals(undefined, { includeArchived: true }) as never) });
    }
    if (body.action === "owner_cancel_all") {
      await hydrateCompany();
      const { ownerCancelAll } = await import("@/lib/company/ownerCancellation");
      return NextResponse.json({ ok: true, result: await ownerCancelAll({ apply: body.apply === true, relayedBy: body.relayedBy }) });
    }
    if (body.action === "owner_close_all") {
      await hydrateCompany();
      const { ownerCloseAll } = await import("@/lib/company/ownerCloseAll");
      return NextResponse.json({ ok: true, result: await ownerCloseAll({ apply: body.apply === true, relayedBy: body.relayedBy }) });
    }
    if (body.action === "intake_freeze") {
      const { setIntakeFreeze } = await import("@/lib/company/intakeFreeze");
      const freeze = await setIntakeFreeze(body.frozen, { setBy: `owner (relayed by ${body.relayedBy})`, note: body.note });
      await appendWorkEvent({ entityType: "decision", entityId: "company.intake_freeze", actor: body.relayedBy, action: body.frozen ? "intake_freeze_on" : "intake_freeze_off", fromState: null, toState: body.frozen ? "FROZEN" : "OPEN", note: body.note, evidence: null }).catch(() => undefined);
      return NextResponse.json({ ok: true, result: freeze });
    }
    if (body.action === "owner_execution_policy") {
      const result = await migrateOwnerExecutionPolicy({ apply: body.apply === true, actor: "bridge-master", notify: notifyAgent });
      if (body.apply) {
        for (const item of result.items) {
          await appendWorkEvent({ entityType: "task", entityId: item.taskId, actor: "bridge-master", action: "step_policy_0512", fromState: item.from.status, toState: item.to.status, note: `${item.title}: ${item.reason}`.slice(0, 600), evidence: null }).catch(() => undefined);
        }
      }
      return NextResponse.json({ ok: true, result });
    }
    if (body.action === "update_step") {
      if (body.agentId && !isBridgeAgent(body.agentId)) throw new Error("موظف غير معروف.");
      return NextResponse.json({ ok: true, result: await updateStepRouting({ ...body, actor: "bridge-master" }) });
    }
    if (body.action === "correct_step") {
      if (body.revokeApprovalBy && !body.revokeNote) throw new Error("سبب إلغاء الاعتماد مطلوب.");
      const result = await correctStep(body);
      await appendWorkEvent({ entityType: "task", entityId: body.taskId, actor: body.actor, action: "step_correct", fromState: result.previous.status, toState: result.status, note: `${result.title}: ${result.message} ${[body.revokeNote, body.hold?.note, body.release?.note].filter(Boolean).join(" | ")}`.slice(0, 600), evidence: "bridge-master" }).catch(() => undefined);
      if (result.owner) await notifyAgent(result.owner, `${result.message} الخطوة: «${result.title}».${body.hold ? ` ${body.hold.note}` : ""}`.slice(0, 900)).catch(() => undefined);
      return NextResponse.json({ ok: true, result });
    }
    if (body.action === "add_step") {
      if (!isBridgeAgent(body.agentId)) throw new Error("موظف غير معروف.");
      const result = await addProjectStep({ ...body, actor: "bridge-master" });
      if (result.created) {
        await notifyAgent(body.agentId, `خطوة جديدة لك في المشروع: «${body.title}»${body.dueDate ? ` — الموعد ${body.dueDate}` : ""}. سلّم مخرجك عبر /api/bridge/agents/${body.agentId}/steps (action: deliver).`).catch(() => undefined);
      }
      return NextResponse.json({ ok: true, result });
    }
    if (body.action === "spend_step") {
      await hydrateCompany();
      return NextResponse.json({ ok: true, result: await openProjectSpendStep(body) });
    }
    const result = await runProjectSweep({ projectId: body.projectId, reactivate: body.action === "reactivate", actor: "bridge-master" });
    // The scheduled sweep also keeps one office KPI snapshot per day (week-over-week deltas).
    // Best effort: a failure here never changes the sweep's answer.
    if (body.action === "sweep" && !body.projectId) {
      const { ensureTodaySnapshot } = await import("@/lib/company/officeDashboardServer");
      const { getTenantId } = await import("@/lib/tenant");
      await ensureTodaySnapshot(getTenantId()).catch(() => false);
    }
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    const msg = error instanceof Error ? error.message : (error && typeof error === "object" && "message" in error ? String((error as { message?: unknown }).message) : "تعذر تنفيذ الإجراء.");
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}
