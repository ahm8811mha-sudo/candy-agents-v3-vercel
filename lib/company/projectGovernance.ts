/**
 * Project governance (C-038): a project holds an approved budget above zero
 * only against a recorded owner decision (company_owner_decisions, written by
 * ownerDecisions.ts, the record #104 introduced), the read-only trail of
 * everything that mentions a project, and the project-level duplicate check.
 *
 * Nothing here approves, closes or merges a project. The database enforces the
 * same rule (20261206000300_owner_decision_budget_gate.sql); this file reads
 * it, records the owner's decision when he decides on the site, and explains.
 */
import { getSupabaseAdmin } from "../supabase";
import { getTenantId } from "../tenant";
import { listOwnerDecisions, recordOwnerDecision, type OwnerDecision } from "./ownerDecisions";
import { isVerifiedOwnerDecision, type OwnerDecisionAuth } from "./ownerDecisionAuth";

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

/**
 * A financial_transactions row counts as approved money only with status APPROVED, an approver, an owner
 * decision, and no duplicate marker. Anything else (PENDING, ANALYSIS_ONLY, or an old row with no approver) never counts.
 */
export function isApprovedFinancialRow(row: Record<string, unknown>): boolean {
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  return text(row.status).toUpperCase() === "APPROVED"
    && text(row.approved_by) !== ""
    && text(row.owner_decision_id) !== ""
    && !text(row.duplicate_of);
}

/** The shape of a financial_transactions row (it alone carries these columns). */
function isFinancialTransactionRow(row: Record<string, unknown>): boolean {
  return "opportunity_id" in row && "type" in row && "status" in row;
}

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
      .map((row) => ({
        ...Object.fromEntries(Object.entries(row).map(([key, value]) => [key, clip(value)])),
        // The trail shows every row, but only an approved, approver-backed one is money.
        ...(table === "financial_transactions" ? { countsAsSpend: isApprovedFinancialRow(row) } : {}),
      }));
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
    if (isFinancialTransactionRow(row) && !isApprovedFinancialRow(row)) continue;
    for (const key of ["amount", "amount_sar", "total", "total_sar", "debit", "credit", "committed_amount", "value"]) {
      const value = Number(row[key]);
      if (Number.isFinite(value) && value > 0) { total += value; break; }
    }
  }
  return total;
}

/** Decision kinds that can back an approved budget (the same list the database function reads). */
export const BUDGET_DECISION_KINDS = ["PROJECT_BUDGET_APPROVAL", "IDEA_BUDGET_APPROVAL"] as const;

export type ProjectDecisionProof = {
  id: string;
  decidedBy: string;
  decidedAt: string | null;
  amountSAR: number;
  chairman: true;
  source: string;
};

type ProjectLike = { id?: unknown; approved_budget?: unknown; financial_snapshot?: unknown };

/**
 * Pure mirror of orvanta_project_budget_owner_decision: the owner's recorded
 * decision that covers `amount` for this project (or for the idea it came from).
 * Nobody else's record counts, whatever it says.
 */
export function ownerDecisionForProject(project: ProjectLike, decisions: OwnerDecision[], amount?: number): ProjectDecisionProof | null {
  const needed = amount ?? (Number(project.approved_budget || 0) || 0);
  const snapshot = (project.financial_snapshot && typeof project.financial_snapshot === "object" ? project.financial_snapshot : {}) as Record<string, unknown>;
  const ideaId = typeof snapshot.ideaId === "string" && snapshot.ideaId ? snapshot.ideaId : null;
  const found = decisions.find((d) => {
    if (!isVerifiedOwnerDecision(d)) return false;
    const kind = String(d.effects.kind || "");
    if (!(BUDGET_DECISION_KINDS as readonly string[]).includes(kind)) return false;
    const covered = Number(d.effects.amountSAR);
    if (!Number.isFinite(covered) || covered < needed) return false;
    return String(d.effects.projectId || "") === String(project.id) || (ideaId !== null && String(d.effects.ideaId || "") === ideaId);
  });
  return found ? { id: found.id, decidedBy: found.decidedBy, decidedAt: found.recordedAt || found.decidedOn, amountSAR: Number(found.effects.amountSAR), chairman: true, source: found.source } : null;
}

/** Reads the owner's decisions once. An unreadable table reads as none, so every budget shows unbacked (fail closed). */
export async function loadOwnerDecisions(tenantId = getTenantId()): Promise<OwnerDecision[]> {
  return listOwnerDecisions(500, tenantId).catch(() => []);
}

const riyadhDay = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/**
 * The owner's decision on a budget, written in his name when he approves on the
 * site (his session, role OWNER). Idempotent by approval id: a retry returns the
 * stored record. It must exist BEFORE the approved budget is written; the
 * database refuses the budget otherwise.
 */
