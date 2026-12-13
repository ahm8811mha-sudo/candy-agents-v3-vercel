/**
 * Owner order 6/12/2026 11:50–11:51 (Riyadh), by voice to Sultan, relayed in writing:
 * «قفل لي كل المعاملات اللي موجودة في النظام، أي اعتماد مالي أو أي شي مالي قفله،
 *  اعتبرها شركة جديدة بدون أي شي».
 *
 * Closes, without deleting anything:
 *  - every open financial row (financial_transactions — the six analysis rows included, no
 *    separate marking — and the other money tables: assignments, purchase orders, payables,
 *    draft invoices / journal entries, quotes, decision packets and their votes);
 *  - every approval request that is still open or approved-but-not-archived (company_approvals
 *    is archived with the note, the convention of the 5/12 order; the legacy approvals table
 *    moves to REJECTED);
 *  - every item in the Chairman's boxes (open chairman commands, CEO office items, legacy
 *    analysis decisions, decision commitments);
 *  - every open idea, project (#25 included), step, queued action, workflow, plan, work order,
 *    retry job, skill run and the analysis records (strategies, opportunities, radar proposals).
 * The 13 policies, meetings, government documents, the posted ledger and inventory are not
 * touched (none is a transaction under the order).
 *
 * Each closed row keeps its previous status: in metadata.ownerClose (and metadata.correctedFrom
 * when it had none) where the table has a metadata column, and always in an audit_log entry
 * with a stable id (aud-close0612-…), so the apply is idempotent and re-runnable.
 * A dry run (apply: false) lists exactly what would close.
 */
import { getSupabaseAdmin } from "../supabase";
import { getTenantId } from "../tenant";
import { archiveApprovalCritical, hydrateApprovals, listApprovals, type ApprovalItem } from "../approvals";
import { archivedMark, isArchived, isMonetarySpend } from "./spendChain";
import { setSetting } from "./ownerDecisions";
import { appendWorkEvent } from "./workEvents";
import { OWNER_CLOSE_NOTE, readIntakeFreeze, setIntakeFreeze } from "./intakeFreeze";

export const CLOSE_NOTE = OWNER_CLOSE_NOTE;
export const CLOSE_ORDER_REF = "order-2026-12-06-close-all";
export const CLOSE_ORDER_TEXT = "قفل لي كل المعاملات اللي موجودة في النظام، أي اعتماد مالي أو أي شي مالي قفله، اعتبرها شركة جديدة بدون أي شي";
export const CLOSE_ORDER_SOURCE = "أحمد (رئيس مجلس الإدارة) بصوته لسلطان، 6/12/2026 11:50–11:51 ص بتوقيت الرياض؛ نُقل كتابةً عبر سلطان (C-044)";
export const CLOSE_RESULT_KEY = "company.close_all_2026_12_06";

type Category = "financial" | "approval" | "inbox" | "work" | "analysis";
type Row = Record<string, unknown>;
export type CloseSpec = {
  table: string;
  category: Category;
  statusCols: string[];
  /** When set, only these statuses are open; otherwise anything outside `terminal` is open. */
  openOnly?: string[];
  terminal?: string[];
  /** Tried in order until the table's CHECK accepts one. */
  targets: string[];
  extra?: (row: Row, now: string) => Row;
};

const GENERIC_TERMINAL = ["CANCELLED", "CANCELED", "CLOSED", "REJECTED", "ARCHIVED", "DONE", "COMPLETED", "VOID", "VOIDED", "IGNORED", "RESOLVED", "EXPIRED", "SUPERSEDED", "SUCCESS", "SUCCEEDED", "PAID", "SETTLED", "REFUNDED", "DELIVERED", "RECEIVED_CLOSED"];

