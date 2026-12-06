/**
 * Owner order 5/12/2026: «كل الافكار والمشاريع السابقه قم بالغائها حاليا
 * واعتمد تاريخ اليوم كبداية جديدة للشركة».
 *
 * Cancels projects #1..#7 (status CANCELLED, approved budget 0), every open
 * step of them, every pending idea and pending spend request, and records the
 * decision in the owner's name with the company start date. Nothing is
 * deleted: cancelled items stay as a read-only archive carrying the note
 * below. Cancelled steps and projects leave escalation, the sweep, the
 * nudges, the needs-action list and every KPI.
 *
 * The apply is idempotent and a dry run (apply: false) lists what it would do.
 */
import { getSupabaseAdmin } from "../supabase";
import { getTenantId } from "../tenant";
import { archiveApprovalCritical, hydrateApprovals, listApprovals, type ApprovalItem } from "../approvals";
import { isMonetarySpend } from "./spendChain";
import { CANCELLED_DECISION_ID, CANCELLED_PROJECT_NOTE } from "./projectSteps";
import { COMPANY_START_KEY, listOwnerDecisions, recordOwnerDecision, setSetting } from "./ownerDecisions";
import type { OwnerDecisionAuth } from "./ownerDecisionAuth";
import { appendWorkEvent } from "./workEvents";

export const CANCEL_NOTE = CANCELLED_PROJECT_NOTE;
export const OWNER_ORDER_TEXT = "كل الافكار والمشاريع السابقه قم بالغائها حاليا واعتمد تاريخ اليوم كبداية جديدة للشركة";
export const OWNER_ORDER_DATE = "2026-12-05";
export const OWNER_ORDER_ID = CANCELLED_DECISION_ID;
export const OWNER_ORDER_SOURCE = "أحمد (رئيس مجلس الإدارة) في محادثة سلطان، 5/12/2026 الساعة 2:47 ص بتوقيت الرياض";
export const CANCELLED_PROJECT_NUMBERS = [1, 2, 3, 4, 5, 6, 7];

/** Steps that are already finished or archived keep their state; everything else is cancelled. */
const TERMINAL_STEP = new Set(["DONE", "ARCHIVED", "CANCELLED", "COMPLETED", "CLOSED"]);
/** Queued agent work of a cancelled project must not start after the order. */
const OPEN_ACTION = new Set(["QUEUED", "WAITING_APPROVAL", "WAITING_INTEGRATION", "RUNNING", "FAILED"]);
const PENDING_IDEA = new Set(["UNDER_STUDY", "PENDING_APPROVAL"]);

export function isCancellableStep(task: { status?: unknown; metadata?: Record<string, unknown> | null }): boolean {
  return !TERMINAL_STEP.has(String(task.status || "").toUpperCase());
}

/** Pending approvals the order covers: ideas, budgets and any spend request; trades, income and the like are not touched. */
export function isCancellableApproval(item: Pick<ApprovalItem, "type" | "status" | "amount">): boolean {
  if (item.status !== "PENDING" && item.status !== "DEFERRED") return false;
  return item.type === "IDEA" || item.type === "BUDGET" || isMonetarySpend(item.amount);
}

type ProjectRow = { id: string; project_number: number | null; name: string | null; status: string | null; approved_budget: number | null; budget: number | null };
type TaskRow = { id: string; project_id: string | null; status: string; progress_percent: number | null; metadata: Record<string, unknown> | null };

const asMeta = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});

