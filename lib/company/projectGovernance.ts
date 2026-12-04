/**
 * Project governance: the full record trail of a project (read-only), the
 * budget-approval check, and the Chairman's close-and-merge decision.
 *
 * The close-and-merge path is relayed from the Chairman's own words in chat
 * (like owner_relayed_reject). It can only LOWER money: it cancels an
 * approved budget to 0 and closes the project. It can never approve spend.
 */
import { getSupabaseAdmin } from "../supabase";
import { getTenantId } from "../tenant";
import { summarizeExecutionHonesty } from "./executionHonesty";
import { isDuplicateStep, stepEvidence, type StepRow } from "./projectSteps";

/** Tables that can carry a project's creation, approval, spend and step history. */
export const TRACE_TABLES = [
  "workflow_instances", "workflow_steps", "company_approvals", "approvals", "decision_approvals", "decision_packets", "decisions",
  "financial_decisions", "policy_decisions", "decision_commitments", "decision_recommendations", "company_ideas", "chairman_commands",
  "business_actions", "orvanta_work_events", "activity_logs", "audit_log", "company_events", "event_outbox", "company_continuity_events",
  "agent_runs", "model_execution_log", "ceo_office_items", "agent_bridge_messages", "notifications",
  "budget_commitments", "ledger_entries", "financial_transactions", "purchase_orders", "employee_purchase_orders", "employee_payables",
  "accounting_journal_entries", "external_work_queue", "execution_proofs",
] as const;

/** Tables where a matched row would mean money moved or was committed. */
export const SPEND_TABLES = new Set(["budget_commitments", "ledger_entries", "financial_transactions", "purchase_orders", "employee_purchase_orders", "employee_payables", "accounting_journal_entries"]);

function clip(value: unknown, max = 1500): unknown {
  if (value == null) return value;
  if (typeof value === "string") return value.length > max ? `${value.slice(0, max)}…` : value;
  if (typeof value === "object") {
    const text = JSON.stringify(value);
    return text.length > max ? `${text.slice(0, max)}…` : value;
  }
  return value;
}

/** Pure: does this row mention any needle anywhere in its fields? */
export function rowMentions(row: Record<string, unknown>, needles: string[]): boolean {
  const text = JSON.stringify(row);
  return needles.some((needle) => needle && text.includes(needle));
}

type TraceTable = { table: string; scanned: number; matched: Array<Record<string, unknown>>; error?: string };

async function scanTable(table: string, needles: string[], tenantId: string): Promise<TraceTable> {
  const client = getSupabaseAdmin();
  if (!client) return { table, scanned: 0, matched: [], error: "no database" };
  const attempts: Array<() => PromiseLike<{ data: unknown; error: { message: string } | null }>> = [
    () => client.from(table).select("*").eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(4000),
    () => client.from(table).select("*").eq("tenant_id", tenantId).limit(4000),
    () => client.from(table).select("*").order("created_at", { ascending: false }).limit(4000),
    () => client.from(table).select("*").limit(4000),
  ];
  let lastError = "";
  for (const attempt of attempts) {
    const { data, error } = await attempt();
    if (error) { lastError = error.message; continue; }
    const rows = (data || []) as Array<Record<string, unknown>>;
    const matched = rows.filter((row) => rowMentions(row, needles))
      .map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, clip(value)])));
    return { table, scanned: rows.length, matched };
  }
  return { table, scanned: 0, matched: [], error: lastError || "unreadable" };
}