export const CLOSE_SPECS: CloseSpec[] = [
  // Money
  { table: "financial_transactions", category: "financial", statusCols: ["status"], terminal: ["CANCELLED", "VOID", "REJECTED", "CLOSED", "PAID", "SETTLED", "REFUNDED", "COMPLETED"], targets: ["CANCELLED", "VOID", "REJECTED"] },
  { table: "freelancer_assignments", category: "financial", statusCols: ["status"], targets: ["CANCELLED", "REJECTED", "CLOSED"] },
  { table: "financial_decisions", category: "financial", statusCols: ["status", "decision_status"], targets: ["CANCELLED", "REJECTED", "CLOSED"] },
  { table: "purchase_orders", category: "financial", statusCols: ["status"], targets: ["CANCELLED", "VOID", "REJECTED", "CLOSED"] },
  { table: "employee_purchase_orders", category: "financial", statusCols: ["status"], targets: ["CANCELLED", "VOID", "REJECTED", "CLOSED"] },
  { table: "employee_payables", category: "financial", statusCols: ["status"], targets: ["CANCELLED", "VOID", "REJECTED", "CLOSED"] },
  { table: "accounting_invoices", category: "financial", statusCols: ["status"], openOnly: ["DRAFT", "PENDING", "PENDING_APPROVAL", "APPROVED"], targets: ["VOID", "CANCELLED"] },
  { table: "accounting_journal_entries", category: "financial", statusCols: ["status"], openOnly: ["DRAFT", "PENDING"], targets: ["VOID", "CANCELLED"] },
  { table: "accounting_payments", category: "financial", statusCols: ["status"], openOnly: ["DRAFT", "PENDING", "PENDING_APPROVAL", "APPROVED", "SCHEDULED"], targets: ["CANCELLED", "VOID"] },
  { table: "transactions", category: "financial", statusCols: ["status"], openOnly: ["DRAFT", "PENDING", "PENDING_APPROVAL", "APPROVED"], targets: ["CANCELLED", "VOID", "REJECTED"] },
  { table: "sales_quotes", category: "financial", statusCols: ["status"], targets: ["CANCELLED", "EXPIRED", "REJECTED", "CLOSED"] },
  { table: "supplier_quotes", category: "financial", statusCols: ["status"], targets: ["CLOSED", "REJECTED", "CANCELLED", "EXPIRED"] },
  { table: "decision_packets", category: "financial", statusCols: ["status"], targets: ["CANCELLED", "REJECTED", "CLOSED"] },
  { table: "decision_approvals", category: "approval", statusCols: ["status"], openOnly: ["PENDING", "DEFERRED"], targets: ["CANCELLED", "REJECTED"] },
  { table: "approvals", category: "approval", statusCols: ["status"], openOnly: ["PENDING", "DEFERRED"], targets: ["REJECTED", "CANCELLED"] },
  // The Chairman's boxes
  { table: "ceo_office_items", category: "inbox", statusCols: ["status"], targets: ["CANCELLED", "CLOSED", "DONE"] },
  { table: "decisions", category: "inbox", statusCols: ["decision_status"], openOnly: ["PENDING", "DEFERRED", "PENDING_APPROVAL", "APPROVED"], targets: ["CANCELLED", "REJECTED"] },
  { table: "decision_commitments", category: "inbox", statusCols: ["status"], targets: ["CANCELLED", "CLOSED", "COMPLETED"] },
  // Work
  { table: "company_ideas", category: "work", statusCols: ["status"], terminal: ["CANCELLED", "REJECTED"], targets: ["CANCELLED"], extra: (row) => ({ revision: Number(row.revision || 0) + 1 }) },
  {
    table: "projects", category: "work", statusCols: ["status"], terminal: ["CANCELLED"], targets: ["CANCELLED"],
    extra: (row, now) => ({ approved_budget: 0, approval_status: "CANCELLED", cancelled_at: now, cancelled_by: "owner", cancel_note: CLOSE_NOTE, cancel_decision_id: CLOSE_ORDER_REF, ...("updated_at" in row ? { updated_at: now } : {}) }),
  },
  { table: "tasks", category: "work", statusCols: ["status"], terminal: ["DONE", "ARCHIVED", "CANCELLED", "COMPLETED", "CLOSED"], targets: ["CANCELLED"] },
  { table: "business_actions", category: "work", statusCols: ["status"], openOnly: ["QUEUED", "WAITING_APPROVAL", "WAITING_INTEGRATION", "RUNNING", "FAILED", "PENDING", "READY", "BLOCKED"], targets: ["CANCELLED"] },
  { table: "workflow_instances", category: "work", statusCols: ["status"], targets: ["CANCELLED", "FAILED"] },
  { table: "autonomous_plans", category: "work", statusCols: ["status"], targets: ["CANCELLED"] },
  { table: "employee_work_orders", category: "work", statusCols: ["status"], targets: ["CANCELLED", "FAILED", "REJECTED"] },
  { table: "dead_letter_jobs", category: "work", statusCols: ["status"], openOnly: ["OPEN", "RETRYING"], targets: ["IGNORED", "RESOLVED"] },
  { table: "skill_runs", category: "work", statusCols: ["status"], openOnly: ["PENDING", "QUEUED", "RUNNING", "AWAITING_APPROVAL", "WAITING_APPROVAL", "PENDING_APPROVAL", "APPROVED"], targets: ["CANCELLED", "REJECTED", "FAILED"] },
  { table: "marketing_campaigns", category: "work", statusCols: ["status"], openOnly: ["DRAFT", "PLANNED", "SCHEDULED", "ACTIVE", "RUNNING", "PENDING_APPROVAL", "APPROVED"], targets: ["CANCELLED", "ARCHIVED", "COMPLETED", "PAUSED"] },
  // Analysis records the old analyze route and the radar wrote
  { table: "strategies", category: "analysis", statusCols: ["status"], openOnly: ["ACTIVE", "DRAFT", "PROPOSED"], targets: ["ARCHIVED", "CLOSED", "CANCELLED", "INACTIVE"] },
  { table: "opportunities", category: "analysis", statusCols: ["status"], openOnly: ["NEW", "RECOMMENDED", "WATCH", "PROPOSED", "APPROVED", "IN_PROGRESS"], targets: ["ARCHIVED", "CLOSED", "REJECTED", "CANCELLED"] },
  { table: "opportunity_radar_runs", category: "analysis", statusCols: ["status"], openOnly: ["PROPOSED", "PENDING", "APPROVED"], targets: ["ARCHIVED", "CLOSED", "REJECTED", "CANCELLED"] },
];