export async function ownerCancelAll(options: { apply?: boolean; relayedBy?: string; auth?: OwnerDecisionAuth } = {}, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const apply = options.apply === true;
  const now = new Date().toISOString();

  const { data: projectRows, error: projectError } = await client.from("projects")
    .select("id,project_number,name,status,approved_budget,budget").eq("tenant_id", tenantId).in("project_number", CANCELLED_PROJECT_NUMBERS).order("project_number");
  if (projectError) throw projectError;
  const projects = (projectRows || []) as ProjectRow[];
  const ids = projects.map((p) => p.id);
  const { data: taskRows, error: taskError } = ids.length
    ? await client.from("tasks").select("id,project_id,status,progress_percent,metadata").eq("tenant_id", tenantId).in("project_id", ids)
    : { data: [], error: null };
  if (taskError) throw taskError;
  const tasks = (taskRows || []) as TaskRow[];

  const { data: ideaRows, error: ideaError } = await client.from("company_ideas").select("id,title,status,approval_id,revision").eq("tenant_id", tenantId).in("status", [...PENDING_IDEA]);
  if (ideaError) throw ideaError;
  const ideas = (ideaRows || []) as Array<{ id: string; title: string; status: string; approval_id: string | null; revision: number | null }>;

  await hydrateApprovals(tenantId);
  const approvals = listApprovals().filter(isCancellableApproval);

  const { data: actionRows, error: actionError } = ids.length
    ? await client.from("business_actions").select("id,project_id,status").eq("tenant_id", tenantId).in("project_id", ids).in("status", [...OPEN_ACTION])
    : { data: [], error: null };
  if (actionError) throw actionError;
  const actions = (actionRows || []) as Array<{ id: string; project_id: string; status: string }>;

  const plan = {
    projects: projects.map((p) => {
      const mine = tasks.filter((t) => t.project_id === p.id);
      const toCancel = mine.filter(isCancellableStep);
      return { id: p.id, number: p.project_number, statusBefore: p.status, approvedBudgetBefore: Number(p.approved_budget || 0), stepsTotal: mine.length, stepsToCancel: toCancel.length, stepIds: toCancel.map((t) => t.id) };
    }),
    pendingActions: actions.length,
    ideas: ideas.map((i) => ({ id: i.id, title: i.title.slice(0, 120), status: i.status })),
    approvals: approvals.map((a) => ({ id: a.id, type: a.type, title: a.title.slice(0, 120), amountSAR: a.amount ?? null, status: a.status })),
  };
  if (!apply) return { applied: false, note: CANCEL_NOTE, plan };

  // 1. The decision first, in the owner's name, so every cancelled row can point at it.
  const existing = (await listOwnerDecisions(20, tenantId)).find((d) => d.id === OWNER_ORDER_ID);
  const decision = existing
    ? existing
    : (options.auth
      ? (await recordOwnerDecision({
          id: OWNER_ORDER_ID, text: OWNER_ORDER_TEXT, decidedOn: OWNER_ORDER_DATE, source: OWNER_ORDER_SOURCE, relayedBy: options.relayedBy || "sultan",
          effects: { cancelProjects: CANCELLED_PROJECT_NUMBERS, cancelPendingIdeas: true, cancelPendingSpendRequests: true, companyStartDate: OWNER_ORDER_DATE, archiveNote: CANCEL_NOTE, deletes: "nothing" },
          auth: options.auth,
        }, tenantId)).decision
      : (() => { throw new Error("يلزم إثبات جلسة رئيس مجلس الإدارة لتسجيل قرار الإلغاء، أو أن يكون القرار مسجّلًا مسبقًا."); })());
  const created = !existing;
  await setSetting(COMPANY_START_KEY, OWNER_ORDER_DATE, { setBy: "owner", note: `قرار ${OWNER_ORDER_ID}` }, tenantId);

  // 2. Steps, then projects (the database refuses a cancelled project that still holds a budget).
  const result = { actions: 0, projects: [] as Array<{ number: number | null; status: string; approvedBudgetSAR: number; stepsCancelled: number; stepsAlreadyClosed: number }>, ideas: 0, approvals: 0 };
  for (const p of projects) {
    const mine = tasks.filter((t) => t.project_id === p.id);
    let cancelled = 0;
    for (const task of mine.filter(isCancellableStep)) {
      const metadata = asMeta(task.metadata);
      const next = {
        ...metadata,
        awaitingChairman: false, awaitingApproval: false,
        cancelled: { by: "owner", decisionId: decision.id, at: now, note: CANCEL_NOTE, statusBefore: task.status, progressBefore: Number(task.progress_percent || 0), awaitingChairmanBefore: metadata.awaitingChairman ?? null },
      };
      const { error } = await client.from("tasks").update({ status: "CANCELLED", metadata: next, updated_at: now }).eq("id", task.id).eq("tenant_id", tenantId);
      if (error) throw error;
      cancelled += 1;
    }
    const { error } = await client.from("projects").update({
      status: "CANCELLED", approved_budget: 0, approval_status: "CANCELLED", cancelled_at: now, cancelled_by: "owner", cancel_note: CANCEL_NOTE, cancel_decision_id: decision.id, updated_at: now,
    }).eq("id", p.id).eq("tenant_id", tenantId);
    if (error) throw error;
    await appendWorkEvent({ entityType: "decision", entityId: decision.id, actor: "owner", action: "owner_cancel_project", fromState: p.status, toState: "CANCELLED", note: `مشروع #${p.project_number}: ${CANCEL_NOTE}. خطوات أُلغيت: ${cancelled}. الميزانية المعتمدة قبل: ${Number(p.approved_budget || 0)} ر.س، بعد: 0.`, evidence: OWNER_ORDER_TEXT }).catch(() => undefined);
    result.projects.push({ number: p.project_number, status: "CANCELLED", approvedBudgetSAR: 0, stepsCancelled: cancelled, stepsAlreadyClosed: mine.length - mine.filter(isCancellableStep).length });
  }

  for (const action of actions) {
    const { error } = await client.from("business_actions").update({ status: "CANCELLED", updated_at: now }).eq("id", action.id).eq("tenant_id", tenantId);
    if (error) throw error;
    result.actions += 1;
  }

  // 3. Pending ideas (a status, with their approval archived) and pending spend requests (archived, never deleted).
  for (const idea of ideas) {
    const { error } = await client.from("company_ideas").update({ status: "CANCELLED", revision: Number(idea.revision || 0) + 1 }).eq("id", idea.id).eq("tenant_id", tenantId);
    if (error) throw error;
    result.ideas += 1;
  }
  for (const item of approvals) {
    await archiveApprovalCritical(item.id, { reason: "owner_cancelled", by: "owner", note: CANCEL_NOTE });
    result.approvals += 1;
  }
  await appendWorkEvent({ entityType: "decision", entityId: decision.id, actor: "owner", action: "owner_cancel_all", fromState: null, toState: "CANCELLED", note: `${CANCEL_NOTE}. مشاريع: ${result.projects.length}، أفكار: ${result.ideas}، طلبات صرف: ${result.approvals}. بداية الشركة: ${OWNER_ORDER_DATE}.`, evidence: OWNER_ORDER_TEXT }).catch(() => undefined);

  return { applied: true, note: CANCEL_NOTE, decision: { ...decision, newlyRecorded: created }, companyStartDate: OWNER_ORDER_DATE, plan, result };
}
