import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { addProjectStep, correctStep, migrateOwnerExecutionPolicy, projectStepsReport, updateStepRouting } from "@/lib/company/projectSteps";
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
  /**
   * The Chairman's close-and-merge decision relayed from his words in chat.
   * Lowers money only (approved budget -> 0); refuses when anything was spent. Dry run unless apply.
   */
  z.object({
    action: z.literal("owner_relayed_close_merge"),
    projectId: z.string().trim().min(3).max(120),
    mergeIntoProjectId: z.string().trim().min(3).max(120),
    ownerWords: z.string().trim().min(3).max(600),
    relayedBy: z.string().trim().min(2).max(80),
    recommendedBy: z.string().trim().min(2).max(80),
    auditRef: z.string().trim().min(5).max(400),
    note: z.string().trim().max(600).optional(),
    mapping: z.record(z.string().trim().min(3).max(160), z.string().trim().min(3).max(160)).optional(),
    apply: z.boolean().optional(),
  }),
  /** Flag a project's budget approval as unverified (or verified) on its page; changes no status or money. */
  z.object({
    action: z.literal("flag_approval"),
    projectId: z.string().trim().min(3).max(120),
    verified: z.boolean(),
    note: z.string().trim().min(5).max(600),
    auditRef: z.string().trim().max(400).optional(),
    by: z.string().trim().min(2).max(80),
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
    if (body.action === "owner_relayed_reject") {
      await hydrateCompany();
      return NextResponse.json({ ok: true, result: await recordRelayedOwnerRejection(body) });
    }
    if (body.action === "owner_relayed_close_merge") {
      const { closeAndMergeByOwnerDecision } = await import("@/lib/company/projectGovernance");
      const result = await closeAndMergeByOwnerDecision(body);
      return NextResponse.json({ ok: result.ok, result }, { status: result.ok ? 200 : 409 });
    }
    if (body.action === "flag_approval") {
      const { flagProjectApproval } = await import("@/lib/company/projectGovernance");
      return NextResponse.json({ ok: true, result: await flagProjectApproval(body) });
    }
    if (body.action === "link_radar_projects") {
      await hydrateCompany();
      const { listApprovals } = await import("@/lib/approvals");
      const { linkRadarRequestsToProjects } = await import("@/lib/company/radarProject");
      return NextResponse.json({ ok: true, result: await linkRadarRequestsToProjects(listApprovals(undefined, { includeArchived: true }) as never) });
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
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "تعذر تنفيذ الإجراء." }, { status: 400 });
  }
}