const APPROVER_COLS = ["approved_by", "decided_by", "approver_id", "reviewed_by", "owner_decision_id"];
/** Append-only history tables: an APPROVED value there records a past event, it is not an approval; never rewritten, always listed. */
export const AUDIT_HISTORY_TABLE = /(^|_)(audit|history)(_|$)|_events$|^(activity|ai|company|external_sync|gov_document_access)_logs$/;
/** Never written by the order. */
const NEVER_TOUCH = new Set(["company_policies", "company_policy_versions", "company_owner_decisions"]);
const hasApprover = (row: Row) => APPROVER_COLS.some((a) => String(row[a] ?? "").trim() !== "");

type Coverage = { table_name: string; status_columns: string[]; approver_columns: string[]; rule_installed: boolean; rule_first?: boolean };

/**
 * C-044: a legacy row still reading APPROVED with no recorded approver is closed under the same
 * note (that status column to CANCELLED, or REJECTED / VOID where the table's CHECK demands),
 * the previous value kept in metadata and audit_log. Audit-history tables are not rewritten.
 */
async function closeLegacyApproved(client: Client, tenantId: string, apply: boolean, now: string) {
  const { data, error } = await client.rpc("orvanta_approver_rule_coverage");
  if (error) return { error: error.message, closed: 0, planned: 0, byTable: {} as Record<string, number>, failures: [] as Array<{ table: string; id: string; error: string }> };
  const byTable: Record<string, number> = {};
  const failures: Array<{ table: string; id: string; error: string }> = [];
  let closed = 0;
  let planned = 0;
  for (const c of (data || []) as Coverage[]) {
    if (NEVER_TOUCH.has(c.table_name) || AUDIT_HISTORY_TABLE.test(c.table_name)) continue;
    for (const col of c.status_columns) {
      const { data: rows, error: readError } = await client.from(c.table_name).select("*").eq(col, "APPROVED").limit(1000);
      if (readError) continue;
      const legacy = ((rows || []) as Row[]).filter((row) => row.id != null && !hasApprover(row) && (!("tenant_id" in row) || row.tenant_id === tenantId || row.tenant_id == null));
      planned += legacy.length;
      if (!apply) { if (legacy.length) byTable[`${c.table_name}.${col}`] = legacy.length; continue; }
      const spec: CloseSpec = { table: c.table_name, category: "approval", statusCols: [col], openOnly: ["APPROVED"], targets: ["CANCELLED", "REJECTED", "VOID", "CLOSED"] };
      const audits: Row[] = [];
      for (const row of legacy) {
        const res = await closeRow(client, spec, row, "tenant_id" in row, tenantId, now, null);
        if (res.target) {
          closed += 1;
          byTable[`${c.table_name}.${col}`] = (byTable[`${c.table_name}.${col}`] || 0) + 1;
          audits.push({ ...closeAudit(c.table_name, row, col, "APPROVED", res.target, tenantId, now, { legacyApprovedWithoutApprover: true }), id: auditId(`${c.table_name}-${col}-legacy`, String(row.id)) });
        } else failures.push({ table: c.table_name, id: String(row.id), error: res.error || "unknown" });
      }
      await writeAudit(client, audits);
    }
  }
  return { closed, planned, byTable, failures };
}

/** Not closed by the order, reported for transparency. */
export const UNTOUCHED_TABLES = ["company_policies", "company_policy_versions", "company_meetings", "gov_documents", "gov_renewal_tasks", "accounting_journal_entries (POSTED)", "inventory_items", "employees", "company_owner_decisions"];

const upper = (v: unknown) => String(v ?? "").trim().toUpperCase();
const asMeta = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const missingTable = (e: { code?: string; message?: string } | null) => /42P01|PGRST205|does not exist|schema cache|Could not find the table/i.test(`${e?.code || ""} ${e?.message || ""}`);
const missingColumn = (e: { code?: string; message?: string } | null) => /42703|PGRST204|column .* does not exist|Could not find the .* column/i.test(`${e?.code || ""} ${e?.message || ""}`);
const checkViolation = (e: { code?: string; message?: string } | null) => /23514|violates check constraint|invalid input value for enum|22P02/i.test(`${e?.code || ""} ${e?.message || ""}`);

export function statusColumnOf(spec: CloseSpec, row: Row): string | null {
  return spec.statusCols.find((c) => c in row) || null;
}