/** Read-only: every record that mentions the project (or its workflow instance) across the trail tables. */
export async function traceProject(projectId: string, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const { data: project, error } = await client.from("projects").select("*").eq("id", projectId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  if (!project) throw new Error("المشروع غير موجود.");
  const needles = [projectId, String(project.workflow_instance_id || "")].filter(Boolean);
  const tables: TraceTable[] = [];
  for (const table of TRACE_TABLES) tables.push(await scanTable(table, needles, tenantId));
  const { data: tasks } = await client.from("tasks").select("id,title,status,owner_role,created_at,updated_at,progress_percent,metadata").eq("project_id", projectId).eq("tenant_id", tenantId);
  return {
    project: Object.fromEntries(Object.entries(project as Record<string, unknown>).map(([key, value]) => [key, key === "financial_snapshot" ? clip(value, 6000) : value])),
    needles,
    tables: tables.filter((t) => t.matched.length || t.error),
    emptyTables: tables.filter((t) => !t.matched.length && !t.error).map((t) => `${t.table} (${t.scanned})`),
    tasks: ((tasks || []) as Array<Record<string, unknown>>).map((t) => ({ ...t, metadata: clip(t.metadata, 2500) })),
  };
}

/** Pure: amounts on rows that look like money moved or committed (0 when none). */
export function spendFromRows(rows: Array<Record<string, unknown>>): number {
  let total = 0;
  for (const row of rows) {
    for (const key of ["amount", "amount_sar", "total", "total_sar", "debit", "credit", "committed_amount", "value"]) {
      const value = Number(row[key]);
      if (Number.isFinite(value) && value > 0) { total += value; break; }
    }
  }
  return total;
}

function normTitle(title: string): string {
  return title.replace(/^C-\d+\s*·\s*/, "").replace(/[\s\u200f\u200e]+/g, " ").trim();
}

export type MergedRef = {
  fromProjectId: string; fromProjectNumber: number | null; fromTaskId: string; fromTitle: string;
  output: string | null; evidence: { summary: string; links: string[]; files: string[] } | null; sources: string[];
  decisionId: string; mergedAt: string;
};

/** Pure: plan which source step lands on which target step (explicit mapping first, then same title). */
export function planMerge(
  source: Array<Pick<StepRow, "id" | "title" | "status" | "metadata">>,
  target: Array<Pick<StepRow, "id" | "title" | "status" | "metadata">>,
  mapping: Record<string, string> = {},
): Array<{ fromTaskId: string; fromTitle: string; toTaskId: string | null; toTitle: string | null }> {
  const liveTarget = target.filter((t) => !isDuplicateStep(t) && String(t.status).toUpperCase() !== "ARCHIVED");
  return source
    .filter((s) => !isDuplicateStep(s) && String(s.status).toUpperCase() === "DONE")
    .map((s) => {
      const mapped = mapping[s.id] ? liveTarget.find((t) => t.id === mapping[s.id]) : undefined;
      const same = mapped || liveTarget.find((t) => normTitle(String(t.title)) === normTitle(String(s.title)));
      return { fromTaskId: s.id, fromTitle: String(s.title), toTaskId: same?.id || null, toTitle: same ? String(same.title) : null };
    });
}

export type CloseMergeInput = {
  projectId: string;
  mergeIntoProjectId: string;
  ownerWords: string;
  relayedBy: string;
  recommendedBy: string;
  auditRef: string;
  note?: string;
  mapping?: Record<string, string>;
  apply?: boolean;
};

/**
 * The Chairman's decision, relayed from chat: cancel the project's budget
 * approval (approved 0), close it as merged, and attach its finished steps'
 * outputs to the surviving project. Refuses when any money moved. Never
 * changes the surviving project's statuses, holds or progress.
 */
export async function closeAndMergeByOwnerDecision(input: CloseMergeInput, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  if (input.projectId === input.mergeIntoProjectId) throw new Error("لا يُدمج المشروع في نفسه.");
  const { hydrateApprovals, listApprovals, writeApprovalCritical } = await import("../approvals");
  const { linkedProjectId } = await import("./spendChain");
  const { appendWorkEvent } = await import("./workEvents");
  const load = async (id: string) => {
    const { data, error } = await client.from("projects").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error(`المشروع غير موجود: ${id}`);
    const { data: tasks, error: taskError } = await client.from("tasks").select("id,project_id,title,status,owner_role,progress_percent,due_date,metadata").eq("project_id", id).eq("tenant_id", tenantId);
    if (taskError) throw taskError;
    return { project: data as Record<string, unknown>, tasks: (tasks || []) as StepRow[] };
  };
  const from = await load(input.projectId);
  const into = await load(input.mergeIntoProjectId);
  const fromNo = (from.project.project_number as number | null) ?? null;
  const intoNo = (into.project.project_number as number | null) ?? null;
  const decisionId = `apr-decision-close-${input.projectId}`;
  const now = new Date().toISOString();

  // 1. Nothing was spent: no approved money request, no ledger/commitment row.
  await hydrateApprovals();
  const linked = listApprovals().filter((a) => linkedProjectId(a) === input.projectId || a.id === `apr-execution-${input.projectId}`);
  const approvedMoney = linked.filter((a) => a.status === "APPROVED" && Number(a.amount || 0) > 0 && a.metadata?.kind === "TASK_FUNDING");
  const spendRows: Array<{ table: string; rows: number; amountSAR: number }> = [];
  for (const table of SPEND_TABLES) {
    const scan = await scanTable(table, [input.projectId], tenantId);
    if (scan.matched.length) spendRows.push({ table, rows: scan.matched.length, amountSAR: spendFromRows(scan.matched) });
  }
  const spentSAR = spendRows.reduce((sum, r) => sum + r.amountSAR, 0);
  const spendCheck = { approvedFundingRequests: approvedMoney.map((a) => ({ id: a.id, amountSAR: a.amount })), ledgerRows: spendRows, spentSAR, checkedAt: now };
  if (approvedMoney.length || spentSAR > 0) {
    return { ok: false as const, error: "يوجد صرف أو طلب تمويل معتمد على المشروع؛ لا يُلغى الاعتماد تلقائياً. يُعرض على رئيس مجلس الإدارة.", spendCheck };
  }

  // 2. The merge plan.
  const plan = planMerge(from.tasks, into.tasks, input.mapping || {});
  const intoProgressBefore = summarizeExecutionHonesty(into.tasks.filter((t) => !isDuplicateStep(t))).honestProgress;
  const budgetApprovals = linked.filter((a) => a.status === "APPROVED" && Number(a.amount || 0) > 0);
  const preview = {
    decisionId, from: { id: input.projectId, number: fromNo, status: from.project.status, approvalStatus: from.project.approval_status, approvedBudget: from.project.approved_budget },
    into: { id: input.mergeIntoProjectId, number: intoNo, status: into.project.status, progress: intoProgressBefore },
    budgetApprovalsToCancel: budgetApprovals.map((a) => ({ id: a.id, amountSAR: a.amount, decidedBy: a.decidedBy || null, decidedAt: a.decidedAt || null })),
    plan, spendCheck,
  };
  if (!input.apply) return { ok: true as const, dryRun: true, ...preview };

  const words = input.ownerWords.slice(0, 600);
  const decisionNote = `قرار رئيس مجلس الإدارة (أحمد) بتوصية ${input.recommendedBy}: إغلاق المشروع #${fromNo ?? "؟"} وإلغاء اعتماد ميزانيته (${Number(from.project.approved_budget || 0).toLocaleString("en-US")} ر.س → 0) ودمج مخرجاته في #${intoNo ?? "؟"}. نصّه: «${words}» (نقله ${input.relayedBy} من محادثة الرئيس). سجل التدقيق: ${input.auditRef}${input.note ? ` — ${input.note.slice(0, 600)}` : ""}`;

  // 3. The decision record, in the decisions file, linked to both projects.
  const decision = await writeApprovalCritical({
    id: decisionId, type: "DECISION", title: `قرار رئيس المجلس: إغلاق #${fromNo ?? "؟"} وإلغاء الـ${Number(from.project.approved_budget || from.project.budget || 0).toLocaleString("en-US")} ر.س ودمجه في #${intoNo ?? "؟"}`,
    detail: decisionNote, amount: 0, requestedRole: "OWNER", status: "APPROVED", createdAt: now, decidedAt: now, decidedBy: "رئيس مجلس الإدارة", note: decisionNote,
    metadata: {
      kind: "CHAIRMAN_DECISION", decision: "CLOSE_CANCEL_MERGE", projectId: input.projectId, relatedProjectIds: [input.projectId, input.mergeIntoProjectId],
      mergeIntoProjectId: input.mergeIntoProjectId, cancelledBudgetSAR: Number(from.project.approved_budget || 0), recommendedBy: input.recommendedBy, auditRef: input.auditRef,
      ownerDecision: { decision: "CLOSE_CANCEL_MERGE", words, relayedBy: input.relayedBy, at: now, channel: "chat-relay", decider: "رئيس مجلس الإدارة (أحمد)" },
      spendCheck, noMoney: true,
    },
  });

  // 4. Cancel the earlier budget approval(s) of the closed project.
  const cancelledApprovals: Array<{ id: string; ok: boolean; error?: string }> = [];
  for (const approval of budgetApprovals) {
    try {
      await writeApprovalCritical({ ...approval, status: "REJECTED", note: `أُلغي الاعتماد: ${decisionNote}`.slice(0, 2000), metadata: { ...(approval.metadata || {}), cancellation: { by: "رئيس مجلس الإدارة", decisionId, at: now, previousStatus: "APPROVED", previousDecidedBy: approval.decidedBy || null } } });
      cancelledApprovals.push({ id: approval.id, ok: true });
    } catch (error) {
      cancelledApprovals.push({ id: approval.id, ok: false, error: error instanceof Error ? error.message : "write failed" });
    }
  }

  // 5. Close the project: approved budget 0, approval cancelled, status closed.
  const snapshot = (from.project.financial_snapshot && typeof from.project.financial_snapshot === "object" ? from.project.financial_snapshot : {}) as Record<string, unknown>;
  const closure = { reason: `دُمج في المشروع #${intoNo ?? "؟"} بقرار رئيس مجلس الإدارة (توصية ${input.recommendedBy})`, mergedIntoProjectId: input.mergeIntoProjectId, mergedIntoProjectNumber: intoNo, decisionId, decidedBy: "رئيس مجلس الإدارة", at: now, previous: { status: from.project.status, approvalStatus: from.project.approval_status, approvedBudget: from.project.approved_budget }, auditRef: input.auditRef };
  let closedAs: { status: string; approvalStatus: string } | null = null;
  const closeErrors: string[] = [];
  for (const [status, approvalStatus] of [["CLOSED", "CANCELLED"], ["CLOSED", "REJECTED"], ["ARCHIVED", "REJECTED"], ["CANCELLED", "REJECTED"]] as const) {
    const { error } = await client.from("projects").update({
      status, approval_status: approvalStatus, approved_budget: 0, updated_at: now,
      financial_snapshot: { ...snapshot, closure, approvalAudit: { verified: false, note: "لا سجل اعتماد من رئيس مجلس الإدارة للـ5,000؛ أُلغي بقراره", at: now, auditRef: input.auditRef } },
    }).eq("id", input.projectId).eq("tenant_id", tenantId);
    if (!error) { closedAs = { status, approvalStatus }; break; }
    closeErrors.push(`${status}/${approvalStatus}: ${error.message}`);
  }
  if (!closedAs) return { ok: false as const, error: "تعذر إغلاق المشروع.", closeErrors, decision: decision.id, cancelledApprovals };

  // 6. Attach the finished outputs to the surviving project (metadata only).
  const intoSnapshotRow = await client.from("projects").select("financial_snapshot").eq("id", input.mergeIntoProjectId).eq("tenant_id", tenantId).maybeSingle();
  const intoSnapshot = ((intoSnapshotRow.data?.financial_snapshot as Record<string, unknown> | null) || {}) as Record<string, unknown>;
  const projectLevel: MergedRef[] = Array.isArray(intoSnapshot.mergedFrom) ? [...(intoSnapshot.mergedFrom as MergedRef[])] : [];
  const merged: Array<{ fromTaskId: string; toTaskId: string | null; where: "step" | "project" ; error?: string }> = [];
  for (const item of plan) {
    const task = from.tasks.find((t) => t.id === item.fromTaskId)!;
    const m = (task.metadata || {}) as Record<string, unknown>;
    const evidence = stepEvidence(task);
    const ref: MergedRef = {
      fromProjectId: input.projectId, fromProjectNumber: fromNo, fromTaskId: task.id, fromTitle: String(task.title),
      output: typeof m.output === "string" ? m.output.slice(0, 4000) : null,
      evidence: evidence ? { summary: evidence.summary, links: evidence.links, files: evidence.files } : null,
      sources: Array.isArray(m.outputSources) ? (m.outputSources as unknown[]).map(String).slice(0, 20) : [],
      decisionId, mergedAt: now,
    };
    let placed = false;
    if (item.toTaskId) {
      const target = into.tasks.find((t) => t.id === item.toTaskId)!;
      const tm = (target.metadata || {}) as Record<string, unknown>;
      const list = (Array.isArray(tm.mergedFrom) ? tm.mergedFrom as MergedRef[] : []).filter((r) => r.fromTaskId !== task.id);
      const { error } = await client.from("tasks").update({ metadata: { ...tm, mergedFrom: [...list, ref] } }).eq("id", target.id).eq("tenant_id", tenantId);
      if (!error) { placed = true; merged.push({ fromTaskId: task.id, toTaskId: target.id, where: "step" }); }
      else merged.push({ fromTaskId: task.id, toTaskId: target.id, where: "project", error: error.message });
    }
    if (!placed) {
      const idx = projectLevel.findIndex((r) => r.fromTaskId === task.id);
      if (idx >= 0) projectLevel[idx] = ref; else projectLevel.push(ref);
      if (!merged.some((x) => x.fromTaskId === task.id)) merged.push({ fromTaskId: task.id, toTaskId: null, where: "project" });
    }
  }
  if (projectLevel.length) {
    const { error } = await client.from("projects").update({ financial_snapshot: { ...intoSnapshot, mergedFrom: projectLevel } }).eq("id", input.mergeIntoProjectId).eq("tenant_id", tenantId);
    if (error) throw error;
  }
  const after = await load(input.mergeIntoProjectId);
  const intoProgressAfter = summarizeExecutionHonesty(after.tasks.filter((t) => !isDuplicateStep(t))).honestProgress;
  const statusChanged = after.tasks.filter((t) => into.tasks.find((b) => b.id === t.id)?.status !== t.status).map((t) => t.id);

  await appendWorkEvent({ entityType: "decision", entityId: input.projectId, actor: "owner", action: "owner_decision", fromState: String(from.project.status), toState: closedAs.status, note: decisionNote, evidence: JSON.stringify({ decisionId, cancelledApprovals, spendCheck }) }).catch(() => undefined);
  await appendWorkEvent({ entityType: "decision", entityId: input.mergeIntoProjectId, actor: "owner", action: "merged_from", fromState: null, toState: null, note: `دُمجت مخرجات #${fromNo ?? "؟"} (${merged.length} خطوة منجزة) بقرار رئيس مجلس الإدارة ${decisionId}`, evidence: JSON.stringify(merged) }).catch(() => undefined);

  return {
    ok: true as const, dryRun: false, decisionId: decision.id, closedAs, cancelledApprovals, spendCheck, merged,
    into: { id: input.mergeIntoProjectId, progressBefore: intoProgressBefore, progressAfter: intoProgressAfter, status: after.project.status, statusChangedSteps: statusChanged },
  };
}

/** Marks a project's approval as unverified (or verified) on its page; never changes status or money. */
export async function flagProjectApproval(input: { projectId: string; verified: boolean; note: string; auditRef?: string; by: string }, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const { data, error } = await client.from("projects").select("id,financial_snapshot").eq("id", input.projectId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("المشروع غير موجود.");
  const snapshot = ((data.financial_snapshot as Record<string, unknown> | null) || {}) as Record<string, unknown>;
  const approvalAudit = { verified: input.verified, note: input.note.slice(0, 600), auditRef: input.auditRef || null, by: input.by, at: new Date().toISOString() };
  const { error: updateError } = await client.from("projects").update({ financial_snapshot: { ...snapshot, approvalAudit } }).eq("id", input.projectId).eq("tenant_id", tenantId);
  if (updateError) throw updateError;
  return { projectId: input.projectId, approvalAudit };
}