export async function recordBudgetOwnerDecision(input: {
  kind: (typeof BUDGET_DECISION_KINDS)[number];
  approvalId: string;
  projectId?: string;
  ideaId?: string;
  amountSAR: number;
  title: string;
  note?: string;
  sessionName: string;
  auth: OwnerDecisionAuth;
}, tenantId = getTenantId()) {
  if (!(input.amountSAR > 0)) throw new Error("لا يُسجَّل قرار ميزانية بمبلغ صفر.");
  if (!input.projectId && !input.ideaId) throw new Error("قرار الميزانية يحدد المشروع أو الفكرة.");
  const amount = Math.round(input.amountSAR * 100) / 100;
  return recordOwnerDecision({
    id: `od-budget-${input.approvalId}`.slice(0, 160),
    text: `اعتمد رئيس مجلس الإدارة ميزانية ${amount.toLocaleString("en-US")} ر.س: ${input.title.slice(0, 200)}${input.note ? ` — ${input.note.slice(0, 300)}` : ""}`,
    decidedOn: riyadhDay(),
    source: `مركز القرار في الموقع، جلسة المالك (${input.sessionName.slice(0, 60)})، طلب ${input.approvalId}`,
    effects: { kind: input.kind, approvalId: input.approvalId, projectId: input.projectId || null, ideaId: input.ideaId || null, amountSAR: amount },
    auth: input.auth,
  }, tenantId);
}

/**
 * The owner's decision to approve a project that asks for no money (C-044). Every APPROVED write names its
 * approver, and the approver is read from a verified owner decision made for that approval, so a no-spend
 * approval by the owner is recorded the same way (amount 0). Idempotent by approval id.
 */
export async function recordExecutionApprovalOwnerDecision(input: { approvalId: string; projectId: string; title: string; note?: string; sessionName: string; auth: OwnerDecisionAuth }, tenantId = getTenantId()) {
  return recordOwnerDecision({
    id: `od-exec-${input.approvalId}`.slice(0, 160),
    text: `اعتمد رئيس مجلس الإدارة مشروعاً بلا صرف: ${input.title.slice(0, 200)}${input.note ? ` — ${input.note.slice(0, 300)}` : ""}`,
    decidedOn: riyadhDay(),
    source: `مركز القرار في الموقع، جلسة المالك (${input.sessionName.slice(0, 60)})، طلب ${input.approvalId}`,
    effects: { kind: "PROJECT_APPROVAL", approvalId: input.approvalId, projectId: input.projectId || null, amountSAR: 0 },
    auth: input.auth,
  }, tenantId);
}

/** The owner's decision to approve an idea (team ideas cannot be approved without it). */
export async function recordIdeaOwnerDecision(input: { approvalId: string; ideaId: string; title: string; amountSAR: number; sessionName: string; auth: OwnerDecisionAuth }, tenantId = getTenantId()) {
  return recordOwnerDecision({
    id: `od-idea-${input.approvalId}`.slice(0, 160),
    text: `اعتمد رئيس مجلس الإدارة الفكرة: ${input.title.slice(0, 200)}${input.amountSAR > 0 ? ` بميزانية ${input.amountSAR.toLocaleString("en-US")} ر.س` : " بلا ميزانية"}`,
    decidedOn: riyadhDay(),
    source: `مركز القرار في الموقع، جلسة المالك (${input.sessionName.slice(0, 60)})، طلب ${input.approvalId}`,
    effects: { kind: input.amountSAR > 0 ? "IDEA_BUDGET_APPROVAL" : "IDEA_APPROVAL", approvalId: input.approvalId, ideaId: input.ideaId, amountSAR: input.amountSAR },
    auth: input.auth,
  }, tenantId);
}

/** Pure: a request or name reduced so two phrasings of the same ask compare equal. */
export function normalizeProjectText(text: string): string {
  return String(text || "").normalize("NFKC").toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export type DuplicateProject = { id: string; number: number | null; name: string; status: string; approvalStatus: string | null };

/** Pure: the projects whose request or name equals the new one. A cancelled project is an archive and never blocks a fresh start. */
export function duplicateProjects(request: string, name: string, existing: Array<{ id: string; project_number?: number | null; name?: string | null; request?: string | null; status?: string | null; approval_status?: string | null }>): DuplicateProject[] {
  const wantRequest = normalizeProjectText(request);
  const wantName = normalizeProjectText(name);
  if (!wantRequest && !wantName) return [];
  return existing
    .filter((p) => String(p.status || "").toUpperCase() !== "CANCELLED")
    .filter((p) => (wantRequest && normalizeProjectText(String(p.request || "")) === wantRequest) || (wantName && normalizeProjectText(String(p.name || "")) === wantName))
    .map((p) => ({ id: p.id, number: p.project_number ?? null, name: String(p.name || ""), status: String(p.status || ""), approvalStatus: p.approval_status ?? null }));
}

/**
 * Project-level duplicate check before a project is created. A retry of the
 * same request (same idempotency key, so the same correlation id) is not a duplicate.
 */
export async function findDuplicateProjects(request: string, name: string, options: { tenantId?: string; retryCorrelationId?: string } = {}): Promise<DuplicateProject[]> {
  const client = getSupabaseAdmin();
  if (!client) return [];
  const tenantId = options.tenantId || getTenantId();
  if (options.retryCorrelationId) {
    const { data } = await client.from("workflow_instances").select("id").eq("tenant_id", tenantId).eq("correlation_id", options.retryCorrelationId).limit(1);
    if (data?.length) return [];
  }
  const { data, error } = await client.from("projects").select("id,project_number,name,request,status,approval_status").eq("tenant_id", tenantId).limit(2000);
  if (error) throw error;
  return duplicateProjects(request, name, (data || []) as Array<{ id: string; project_number?: number | null; name?: string | null; request?: string | null; status?: string | null; approval_status?: string | null }>);
}