export function isOpenRow(spec: CloseSpec, row: Row): boolean {
  const col = statusColumnOf(spec, row);
  if (!col) return false;
  const status = upper(row[col]);
  if (spec.openOnly) return spec.openOnly.includes(status);
  return !(spec.terminal || GENERIC_TERMINAL).includes(status);
}

type Client = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

async function readAll(client: Client, table: string, tenantId: string): Promise<{ rows: Row[]; absent: boolean; tenantScoped: boolean; error?: string }> {
  const rows: Row[] = [];
  let tenantScoped = true;
  for (let offset = 0; ; offset += 1000) {
    let query = client.from(table).select("*");
    if (tenantScoped) query = query.eq("tenant_id", tenantId);
    const { data, error } = await query.range(offset, offset + 999);
    if (error) {
      if (missingTable(error)) return { rows: [], absent: true, tenantScoped };
      if (tenantScoped && missingColumn(error) && offset === 0) { tenantScoped = false; offset = -1000; continue; }
      return { rows, absent: false, tenantScoped, error: `${error.code || ""} ${error.message || ""}`.trim() };
    }
    rows.push(...((data || []) as Row[]));
    if (!data || data.length < 1000) break;
  }
  return { rows, absent: false, tenantScoped };
}

const auditId = (table: string, id: string) => `aud-close0612-${table}-${id}`.slice(0, 200);

function closeAudit(table: string, row: Row, statusCol: string, before: string, after: string, tenantId: string, now: string, extra: Row = {}) {
  const id = String(row.id);
  const amount = row.amount ?? row.amount_sar ?? row.total_sar ?? row.budget ?? row.budget_sar ?? row.approved_budget ?? null;
  return {
    id: auditId(table, id), tenant_id: tenantId, actor: "owner (relayed by sultan; executed by it)", role: "OWNER", action: "OWNER_CLOSE_ALL_2026_12_06",
    entity_type: table, entity_id: id, created_at: now,
    detail: `${CLOSE_NOTE}: ${table}.${statusCol} ${before} → ${after}${amount != null ? `؛ المبلغ ${amount} ر.س (المعتمد بعد الإغلاق 0)` : ""}. لا شيء حُذف.`,
    metadata: { orderRef: CLOSE_ORDER_REF, order: CLOSE_ORDER_TEXT, source: CLOSE_ORDER_SOURCE, correctedFrom: { [statusCol]: before, amount, at: now }, ...extra },
  };
}

async function writeAudit(client: Client, rows: Row[]) {
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await client.from("audit_log").upsert(rows.slice(i, i + 200), { onConflict: "id", ignoreDuplicates: true });
    if (error) throw new Error(`audit_log: ${error.message}`);
  }
}

export type TablePlan = { table: string; category: Category; absent: boolean; tenantScoped: boolean; total: number; open: number; openByStatus: Record<string, number>; ids: string[]; error?: string };
export type TableResult = TablePlan & { closed: number; target: string | null; failures: Array<{ id: string; error: string }> };

function histogram(rows: Row[], spec: CloseSpec) {
  const out: Record<string, number> = {};
  for (const row of rows) { const col = statusColumnOf(spec, row); const s = col ? upper(row[col]) || "(empty)" : "(no status)"; out[s] = (out[s] || 0) + 1; }
  return out;
}

async function closeRow(client: Client, spec: CloseSpec, row: Row, tenantScoped: boolean, tenantId: string, now: string, preferred: string | null): Promise<{ target: string | null; error?: string }> {
  const col = statusColumnOf(spec, row)!;
  const before = upper(row[col]);
  const hasMeta = "metadata" in row;
  const meta = asMeta(row.metadata);
  const snapshot = { by: "owner", relayedBy: "sultan", orderRef: CLOSE_ORDER_REF, note: CLOSE_NOTE, at: now, statusBefore: before, amountBefore: row.amount ?? row.amount_sar ?? row.budget_sar ?? row.approved_budget ?? null, approvedBudgetBefore: row.approved_budget ?? null };
  const targets = preferred ? [preferred, ...spec.targets.filter((t) => t !== preferred)] : spec.targets;
  for (const target of targets) {
    const patch: Row = { [col]: target, ...(spec.extra ? spec.extra(row, now) : {}) };
    if (hasMeta) {
      patch.metadata = {
        ...meta,
        ownerClose: snapshot,
        ...(meta.correctedFrom ? {} : { correctedFrom: { [col]: before, amount: snapshot.amountBefore, at: now, by: CLOSE_ORDER_REF } }),
        ...(spec.table === "tasks" ? { awaitingChairman: false, awaitingApproval: false, cancelled: meta.cancelled || { by: "owner", decisionId: CLOSE_ORDER_REF, at: now, note: CLOSE_NOTE, statusBefore: before, progressBefore: Number(row.progress_percent || 0), awaitingChairmanBefore: meta.awaitingChairman ?? null } } : {}),
      };
    }
    if (spec.table !== "projects" && "updated_at" in row) patch.updated_at = now;
    let query = client.from(spec.table).update(patch).eq("id", row.id as string);
    if (tenantScoped) query = query.eq("tenant_id", tenantId);
    const { error } = await query;
    if (!error) return { target };
    if (checkViolation(error)) continue;
    return { target: null, error: `${error.code || ""} ${error.message || ""}`.trim() };
  }
  return { target: null, error: `no accepted closed status among ${targets.join(", ")}` };
}

async function closeTable(client: Client, spec: CloseSpec, tenantId: string, apply: boolean, now: string): Promise<TableResult> {
  const read = await readAll(client, spec.table, tenantId);
  const open = read.rows.filter((row) => isOpenRow(spec, row) && row.id != null);
  const plan: TableResult = {
    table: spec.table, category: spec.category, absent: read.absent, tenantScoped: read.tenantScoped, total: read.rows.length, open: open.length,
    openByStatus: histogram(open, spec), ids: open.map((r) => String(r.id)), error: read.error, closed: 0, target: null, failures: [],
  };
  if (!apply || read.absent || read.error) return plan;
  const audits: Row[] = [];
  for (const row of open) {
    const col = statusColumnOf(spec, row)!;
    const res = await closeRow(client, spec, row, read.tenantScoped, tenantId, now, plan.target);
    if (res.target) {
      plan.target = res.target;
      plan.closed += 1;
      audits.push(closeAudit(spec.table, row, col, upper(row[col]), res.target, tenantId, now, row.duplicate_of ? { duplicateOf: row.duplicate_of } : {}));
    } else {
      plan.failures.push({ id: String(row.id), error: res.error || "unknown" });
    }
  }
  await writeAudit(client, audits);
  return plan;
}

/** Approval requests the order closes: anything not archived that is open, or approved and about money/ideas. */
export function isClosableApproval(item: Pick<ApprovalItem, "type" | "status" | "amount" | "metadata">): boolean {
  if (isArchived(item as ApprovalItem)) return false;
  if (item.status === "PENDING" || item.status === "DEFERRED") return true;
  if (item.status === "APPROVED") return item.type === "BUDGET" || item.type === "IDEA" || item.type === "TRADE" || isMonetarySpend(item.amount);
  return false;
}

/** Open chairman commands: not CLOSED. */
async function readCommands(client: Client, tenantId: string) {
  const { data, error } = await client.from("chairman_commands").select("id,status,owner_agent_id,payload").eq("tenant_id", tenantId);
  if (error) { if (missingTable(error)) return { rows: [] as Row[], absent: true }; throw error; }
  return { rows: (data || []) as Row[], absent: false };
}

export async function ownerCloseAll(options: { apply?: boolean; relayedBy?: string } = {}, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const apply = options.apply === true;
  const now = new Date().toISOString();

  // 1. Freeze intake first so nothing refills the company while it is being closed.
  const freeze = apply ? await setIntakeFreeze(true, { setBy: `owner (relayed by ${options.relayedBy || "sultan"})`, note: CLOSE_NOTE }, tenantId) : await readIntakeFreeze(tenantId);

  // 2. Tables, steps before projects (a cancelled project holds no budget; its steps go first).
  const ordered = [...CLOSE_SPECS.filter((s) => s.table === "tasks"), ...CLOSE_SPECS.filter((s) => s.table !== "tasks")];
  const tables: TableResult[] = [];
  for (const spec of ordered) tables.push(await closeTable(client, spec, tenantId, apply, now));

  // 3. Approval requests (archived with the note, never deleted).
  await hydrateApprovals(tenantId);
  const approvals = listApprovals().filter(isClosableApproval);
  const approvalPlan = approvals.map((a) => ({ id: a.id, type: a.type, status: a.status, amountSAR: a.amount ?? null, title: a.title.slice(0, 100) }));
  let approvalsClosed = 0;
  if (apply) {
    const audits: Row[] = [];
    for (const item of approvals) {
      await archiveApprovalCritical(item.id, { reason: "owner_closed_all_2026_12_06", by: "owner", note: CLOSE_NOTE });
      audits.push(closeAudit("company_approvals", item as unknown as Row, "status", item.status, `${item.status}+ARCHIVED`, tenantId, now, { type: item.type }));
      approvalsClosed += 1;
    }
    await writeAudit(client, audits);
  }

  // 4. Chairman commands: open steps closed with the note, the command CLOSED.
  const commands = await readCommands(client, tenantId);
  const openCommands = commands.rows.filter((r) => upper(r.status) !== "CLOSED");
  let commandsClosed = 0;
  if (apply) {
    const audits: Row[] = [];
    for (const row of openCommands) {
      const payload = asMeta(row.payload) as Row & { steps?: Array<Row>; history?: Array<Row> };
      const before = upper(row.status);
      const steps = (payload.steps || []).map((step) => (upper(step.status) === "DONE" ? step : { ...step, status: "DONE", evidence: `${CLOSE_NOTE} (لم تُنفّذ؛ الحالة السابقة ${upper(step.status)})` }));
      const next = {
        ...payload, steps, status: "CLOSED", currentStep: "مغلق", blockers: [], closedAt: now, updatedAt: now,
        ownerClose: { by: "owner", relayedBy: "sultan", orderRef: CLOSE_ORDER_REF, note: CLOSE_NOTE, at: now, statusBefore: before, openStepsBefore: (payload.steps || []).filter((s) => upper(s.status) !== "DONE").map((s) => ({ id: s.id, status: s.status })) },
        history: [...(payload.history || []), { at: now, by: "owner", action: "owner-close-all", note: CLOSE_NOTE }],
      };
      const { error } = await client.from("chairman_commands").update({ status: "CLOSED", payload: next, updated_at: now }).eq("id", row.id as string).eq("tenant_id", tenantId);
      if (error) throw new Error(`chairman_commands ${row.id}: ${error.message}`);
      audits.push(closeAudit("chairman_commands", row, "status", before, "CLOSED", tenantId, now));
      commandsClosed += 1;
    }
    await writeAudit(client, audits);
  }

  // 5. Legacy APPROVED rows that name no approver (C-044), in every table the rule covers.
  const legacyApproved = await closeLegacyApproved(client, tenantId, apply, now);

  const counts: Record<string, number> = {};
  for (const t of tables) counts[t.table] = apply ? t.closed : t.open;
  counts.company_approvals = apply ? approvalsClosed : approvals.length;
  counts.chairman_commands = apply ? commandsClosed : openCommands.length;
  counts.legacy_approved_without_approver = apply ? legacyApproved.closed : legacyApproved.planned;
  const byCategory: Record<string, number> = {};
  for (const t of tables) byCategory[t.category] = (byCategory[t.category] || 0) + (apply ? t.closed : t.open);
  byCategory.approval = (byCategory.approval || 0) + counts.company_approvals;
  byCategory.inbox = (byCategory.inbox || 0) + counts.chairman_commands;
  byCategory.legacyApproved = counts.legacy_approved_without_approver;
  const failures = [...tables.flatMap((t) => t.failures.map((f) => ({ table: t.table, ...f }))), ...legacyApproved.failures];

  if (apply) {
    await setSetting(CLOSE_RESULT_KEY, { orderRef: CLOSE_ORDER_REF, order: CLOSE_ORDER_TEXT, source: CLOSE_ORDER_SOURCE, note: CLOSE_NOTE, appliedAt: now, counts, byCategory, failures: failures.length }, { setBy: `owner (relayed by ${options.relayedBy || "sultan"})`, note: CLOSE_NOTE }, tenantId);
    await appendWorkEvent({ entityType: "decision", entityId: CLOSE_ORDER_REF, actor: "owner", action: "owner_close_all", fromState: null, toState: "CLOSED", note: `${CLOSE_NOTE}. ${Object.entries(byCategory).map(([k, v]) => `${k}: ${v}`).join("، ")}. لا شيء حُذف.`.slice(0, 600), evidence: CLOSE_ORDER_TEXT }).catch(() => undefined);
  }

  return {
    applied: apply, note: CLOSE_NOTE, orderRef: CLOSE_ORDER_REF, order: CLOSE_ORDER_TEXT, source: CLOSE_ORDER_SOURCE, at: now,
    intakeFreeze: freeze, counts, byCategory, failures, legacyApproved,
    tables: tables.map(({ ids, ...rest }) => ({ ...rest, ids: ids.slice(0, 50) })),
    approvals: approvalPlan, commands: openCommands.map((r) => ({ id: r.id, status: r.status })),
    untouched: UNTOUCHED_TABLES,
  };
}


/** What an open row is, without its payload: ids, times, and for dead letters the source and a trimmed error. Never secrets or payload values. */
export function openDetail(table: string, row: Row): Row {
  const base: Row = { id: row.id, status: row.status ?? row.decision_status ?? null, createdAt: row.created_at ?? null, updatedAt: row.updated_at ?? null };
  if (table !== "dead_letter_jobs") return base;
  const payload = asMeta(row.payload);
  const amountKeys = Object.keys(payload).filter((k) => /amount|sar|budget|price|total/i.test(k));
  return {
    ...base, sourceType: row.source_type, sourceId: String(row.source_id ?? "").slice(0, 80), operation: row.operation, attempts: row.attempts,
    lastAttemptAt: row.last_attempt_at ?? null, nextRetryAt: row.next_retry_at ?? null,
    error: String(row.error_message ?? "").replace(/(eyJ[\w-]+\.[\w-]+\.[\w-]+|[A-Za-z0-9_-]{32,})/g, "[redacted]").slice(0, 240),
    payloadTable: payload.table_name ?? payload.table ?? null, payloadKeys: Object.keys(payload).slice(0, 15), moneyFields: amountKeys.length ? Object.fromEntries(amountKeys.map((k) => [k, typeof payload[k] === "number" ? payload[k] : "(non-numeric)"])) : null,
  };
}

/** Read-only proof for the bridge (?view=closure). Never writes. */
export async function closureReport(tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const tables: Array<{ table: string; category: Category; absent: boolean; total: number; open: number; openByStatus: Record<string, number>; closedByOrder: number; openDetail?: Row[]; error?: string }> = [];
  let approvedFinancialSAR = 0;
  let approvedFinancialRows = 0;
  let projectsApprovedBudgetSAR = 0;
  for (const spec of CLOSE_SPECS) {
    const read = await readAll(client, spec.table, tenantId);
    const open = read.rows.filter((row) => isOpenRow(spec, row));
    const closedByOrder = read.rows.filter((row) => asMeta(row.metadata).ownerClose && asMeta(asMeta(row.metadata).ownerClose).orderRef === CLOSE_ORDER_REF).length;
    if (spec.table === "financial_transactions") {
      for (const row of read.rows) if (upper(row.status) === "APPROVED") { approvedFinancialRows += 1; approvedFinancialSAR += Number(row.amount || 0); }
    }
    if (spec.table === "projects") for (const row of read.rows) projectsApprovedBudgetSAR += Number(row.approved_budget || 0);
    tables.push({ table: spec.table, category: spec.category, absent: read.absent, total: read.rows.length, open: open.length, openByStatus: histogram(open, spec), closedByOrder, ...(open.length ? { openDetail: open.slice(0, 50).map((row) => openDetail(spec.table, row)) } : {}), ...(read.error ? { error: read.error } : {}) });
  }

  await hydrateApprovals(tenantId);
  const allApprovals = listApprovals();
  const openApprovals = allApprovals.filter(isClosableApproval);
  const approvedApprovalsSAR = allApprovals.filter((a) => a.status === "APPROVED" && !isArchived(a) && isMonetarySpend(a.amount)).reduce((s, a) => s + Number(a.amount || 0), 0);
  // Money requests that are APPROVED but carry an archive mark are left out of the total above (archived is
  // not cancelled). They are listed here, each with who archived it and why, so nothing is exempt unseen.
  const approvedArchivedSpend = allApprovals
    .filter((a) => a.status === "APPROVED" && isArchived(a) && isMonetarySpend(a.amount))
    .map((a) => {
      const mark = archivedMark(a);
      return { id: a.id, type: a.type, title: String(a.title || "").slice(0, 80), amountSAR: Number(a.amount), decidedBy: a.decidedBy ?? null, decidedAt: a.decidedAt ?? null, archived: mark ? { reason: mark.reason, at: mark.at, by: mark.by, note: mark.note ?? null } : null };
    });
  const commands = await readCommands(client, tenantId);
  const openCommands = commands.rows.filter((r) => upper(r.status) !== "CLOSED");

  // The 13 policies: counted and fingerprinted, never written.
  const { data: policyRows, error: policyError } = await client.from("company_policies").select("id,status,version,approved_version,updated_at").eq("tenant_id", tenantId);
  const policies = policyError ? { error: policyError.message } : {
    count: (policyRows || []).length,
    byStatus: (policyRows || []).reduce((acc: Record<string, number>, r: Row) => { const s = upper(r.status); acc[s] = (acc[s] || 0) + 1; return acc; }, {}),
    lastUpdatedAt: (policyRows || []).map((r: Row) => String(r.updated_at || "")).sort().at(-1) || null,
  };

  // The DB rule (C-044) and any APPROVED row that names no approver, across every covered table.
  const { data: coverage, error: coverageError } = await client.rpc("orvanta_approver_rule_coverage");
  const coverageRows = (coverage || []) as Coverage[];
  const approvedWithoutApprover: Array<{ table: string; column: string; id: string; status: string }> = [];
  // Exempt only when the row carries an explicit closure label (archived by an owner order,
  // closed by this order, or marked LEGACY); each is listed, none is hidden.
  const approvedMoneyRows: Array<Record<string, unknown>> = [];
  const legacyApprovedExempt: Array<{ table: string; column: string; id: string; status: string; label: string }> = [];
  for (const c of coverageRows) {
    for (const col of c.status_columns) {
      const { data, error } = await client.from(c.table_name).select("*").eq(col, "APPROVED").limit(500);
      if (error) continue;
      for (const row of (data || []) as Row[]) {
        if (hasApprover(row)) {
          // An APPROVED row that does name its approver is still listed when it carries money, with every
          // status column and its archive marks, so an approved-but-archived amount is seen, not assumed away.
          const money = Math.max(...["amount", "amount_sar", "approved_budget", "budget", "budget_sar"].map((k) => Number(row[k]) || 0));
          if (money > 0 && approvedMoneyRows.length < 100) {
            const m = asMeta(row.metadata);
            approvedMoneyRows.push({
              table: c.table_name, column: col, id: String(row.id ?? row.key ?? "?"), moneySAR: money,
              status: row.status == null ? null : String(row.status), approvalStatus: row.approval_status == null ? null : String(row.approval_status),
              approver: APPROVER_COLS.map((k) => (row[k] ? `${k}` : null)).filter(Boolean).join(",") || null,
              archived: m.archived ? { reason: String(asMeta(m.archived).reason || ""), at: String(asMeta(m.archived).at || ""), by: String(asMeta(m.archived).by || "") } : (row.archived_at ? { at: String(row.archived_at) } : null),
              ownerClose: m.ownerClose ? true : false,
              createdAt: row.created_at ? String(row.created_at) : null, updatedAt: row.updated_at ? String(row.updated_at) : null,
            });
          }
          continue;
        }
        const meta = asMeta(row.metadata);
        const label = AUDIT_HISTORY_TABLE.test(c.table_name) ? "LEGACY:audit-history (append-only record of a past event, not an approval; not rewritten)" : meta.ownerClose ? "ownerClose" : meta.archived ? `archived:${String(asMeta(meta.archived).reason || "")}` : (row.auth_legacy === true || upper(meta.label) === "LEGACY") ? "LEGACY" : "";
        const entry = { table: c.table_name, column: col, id: String(row.id ?? row.key ?? "?"), status: String(row[col]) };
        if (label) legacyApprovedExempt.push({ ...entry, label }); else approvedWithoutApprover.push(entry);
      }
    }
  }

  const freeze = await readIntakeFreeze(tenantId);
  const { data: resultRow } = await client.from("company_settings").select("value,updated_at").eq("tenant_id", tenantId).eq("key", CLOSE_RESULT_KEY).maybeSingle();
  const openFinancial = tables.filter((t) => t.category === "financial").reduce((s, t) => s + t.open, 0);
  const openApprovalTables = tables.filter((t) => t.category === "approval").reduce((s, t) => s + t.open, 0);
  const openInbox = tables.filter((t) => t.category === "inbox").reduce((s, t) => s + t.open, 0) + openCommands.length;
  const openWork = tables.filter((t) => t.category === "work" || t.category === "analysis").reduce((s, t) => s + t.open, 0);
  const pick = (name: string) => tables.find((t) => t.table === name)?.open ?? null;

  const checks = {
    approvedFinancialTotalIsZero: approvedFinancialSAR === 0 && approvedFinancialRows === 0,
    projectsApprovedBudgetIsZero: projectsApprovedBudgetSAR === 0,
    approvedSpendRequestsTotalIsZero: approvedApprovalsSAR === 0,
    noOpenFinancialRows: openFinancial === 0,
    noOpenApprovalRequests: openApprovals.length === 0 && openApprovalTables === 0,
    noOpenInboxItems: openInbox === 0,
    noOpenIdeasProjectsJobs: openWork === 0,
    policiesThirteen: !("error" in policies) && policies.count === 13,
    approverRuleOnEveryStatusTable: !coverageError && coverageRows.length > 0 && coverageRows.every((c) => c.rule_installed && c.rule_first !== false),
    noApprovedRowWithoutApprover: approvedWithoutApprover.length === 0,
    intakeFrozen: freeze.frozen === true,
  };
  return {
    ok: Object.values(checks).every(Boolean), generatedAt: new Date().toISOString(), note: CLOSE_NOTE, orderRef: CLOSE_ORDER_REF,
    checks,
    totals: {
      approvedFinancialSAR, approvedFinancialRows, projectsApprovedBudgetSAR, approvedSpendRequestsSAR: approvedApprovalsSAR,
      openFinancial, openApprovalRequests: openApprovals.length + openApprovalTables, openInbox, openWork,
      openIdeas: pick("company_ideas"), openProjects: pick("projects"), openSteps: pick("tasks"), openActions: pick("business_actions"),
      openChairmanCommands: openCommands.length,
    },
    approvedArchivedSpend,
    openApprovals: openApprovals.map((a) => ({ id: a.id, type: a.type, status: a.status, amountSAR: a.amount ?? null })),
    tables, policies, intakeFreeze: freeze,
    approverRule: coverageError ? { error: coverageError.message } : { tables: coverageRows.length, installedOn: coverageRows.filter((c) => c.rule_installed).length, firstOn: coverageRows.filter((c) => c.rule_first !== false).length, missing: coverageRows.filter((c) => !c.rule_installed || c.rule_first === false).map((c) => c.table_name) },
    approvedWithoutApprover, legacyApprovedExempt, approvedMoneyRows,
    applied: resultRow ? { at: resultRow.updated_at, ...(resultRow.value as Row) } : null,
    untouched: UNTOUCHED_TABLES,
  };
}
