/**
 * Project steps: who owns each one, what may run without a decision, and what
 * has gone quiet.
 *
 * Project #5 (Amazon factories) sat for three months with every one of its 13
 * steps BLOCKED. The plan was created with all steps BLOCKED behind a single
 * 5,000 SAR project approval; when that approval was rejected the decision RPC
 * left every step BLOCKED, including the analysis steps that cost nothing. No
 * agent ever saw the steps (the bridge only looked at tasks.assigned_to, and
 * project steps carry owner_role), the overdue rules skipped BLOCKED tasks, and
 * the Chairman digest counted commands only. This module closes each of those:
 *
 * - a step that spends nothing never waits for a decision: it is released to
 *   TODO and routed to the employee who owns its role;
 * - a step that spends money waits in WAITING_FUNDING for the spend chain
 *   (department, then Abdulrahman and Hares, then Sultan, then the Chairman);
 * - duplicate steps (two specialists planning the same work) are merged;
 * - an overdue step is escalated to Sultan once a day until it moves;
 * - the digest counts stuck and overdue steps.
 */

import { getSupabaseAdmin } from "../supabase";
import { getTenantId } from "../tenant";
import { awaitingChairman, chairmanActionLabels, chairmanCategory, chairmanCategoryLabels, isEmployeeExecuted, isOwnerConfirmed, isRealWorldTask, REAL_WORLD_AGENT_PROGRESS_CAP, summarizeExecutionHonesty, taskExecutionState, type ChairmanCategory, type TaskExecutionState } from "./executionHonesty";
import { getAgent } from "./agents";
import { loadOwnerDecisions, ownerDecisionForProject } from "./projectGovernance";
import { addDays, addWorkingDays, arDate, daysBetween, riyadhToday } from "./riyadhTime";

const agentName = (id: string) => getAgent(id)?.name || id;

export type StepRow = {
  id: string;
  project_id: string | null;
  title: string;
  description?: string | null;
  content?: string | null;
  status: string;
  priority?: string | null;
  owner_role?: string | null;
  due_date?: string | null;
  progress_percent?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
  metadata?: Record<string, unknown> | null;
};

/** The planning roles and the employee who answers for each. */
const ROLE_AGENT: Array<[RegExp, string]> = [
  [/cfo|financ|مالي|المالية/i, "abdulrahman"],
  [/risk|governance|مخاطر|حوكمة/i, "hares"],
  [/legal|compliance|امتثال|قانون/i, "majed"],
  [/supply|procure|purchas|مشتريات|موردين|إمداد/i, "khalid"],
  [/operation|تشغيل|عمليات/i, "fahad"],
  [/market|growth|تسويق|نمو/i, "noura"],
  [/sales|revenue|مبيعات|إيراد/i, "sara"],
  [/strategy|استراتيج|فرص/i, "rased"],
  [/account|محاسب/i, "ameen"],
  [/ceo|executive|تنفيذي/i, "sultan"],
];

const EXECUTION_AGENT: Record<string, string> = {
  MARKET: "noura",
  FINANCE: "abdulrahman",
  OPERATIONS: "fahad",
  PROCUREMENT: "khalid",
  RISK: "hares",
};

/** Shown when anyone tries to work on a step the owner cancelled (5/12/2026): it is an archive record. */
export const CANCELLED_PROJECT_NOTE = "ملغى بأمر المالك 5/12/2026 — بداية جديدة";
export const CANCELLED_DECISION_ID = "od-2026-12-05-fresh-start";
export const CANCELLED_STEP_MESSAGE = "ملغى بأمر المالك 5/12/2026 — بداية جديدة. الخطوة أرشيف للقراءة فقط.";

const OPEN = new Set(["TODO", "OPEN", "IN_PROGRESS", "REVIEW", "BLOCKED", "WAITING_FUNDING", "ON_HOLD"]);
const STUCK = new Set(["BLOCKED", "WAITING_FUNDING", "ON_HOLD"]);

function meta(task: Pick<StepRow, "metadata">): Record<string, unknown> {
  return task.metadata && typeof task.metadata === "object" ? task.metadata : {};
}

export function isDuplicateStep(task: Pick<StepRow, "metadata">): boolean {
  return typeof meta(task).duplicateOf === "string";
}

/** The employee who owns a step: explicit assignment, then the owning role. */
export function stepAgent(task: Pick<StepRow, "owner_role" | "metadata">): string {
  const metadata = meta(task);
  if (typeof metadata.assignedAgent === "string" && metadata.assignedAgent) return metadata.assignedAgent;
  const role = String(task.owner_role || "");
  for (const [pattern, agent] of ROLE_AGENT) if (pattern.test(role)) return agent;
  const execution = EXECUTION_AGENT[String(metadata.executionAgent || "")];
  return execution || "sultan";
}

/** Only a step that spends money needs the spend chain. */
export function isSpendStep(task: Pick<StepRow, "status" | "metadata">): boolean {
  const metadata = meta(task);
  return metadata.requiresFunding === true || String(metadata.requiresFunding) === "true"
    || Number(metadata.estimatedCostSAR || 0) > 0
    || String(task.status).toUpperCase() === "WAITING_FUNDING";
}

export function isOpenStep(task: Pick<StepRow, "status" | "metadata">): boolean {
  return OPEN.has(String(task.status).toUpperCase()) && !isDuplicateStep(task);
}

export function isOverdueStep(task: Pick<StepRow, "status" | "due_date" | "metadata">, today = riyadhToday()): boolean {
  if (!task.due_date || !isOpenStep(task)) return false;
  // A step held by decision waits on that decision, not on its owner.
  if (String(task.status).toUpperCase() === "ON_HOLD") return false;
  // A prepared step waiting on the Chairman's own act (spend / external send /
  // legal signature) waits on him, not on the employee.
  if (String(task.status).toUpperCase() === "REVIEW" && awaitingChairman(task)) return false;
  return String(task.due_date).slice(0, 10) < today;
}

const STOP = new Set(["و", "في", "من", "على", "مع", "the", "and", "of", "for"]);

function tokens(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[()\[\]،,.:؛\-–—/]/g, " ")
    .replace(/[إأآ]/g, "ا")
    .replace(/ة/g, "ه")
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 1 && !STOP.has(word));
}

/** Two steps plan the same work: one title contains the other, or they share most words. */
export function sameWork(left: string, right: string): boolean {
  const a = tokens(left);
  const b = tokens(right);
  if (!a.length || !b.length) return false;
  const setA = new Set(a);
  const setB = new Set(b);
  const shared = a.filter((word) => setB.has(word)).length;
  const smaller = Math.min(setA.size, setB.size);
  if (smaller >= 2 && shared >= smaller) return true;
  const union = new Set([...a, ...b]).size;
  return shared >= 3 && shared / union >= 0.55;
}

/** Duplicates within one project: the more specific (longer) title is kept. */
export function findDuplicateSteps(tasks: StepRow[]): Array<{ keep: StepRow; drop: StepRow }> {
  const live = tasks.filter((task) => !isDuplicateStep(task));
  const dropped = new Set<string>();
  const pairs: Array<{ keep: StepRow; drop: StepRow }> = [];
  for (let i = 0; i < live.length; i += 1) {
    for (let j = i + 1; j < live.length; j += 1) {
      const a = live[i];
      const b = live[j];
      if (dropped.has(a.id) || dropped.has(b.id)) continue;
      if (a.project_id !== b.project_id || !sameWork(a.title, b.title)) continue;
      // A step added on purpose (bridge add_step) is never merged away.
      if (meta(a).keepSeparate === true || meta(b).keepSeparate === true) continue;
      const aDone = ["DONE", "ARCHIVED"].includes(String(a.status).toUpperCase());
      const bDone = ["DONE", "ARCHIVED"].includes(String(b.status).toUpperCase());
      const keepA = aDone !== bDone ? aDone : a.title.length >= b.title.length;
      const keep = keepA ? a : b;
      const drop = keepA ? b : a;
      dropped.add(drop.id);
      pairs.push({ keep, drop });
    }
  }
  return pairs;
}

export type StepPlan = {
  release: Array<{ id: string; agent: string; title: string }>;
  toFunding: Array<{ id: string; title: string }>;
  duplicates: Array<{ keepId: string; dropId: string; title: string }>;
  overdue: Array<{ id: string; agent: string; title: string; dueDate: string }>;
};

/** What the sweep would do to a project's steps; pure, so it is testable. */
export function planStepSweep(tasks: StepRow[], today = riyadhToday()): StepPlan {
  const duplicates = findDuplicateSteps(tasks);
  const dropIds = new Set(duplicates.map((pair) => pair.drop.id));
  const live = tasks.filter((task) => !isDuplicateStep(task) && !dropIds.has(task.id));
  const release: StepPlan["release"] = [];
  const toFunding: StepPlan["toFunding"] = [];
  for (const task of live) {
    if (String(task.status).toUpperCase() !== "BLOCKED") continue;
    if (meta(task).manualHold === true) continue;
    if (isSpendStep(task)) toFunding.push({ id: task.id, title: task.title });
    else release.push({ id: task.id, agent: stepAgent(task), title: task.title });
  }
  const released = new Set(release.map((item) => item.id));
  const overdue = live
    .filter((task) => isOverdueStep(released.has(task.id) ? { ...task, status: "TODO" } : task, today))
    .map((task) => ({ id: task.id, agent: stepAgent(task), title: task.title, dueDate: String(task.due_date).slice(0, 10) }));
  return {
    release,
    toFunding,
    duplicates: duplicates.map((pair) => ({ keepId: pair.keep.id, dropId: pair.drop.id, title: pair.drop.title })),
    overdue,
  };
}

async function loadSteps(tenantId: string, projectIds?: string[]) {
  const client = getSupabaseAdmin();
  if (!client) return { client: null, projects: [] as Record<string, unknown>[], tasks: [] as StepRow[] };
  const projects: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += 250) {
    const read = (columns: string) => {
      let query = client.from("projects").select(columns).eq("tenant_id", tenantId);
      if (projectIds?.length) query = query.in("id", projectIds);
      return query.order("created_at", { ascending: false }).order("id").range(offset, offset + 249);
    };
    const base = "id,name,status,project_number,budget,approval_status,approved_budget,created_at,financial_snapshot";
    let { data, error } = await read(`${base},owner_decision_id,cancel_note,cancel_decision_id`);
    // Before the C-038 / 5-12 migrations are applied the columns do not exist: read without them rather than fail.
    if (error && /owner_decision_id|cancel_note|cancel_decision_id/.test(String(error.message || ""))) ({ data, error } = await read(base));
    if (error) throw error;
    projects.push(...((data || []) as unknown as Record<string, unknown>[]));
    if (!data || data.length < 250) break;
  }
  const tasks: StepRow[] = [];
  for (let batch = 0; batch < projects.length; batch += 100) {
    const ids = projects.slice(batch, batch + 100).map((project) => String(project.id));
    for (let offset = 0; ; offset += 250) {
      const { data, error } = await client.from("tasks")
        .select("id,project_id,title,description,content,status,priority,owner_role,due_date,progress_percent,created_at,updated_at,metadata")
        .eq("tenant_id", tenantId).in("project_id", ids).order("created_at").order("id").range(offset, offset + 249);
      if (error) throw error;
      tasks.push(...((data || []) as StepRow[]));
      if (!data || data.length < 250) break;
    }
  }
  return { client, projects, tasks };
}

export type ProjectStepView = {
  id: string;
  title: string;
  status: string;
  ownerRole: string | null;
  agent: string;
  dueDate: string | null;
  overdue: boolean;
  spend: boolean;
  realWorld: boolean;
  progress: number;
  duplicateOf: string | null;
  output: string | null;
  outputBy: string | null;
  outputAt: string | null;
  /** Honest execution state (PLAN_READY = prepared, waiting on the Chairman's own act). */
  state: TaskExecutionState;
  /** The Chairman category of this step, or null: the owner executes and closes it with evidence. */
  requiresChairman: ChairmanCategory | null;
  /** Set when the step is prepared and waits on the Chairman for that category only. */
  awaitingChairman: ChairmanCategory | null;
  /** Who the step waits on now, in words (owner-facing). */
  waitingOn: string;
  /** The employee's execution evidence, when the step was closed by its owner. */
  evidence: { by: string; at: string | null; doneOn: string | null; summary: string; links: string[]; files: string[]; notes: string | null; closedStep: boolean } | null;
  reviewedBy: string | null;
  /** What the step is and how its completion is judged (set by the master bridge from the project's own plan). */
  description: string | null;
  acceptanceCriteria: string[];
  /** An event-based due date: the date is null until the event fixes it (see DueRule). */
  dueRule: DueRule | null;
  /** Every Chairman act the step needs, in order (requiresChairman is the first still open). */
  chairmanActs: ChairmanCategory[];
  /** The latest progress note (bridge action: progress). */
  lastProgressNote: { at: string; by: string; note: string; progress: number } | null;
  /** The message prepared for an external send, shown to the Chairman with his approval. */
  preparedMessage: string | null;
  heldBy: string | null;
  heldAt: string | null;
  holdNote: string | null;
  approvalId: string | null;
  escalatedOn: string | null;
  escalations: number;
  updatedAt: string | null;
};

function stepView(task: StepRow, today: string): ProjectStepView {
  const metadata = meta(task);
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    ownerRole: task.owner_role || null,
    agent: stepAgent(task),
    dueDate: task.due_date ? String(task.due_date).slice(0, 10) : null,
    overdue: isOverdueStep(task, today),
    spend: isSpendStep(task),
    realWorld: isRealWorldTask(task),
    progress: Number(task.progress_percent || 0),
    duplicateOf: typeof metadata.duplicateOf === "string" ? metadata.duplicateOf : null,
    output: typeof metadata.output === "string" ? metadata.output : null,
    outputBy: typeof metadata.outputBy === "string" ? metadata.outputBy : null,
    outputAt: typeof metadata.outputAt === "string" ? metadata.outputAt : null,
    state: taskExecutionState(task),
    heldBy: typeof metadata.heldBy === "string" ? metadata.heldBy : null,
    heldAt: typeof metadata.heldAt === "string" ? metadata.heldAt : null,
    holdNote: typeof metadata.holdNote === "string" ? metadata.holdNote : null,
    approvalId: typeof metadata.approvalId === "string" ? metadata.approvalId : null,
    escalatedOn: typeof metadata.escalatedOn === "string" ? metadata.escalatedOn : null,
    escalations: Number(metadata.escalations || 0),
    updatedAt: task.updated_at || null,
    requiresChairman: chairmanCategory(task),
    awaitingChairman: awaitingChairman(task),
    waitingOn: stepWaitingOn(task),
    evidence: stepEvidence(task),
    reviewedBy: typeof metadata.reviewedBy === "string" ? metadata.reviewedBy : null,
    description: String(task.description || task.content || "").trim() || null,
    acceptanceCriteria: Array.isArray(metadata.acceptanceCriteria) ? metadata.acceptanceCriteria.map(String).slice(0, 20) : [],
    dueRule: readDueRule(task),
    chairmanActs: Array.isArray(metadata.chairmanActs) ? metadata.chairmanActs.map(String).filter((v): v is ChairmanCategory => ["spend", "external_send", "legal_signature"].includes(v)) : [],
    lastProgressNote: lastProgressNote(task),
    preparedMessage: typeof metadata.preparedMessage === "string" ? metadata.preparedMessage : null,
  };
}

/**
 * An event-based due date (Sultan, 5/12): e.g. "the Chairman approves the
 * factory send, then the factory replies, then +5 working days". The step's
 * due_date stays null until the reply fixes it, and every stage is visible:
 * - awaiting_send_approval: the prepared message waits in the Chairman's «يحتاج إجراء منك»;
 * - awaiting_reply: the send is approved; the stuck queue shows the wait and its age;
 * - dated: the reply came; due_date = reply date + N working days (Sun–Thu, Riyadh);
 * - pending_decision: the rule is recorded but a company decision blocks the first event.
 */
export type DueRule = {
  kind: "event";
  text: string;
  stage: "awaiting_send_approval" | "awaiting_reply" | "dated" | "pending_decision";
  workingDaysAfterReply: number;
  decisionNote?: string | null;
  sendApprovedAt?: string | null;
  sendApprovedBy?: string | null;
  replyReceivedOn?: string | null;
  setBy?: string;
  setAt?: string;
};

export function readDueRule(task: Pick<StepRow, "metadata">): DueRule | null {
  const raw = meta(task).dueRule;
  if (!raw || typeof raw !== "object") return null;
  const rule = raw as Record<string, unknown>;
  if (rule.kind !== "event") return null;
  const stage = String(rule.stage || "");
  return {
    kind: "event",
    text: String(rule.text || ""),
    stage: (["awaiting_send_approval", "awaiting_reply", "dated", "pending_decision"].includes(stage) ? stage : "awaiting_send_approval") as DueRule["stage"],
    workingDaysAfterReply: Number(rule.workingDaysAfterReply || 5),
    decisionNote: typeof rule.decisionNote === "string" ? rule.decisionNote : null,
    sendApprovedAt: typeof rule.sendApprovedAt === "string" ? rule.sendApprovedAt : null,
    sendApprovedBy: typeof rule.sendApprovedBy === "string" ? rule.sendApprovedBy : null,
    replyReceivedOn: typeof rule.replyReceivedOn === "string" ? rule.replyReceivedOn : null,
    setBy: typeof rule.setBy === "string" ? rule.setBy : undefined,
    setAt: typeof rule.setAt === "string" ? rule.setAt : undefined,
  };
}

function lastProgressNote(task: StepRow): ProjectStepView["lastProgressNote"] {
  const notes = meta(task).progressNotes;
  if (!Array.isArray(notes) || !notes.length) return null;
  const last = notes[notes.length - 1] as Record<string, unknown>;
  return { at: String(last.at || ""), by: String(last.by || ""), note: String(last.note || ""), progress: Number(last.progress || 0) };
}

/**
 * The evidence stored on a step, whether it closed the step (employee
 * execution) or prepared it for the Chairman's act (REVIEW + awaitingChairman).
 */
export function stepEvidence(task: Pick<StepRow, "metadata" | "status">): ProjectStepView["evidence"] {
  const metadata = meta(task);
  const raw = (metadata.evidence && typeof metadata.evidence === "object" ? metadata.evidence : null) as Record<string, unknown> | null;
  const list = (value: unknown) => (Array.isArray(value) ? value.map(String).slice(0, 40) : []);
  if (raw && typeof raw.summary === "string") {
    return {
      by: String(raw.by || metadata.executedBy || metadata.preparedBy || ""),
      at: typeof raw.at === "string" ? raw.at : null,
      doneOn: typeof raw.doneOn === "string" ? raw.doneOn : null,
      summary: raw.summary,
      links: list(raw.links),
      files: list(raw.files),
      notes: typeof raw.notes === "string" ? raw.notes : null,
      closedStep: isEmployeeExecuted(task as StepRow),
    };
  }
  if (!isEmployeeExecuted(task as StepRow)) return null;
  return {
    by: String(metadata.executedBy), at: typeof metadata.executedAt === "string" ? metadata.executedAt : null,
    doneOn: typeof metadata.evidenceDoneOn === "string" ? metadata.evidenceDoneOn : null, summary: String(metadata.evidenceNote),
    links: [], files: [], notes: null, closedStep: true,
  };
}

/** Who a step waits on now: its owner, the reviewer, or the Chairman (his three categories only). */
export function stepWaitingOn(task: StepRow): string {
  const status = String(task.status).toUpperCase();
  const owner = agentName(stepAgent(task));
  if (status === "DONE" || status === "ARCHIVED") return "منجزة";
  if (status === "ON_HOLD") return meta(task).heldBy ? `موقوفة بقرار ${agentName(String(meta(task).heldBy))}` : "موقوفة";
  if (status === "WAITING_FUNDING") return "بانتظار قرار الصرف (سلسلة الصرف)";
  const rule = readDueRule(task);
  if (rule?.stage === "awaiting_reply") return `بانتظار رد الطرف الخارجي (اعتُمد الإرسال ${rule.sendApprovedAt ? arDate(rule.sendApprovedAt.slice(0, 10)) : ""})؛ الموعد = تاريخ الرد + ${rule.workingDaysAfterReply} أيام عمل`;
  if (rule?.stage === "pending_decision") return `موعد مرتبط بحدث، والحدث الأول معلّق بقرار: ${rule.decisionNote || rule.text}`;
  const waiting = awaitingChairman(task);
  if (waiting === "external_send") return `جاهزة: الإرسال الخارجي ينتظر موافقة رئيس المجلس (أعدّه ${owner})`;
  if (waiting === "legal_signature") return `جاهزة: تنتظر توقيع رئيس المجلس أو المعاملة الرسمية (أعدّها ${owner})`;
  if (waiting === "spend") return "جاهزة: تنتظر قرار الصرف من رئيس المجلس";
  if (status === "REVIEW") return `بانتظار مراجعة قائد المشروع أو سلطان (سلّمها ${owner})`;
  return `بانتظار تنفيذ ${owner}`;
}

/** Every project with its steps, plus what is stuck; read-only. */
export async function projectStepsReport(tenantId = getTenantId(), options: { includeOutputs?: boolean; projectId?: string } = {}) {
  const today = riyadhToday();
  const { projects, tasks } = await loadSteps(tenantId, options.projectId ? [options.projectId] : undefined);
  const byProject = new Map<string, StepRow[]>();
  for (const task of tasks) {
    const key = String(task.project_id || "");
    byProject.set(key, [...(byProject.get(key) || []), task]);
  }
  const ownerDecisions = await loadOwnerDecisions(tenantId);
  const rows = projects.map((project) => {
    const projectTasks = byProject.get(String(project.id)) || [];
    const decision = Number(project.approved_budget || 0) > 0 ? ownerDecisionForProject({ id: project.id, approved_budget: project.approved_budget, financial_snapshot: project.financial_snapshot }, ownerDecisions) : null;
    const budget = projectBudgetState(project, decision);
    const steps = projectTasks.map((task) => stepView(task, today));
    const live = steps.filter((step) => !step.duplicateOf);
    const open = live.filter((step) => OPEN.has(step.status.toUpperCase()));
    return {
      id: String(project.id),
      number: (project.project_number as number | null) ?? null,
      name: String(project.name || ""),
      status: String(project.status || ""),
      approvalStatus: (project.approval_status as string | null) ?? null,
      budget,
      budgetSAR: Number(project.budget || 0) || null,
      /** The owner's recorded decision behind an approved budget (id, who, when, amount); null when there is none. */
      decision,
      /** The id of the owner decision stored on the project row (set by the database when a budget is approved); null when none. */
      ownerDecisionId: (typeof project.owner_decision_id === "string" && project.owner_decision_id ? project.owner_decision_id : null) ?? decision?.id ?? null,
      /** A project cancelled by the owner's order is a read-only archive (the note and decision id are stored on the project row). */
      // The archive label is the one the closing order wrote (5/12 cancel or the 6/12 close-all), not a fixed text.
      archive: String(project.status || "").toUpperCase() === "CANCELLED" ? { readOnly: true, note: (project.cancel_note as string | null) || CANCELLED_PROJECT_NOTE, decisionId: (project.cancel_decision_id as string | null) || CANCELLED_DECISION_ID } : null,
      approvedBudgetSAR: budget.approvedSAR,
      storedApprovedBudgetSAR: Number(project.approved_budget || 0) || 0,
      /** The same honest progress number the projects board shows. */
      progress: summarizeExecutionHonesty(projectTasks.filter((task) => !isDuplicateStep(task))).honestProgress,
      counts: {
        total: live.length,
        open: open.length,
        stuck: live.filter((step) => STUCK.has(step.status.toUpperCase())).length,
        overdue: live.filter((step) => step.overdue).length,
        done: live.filter((step) => ["DONE", "ARCHIVED"].includes(step.status.toUpperCase())).length,
        review: live.filter((step) => step.status.toUpperCase() === "REVIEW").length,
        cancelled: live.filter((step) => step.status.toUpperCase() === "CANCELLED").length,
        duplicates: steps.length - live.length,
      },
      steps: options.includeOutputs ? steps : steps.map((step) => ({ ...step, output: step.output ? `${step.output.slice(0, 280)}${step.output.length > 280 ? "…" : ""}` : null })),
    };
  });
  return {
    generatedAt: new Date().toISOString(),
    totals: {
      projects: rows.length,
      openSteps: rows.reduce((sum, row) => sum + row.counts.open, 0),
      stuckSteps: rows.reduce((sum, row) => sum + row.counts.stuck, 0),
      overdueSteps: rows.reduce((sum, row) => sum + row.counts.overdue, 0),
      stuckProjects: rows.filter((row) => row.counts.stuck > 0 || row.counts.overdue > 0).map((row) => ({ id: row.id, number: row.number, name: row.name.slice(0, 120), stuck: row.counts.stuck, overdue: row.counts.overdue })),
    },
    projects: rows,
  };
}

/**
 * One project in full for the master bridge: its stored row (request,
 * source, dates) and each step's description, acceptance criteria and
 * metadata, without the long deliverable texts.
 */
export async function projectDetail(projectId: string, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const { data: project, error } = await client.from("projects").select("*").eq("id", projectId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  if (!project) throw new Error("المشروع غير موجود.");
  const { data: rows, error: rowsError } = await client.from("tasks").select("*").eq("tenant_id", tenantId).eq("project_id", projectId).order("created_at").order("id");
  if (rowsError) throw rowsError;
  const trim = (value: unknown, max = 4000) => (typeof value === "string" && value.length > max ? `${value.slice(0, max)}…` : value);
  const strip = (metadata: unknown) => {
    const m = { ...((metadata && typeof metadata === "object" ? metadata : {}) as Record<string, unknown>) };
    for (const key of ["output", "outputHistory", "preparedMessage"]) if (typeof m[key] === "string") m[key] = trim(m[key], 600);
    return m;
  };
  const shapedProject = Object.fromEntries(Object.entries(project as Record<string, unknown>).map(([key, value]) => [key, key === "metadata" ? value : trim(value)]));
  const ownerDecision = Number((project as Record<string, unknown>).approved_budget || 0) > 0
    ? ownerDecisionForProject({ id: projectId, approved_budget: (project as Record<string, unknown>).approved_budget, financial_snapshot: (project as Record<string, unknown>).financial_snapshot }, await loadOwnerDecisions(tenantId))
    : null;
  const storedDecisionId = (project as Record<string, unknown>).owner_decision_id;
  return {
    project: shapedProject,
    /** The owner's recorded decision behind the approved budget; null when the approved budget is 0. */
    decision: ownerDecision,
    ownerDecisionId: (typeof storedDecisionId === "string" && storedDecisionId ? storedDecisionId : null) ?? ownerDecision?.id ?? null,
    steps: ((rows || []) as Array<Record<string, unknown>>).map((row) => ({ ...Object.fromEntries(Object.entries(row).map(([key, value]) => [key, key === "metadata" ? strip(value) : trim(value)])) })),
  };
}

/** Steps an employee owns and can work on now. */
export async function stepsForAgent(agentId: string, tenantId = getTenantId()) {
  const report = await projectStepsReport(tenantId);
  return report.projects.flatMap((project) => project.steps
    .filter((step) => !step.duplicateOf && step.agent === agentId && OPEN.has(step.status.toUpperCase()))
    .map((step) => ({ ...step, projectId: project.id, projectNumber: project.number, projectName: project.name.slice(0, 140) })));
}

type Notify = (agentId: string, body: string) => Promise<void>;

/**
 * Applies the sweep: releases no-spend steps to their owners, moves spend steps
 * to WAITING_FUNDING, merges duplicates, reactivates a project whose only
 * obstacle was a blanket rejection, and escalates overdue steps to Sultan once
 * per day per step.
 */
export async function sweepProjectSteps(options: { tenantId?: string; projectId?: string; notify?: Notify; actor?: string; reactivate?: boolean } = {}) {
  const tenantId = options.tenantId || getTenantId();
  const { client, projects, tasks } = await loadSteps(tenantId, options.projectId ? [options.projectId] : undefined);
  const summary = { released: 0, toFunding: 0, duplicates: 0, escalated: 0, reactivated: [] as string[], projects: projects.length };
  if (!client) return summary;
  const now = new Date().toISOString();
  const today = riyadhToday();
  const actor = options.actor || "project-sweep";
  const byId = new Map(tasks.map((task) => [task.id, task]));

  for (const project of projects) {
    const projectTasks = tasks.filter((task) => task.project_id === project.id);
    if (!projectTasks.length) continue;
    const status = String(project.status || "").toUpperCase();
    // Closed projects are left alone unless explicitly reactivated.
    if (["CANCELLED", "ARCHIVED", "CLOSED", "COMPLETED"].includes(status) && !options.reactivate) continue;
    // A project cancelled by the owner's order is an archive: even an explicit reactivate leaves it alone.
    if (status === "CANCELLED") continue;
    // The scheduled sweep (no projectId) leaves projects rejected before this
    // rule alone; they are reactivated one by one (bridge "reactivate"). A
    // decision taken from now on runs the sweep for its own project.
    if (status === "REJECTED" && !options.projectId && !options.reactivate) continue;
    const plan = planStepSweep(projectTasks, today);

    for (const pair of plan.duplicates) {
      const drop = byId.get(pair.dropId)!;
      const keep = byId.get(pair.keepId)!;
      const keepMeta = meta(keep);
      const merged = Array.isArray(keepMeta.mergedFrom) ? keepMeta.mergedFrom : [];
      await client.from("tasks").update({
        status: "ARCHIVED",
        metadata: { ...meta(drop), duplicateOf: keep.id, duplicateMergedAt: now, duplicateMergedBy: actor, statusBeforeMerge: drop.status },
        updated_at: now,
      }).eq("id", drop.id).eq("tenant_id", tenantId);
      await client.from("tasks").update({
        metadata: { ...keepMeta, mergedFrom: [...merged, { id: drop.id, title: drop.title, ownerRole: drop.owner_role || null, detail: String(drop.description || drop.content || "").slice(0, 600) }] },
        updated_at: now,
      }).eq("id", keep.id).eq("tenant_id", tenantId);
      keep.metadata = { ...keepMeta, mergedFrom: [...merged, { id: drop.id }] };
      summary.duplicates += 1;
    }

    for (const item of plan.release) {
      const task = byId.get(item.id)!;
      await client.from("tasks").update({
        status: "TODO",
        metadata: { ...meta(task), assignedAgent: item.agent, releasedAt: now, releasedBy: actor, releaseReason: "خطوة بلا صرف: لا تحتاج اعتماداً وتُسند لمالكها مباشرة." },
        updated_at: now,
      }).eq("id", item.id).eq("tenant_id", tenantId).eq("status", "BLOCKED");
      summary.released += 1;
      if (options.notify) await options.notify(item.agent, `خطوة مسندة إليك في مشروع #${project.project_number ?? "؟"}: «${item.title}». نفّذها وسلّم المخرج عبر الجسر (kind: step, action: deliver).`).catch(() => undefined);
    }

    for (const item of plan.toFunding) {
      const task = byId.get(item.id)!;
      await client.from("tasks").update({ status: "WAITING_FUNDING", metadata: { ...meta(task), requiresFunding: true }, updated_at: now })
        .eq("id", item.id).eq("tenant_id", tenantId).eq("status", "BLOCKED");
      summary.toFunding += 1;
    }

    // A project rejected as a whole, or left pending, while it still has work
    // that needs no money is active: the rejection stops the spend, not the study.
    if ((plan.release.length || options.reactivate) && ["REJECTED", "PENDING_APPROVAL", "EXECUTION_ATTENTION", ""].includes(status)) {
      await client.from("projects").update({ status: "ACTIVE", updated_at: now }).eq("id", project.id).eq("tenant_id", tenantId);
      summary.reactivated.push(String(project.id));
    }

    // An event-based due date waiting on an external reply is never silent:
    // the owner is reminded daily from day 3, Sultan from day 7.
    for (const task of projectTasks) {
      const rule = readDueRule(task);
      if (!rule || rule.stage !== "awaiting_reply" || !rule.sendApprovedAt || !isOpenStep(task)) continue;
      const metadata = meta(task);
      if (String(metadata.escalatedOn || "") === today) continue;
      const age = daysBetween(riyadhToday(new Date(rule.sendApprovedAt)), today);
      if (age < 3) continue;
      await client.from("tasks").update({ metadata: { ...metadata, escalatedOn: today, replyWaitDays: age }, updated_at: now }).eq("id", task.id).eq("tenant_id", tenantId);
      const agent = stepAgent(task);
      if (options.notify) {
        await options.notify(agent, `خطوتك «${task.title}» تنتظر رد الطرف الخارجي منذ ${age} يوم. تابع الرد، وعند وصوله سجّله: POST /api/bridge/agents/${agent}/steps {"action":"external_reply","taskId":"${task.id}","receivedOn":"YYYY-MM-DD","summary":"…"}`).catch(() => undefined);
        if (age >= 7) await options.notify("sultan", `خطوة «${task.title}» في مشروع #${project.project_number ?? "؟"} لدى ${agentName(agent)} تنتظر رداً خارجياً منذ ${age} يوم بعد اعتماد الإرسال.`).catch(() => undefined);
      }
      summary.escalated += 1;
    }

    for (const item of plan.overdue) {
      const task = byId.get(item.id)!;
      const metadata = meta(task);
      if (String(metadata.escalatedOn || "") === today) continue;
      await client.from("tasks").update({ metadata: { ...metadata, escalatedOn: today, escalatedTo: "sultan", escalations: Number(metadata.escalations || 0) + 1 }, updated_at: now })
        .eq("id", item.id).eq("tenant_id", tenantId);
      summary.escalated += 1;
      if (options.notify) {
        await options.notify("sultan", `تصعيد تأخر: خطوة «${item.title}» في مشروع #${project.project_number ?? "؟"} لدى ${agentName(item.agent)} تجاوزت موعدها (${arDate(item.dueDate)}). تابعها معه حتى تُنفَّذ.`).catch(() => undefined);
        // The owner is pushed too: the step is theirs to execute (owner-execution policy 5/12).
        if (item.agent !== "sultan") await options.notify(item.agent, ownerReminder(task, Number(project.project_number) || null, `تجاوزت موعدها (${arDate(item.dueDate)}) وصُعّدت لسلطان`)).catch(() => undefined);
      }
    }
  }
  return summary;
}

/** The bridge payload an employee uses to close a real-world step with evidence. */
export const COMPLETE_STEP_PAYLOAD = {
  action: "complete",
  taskId: "<task id>",
  evidence: {
    summary: "ما الذي نُفّذ فعلاً (20 حرفاً على الأقل)",
    doneOn: "YYYY-MM-DD",
    links: ["https://… رابط يثبت التنفيذ"],
    files: ["/workspace/… أو اسم ملف مرفق"],
    notes: "ملاحظات اختيارية",
  },
} as const;

function ownerReminder(task: StepRow, projectNumber: number | null, why: string) {
  const category = chairmanCategory(task);
  const tail = category
    ? ` هذه الخطوة فيها ${chairmanCategoryLabels[category]}: جهّزها كاملة ثم أرسل complete بالدليل، فتنتظر رئيس المجلس لهذا الإجراء فقط.`
    : " نفّذها بنفسك وأغلقها بالدليل؛ لا تنتظر رئيس المجلس.";
  return `خطوتك «${task.title}» في مشروع #${projectNumber ?? "؟"} ${why}.${tail} POST /api/bridge/agents/${stepAgent(task)}/steps ${JSON.stringify({ ...COMPLETE_STEP_PAYLOAD, taskId: task.id })}`.slice(0, 1400);
}

const deliverSchemaLimits = { output: 60_000 };

/** Progress a handed-in internal step shows while it waits for approval. */
export const INTERNAL_REVIEW_PROGRESS = 90;

export type StepStatusRequest = { status?: string | null; progress?: number | null; ignoredFields?: string[] };

/**
 * What a submit asked for against what was applied, in words the employee
 * reads back. A submit never closes a step and never sets progress itself: it
 * hands the work in (REVIEW), and the project lead or Sultan approves it
 * (approveStep). Nothing the employee sent is dropped without saying so.
 */
export function explainSubmit(requested: StepStatusRequest, applied: { status: string; progress: number; realWorld: boolean }) {
  const asked = String(requested.status || "").trim();
  const askedProgress = typeof requested.progress === "number" && Number.isFinite(requested.progress) ? requested.progress : null;
  const ignored: string[] = [...(requested.ignoredFields || [])];
  const statusMatches = !asked || normalizeStatus(asked) === applied.status;
  const progressMatches = askedProgress === null || askedProgress === applied.progress;
  if (!statusMatches) ignored.push(`status=${asked}`);
  if (!progressMatches) ignored.push(`progress=${askedProgress}`);
  const why = applied.status === "REVIEW"
    ? applied.realWorld
      ? `خطوة تنفيذ فعلي: سُلّم المخرج وصارت «مراجعة» ${applied.progress}%. نفّذها بنفسك ثم أغلقها بالدليل (action: complete)، ورئيس المجلس لا يُنتظر إلا للصرف أو الإرسال الخارجي باسمه أو التوقيع القانوني.`
      : `سُلّم المخرج وصارت الخطوة «مراجعة» ${applied.progress}%. الإغلاق (منجز 100%) يتم فقط باعتماد قائد المشروع أو سلطان (action: approve).`
    : applied.status === "IN_PROGRESS"
      ? `حُفظت مسودة تقدّم؛ الخطوة «قيد التنفيذ» ${applied.progress}%.`
      : `الحالة ${applied.status} ${applied.progress}%.`;
  return {
    requested: { status: asked || null, progress: askedProgress },
    applied: { status: applied.status, progress: applied.progress },
    statusUnchangedAsRequested: !(statusMatches && progressMatches),
    ignored,
    message: ignored.length ? `لم يُطبَّق ما طلبته (${ignored.join("، ")}). ${why}` : why,
  };
}

function normalizeStatus(value: string) {
  const v = value.trim().toLowerCase();
  if (["done", "completed", "complete", "منجز", "مكتمل", "اكتمل", "تم"].includes(v)) return "DONE";
  if (["review", "مراجعة"].includes(v)) return "REVIEW";
  if (["in_progress", "progress", "قيد التنفيذ"].includes(v)) return "IN_PROGRESS";
  return value.trim().toUpperCase();
}

/**
 * An employee hands in a step's deliverable. The step moves to REVIEW
 * (internal work at 90%, real-world work at the 60% cap); only the project
 * lead or Sultan closes it (approveStep). A progress draft keeps it IN_PROGRESS.
 */
export async function deliverStep(agentId: string, input: { taskId: string; output: string; sources?: string[]; master?: boolean; progressOnly?: boolean; requested?: StepStatusRequest }, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("تسليم الخطوات يتطلب قاعدة البيانات.");
  const output = String(input.output || "").trim();
  if (output.length < 40) throw new Error("المخرج قصير جداً؛ سلّم العمل نفسه لا وصفه.");
  if (output.length > deliverSchemaLimits.output) throw new Error("المخرج أطول من الحد المسموح.");
  const { data, error } = await client.from("tasks").select("id,project_id,title,status,owner_role,progress_percent,metadata").eq("id", input.taskId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("الخطوة غير موجودة.");
  if (String((data as { status?: unknown }).status).toUpperCase() === "CANCELLED") throw new Error(CANCELLED_STEP_MESSAGE);
  const task = data as StepRow;
  const owner = stepAgent(task);
  if (owner !== agentId && !input.master) throw new Error("هذه الخطوة ليست مسندة إليك.");
  if (isDuplicateStep(task)) throw new Error("هذه الخطوة مدموجة في خطوة أخرى.");
  const status = String(task.status).toUpperCase();
  if (status === "ON_HOLD" && meta(task).heldBy) throw new Error(`الخطوة موقوفة بقرار ${agentName(String(meta(task).heldBy))}: ${String(meta(task).holdNote || "")}`);
  if (status === "WAITING_FUNDING" || status === "ON_HOLD") throw new Error("خطوة صرف: لا تُنفَّذ قبل قرار رئيس مجلس الإدارة.");
  const metadata = meta(task);
  const now = new Date().toISOString();
  const realWorld = isRealWorldTask(task);
  const history = Array.isArray(metadata.outputHistory) ? metadata.outputHistory.slice(-4) : [];
  const nextMeta: Record<string, unknown> = {
    ...metadata,
    assignedAgent: owner,
    output,
    outputBy: agentId,
    outputAt: now,
    outputSources: (input.sources || []).slice(0, 40),
    outputHistory: typeof metadata.output === "string" ? [...history, { at: metadata.outputAt, by: metadata.outputBy, length: String(metadata.output).length }] : history,
  };
  let nextStatus: string;
  let progress: number;
  if (input.progressOnly) {
    nextStatus = "IN_PROGRESS";
    progress = Math.max(Number(task.progress_percent || 0), 30);
  } else {
    nextStatus = "REVIEW";
    progress = realWorld ? REAL_WORLD_AGENT_PROGRESS_CAP : INTERNAL_REVIEW_PROGRESS;
    nextMeta.awaitingApproval = true;
    nextMeta.submittedAt = now;
    nextMeta.agentCompletedAt = now;
    delete nextMeta.readyForOwner;
    delete nextMeta.approvedBy;
    delete nextMeta.approvedAt;
  }
  const { error: updateError } = await client.from("tasks").update({
    status: nextStatus,
    progress_percent: progress,
    metadata: nextMeta,
    updated_at: now,
  }).eq("id", task.id).eq("tenant_id", tenantId);
  if (updateError) throw updateError;
  const previous = { status, progress: Number(task.progress_percent || 0) };
  return {
    taskId: task.id, projectId: task.project_id, title: task.title, status: nextStatus, progress, realWorld, previous,
    ...explainSubmit(input.requested || {}, { status: nextStatus, progress, realWorld }),
  };
}

/** Who may close a project's steps: Sultan always, and the project's lead if one is set. */
export function stepApprovers(project: Record<string, unknown> | null | undefined) {
  const metadata = (project?.metadata && typeof project.metadata === "object" ? project.metadata : {}) as Record<string, unknown>;
  const lead = String(project?.lead_agent || metadata.leadAgent || metadata.lead_agent || "").trim();
  return new Set(["sultan", ...(lead ? [lead] : [])]);
}

/**
 * The project lead or Sultan approves a handed-in step (DONE 100%) or sends it
 * back with a note (IN_PROGRESS). Audited in the step's metadata; the caller
 * writes the work event. A real-world step cannot be closed this way: the
 * database requires the Chairman's confirmation with proof, so the approval is
 * recorded and the step waits for him (the Chairman remains oversight).
 */
export async function approveStep(approverId: string, input: { taskId: string; decision: "approve" | "reject"; note: string }, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const note = String(input.note || "").trim();
  if (note.length < (input.decision === "reject" ? 10 : 5)) throw new Error(input.decision === "reject" ? "سبب الإرجاع مطلوب (10 أحرف على الأقل)." : "ملاحظة الاعتماد مطلوبة.");
  const { data, error } = await client.from("tasks").select("id,project_id,title,status,owner_role,progress_percent,metadata").eq("id", input.taskId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("الخطوة غير موجودة.");
  if (String((data as { status?: unknown }).status).toUpperCase() === "CANCELLED") throw new Error(CANCELLED_STEP_MESSAGE);
  const task = data as StepRow;
  if (isDuplicateStep(task)) throw new Error("هذه الخطوة مدموجة في خطوة أخرى.");
  const { data: project } = task.project_id
    ? await client.from("projects").select("*").eq("id", task.project_id).eq("tenant_id", tenantId).maybeSingle()
    : { data: null };
  const approvers = stepApprovers(project as Record<string, unknown> | null);
  if (!approvers.has(approverId)) throw new Error(`اعتماد الخطوات لقائد المشروع أو سلطان فقط (المسموح: ${[...approvers].map(agentName).join("، ")}).`);
  const owner = stepAgent(task);
  if (owner === approverId && approverId !== "sultan") throw new Error("لا يعتمد الموظف خطوته بنفسه.");
  const status = String(task.status).toUpperCase();
  if (status === "WAITING_FUNDING" || status === "ON_HOLD") throw new Error("خطوة صرف: قرارها في سلسلة الصرف لا هنا.");
  const metadata = meta(task);
  if (input.decision === "approve" && typeof metadata.output !== "string") throw new Error("لا مخرج مسلَّم لهذه الخطوة بعد.");
  const now = new Date().toISOString();
  const realWorld = isRealWorldTask(task);
  const review = { at: now, by: approverId, decision: input.decision, note: note.slice(0, 1000), from: { status, progress: Number(task.progress_percent || 0) } };
  const reviews = [...(Array.isArray(metadata.reviews) ? metadata.reviews.slice(-9) : []), review];
  let nextStatus: string;
  let progress: number;
  let message: string;
  const nextMeta: Record<string, unknown> = { ...metadata, reviews, awaitingApproval: false };
  if (input.decision === "reject") {
    nextStatus = "IN_PROGRESS";
    progress = Math.min(Number(task.progress_percent || 0), 50);
    nextMeta.returnedBy = approverId;
    nextMeta.returnedAt = now;
    nextMeta.returnNote = review.note;
    delete nextMeta.approvedBy;
    delete nextMeta.approvedAt;
    // A reopened step needs fresh evidence before it closes again.
    for (const key of ["executedBy", "executedAt", "evidenceNote", "evidenceDoneOn", "awaitingChairman", "readyForOwner", "reviewPending"]) delete nextMeta[key];
    message = `أُرجعت الخطوة إلى «قيد التنفيذ» ${progress}% بملاحظة ${agentName(approverId)}.`;
  } else if (realWorld && status === "DONE" && (isOwnerConfirmed(task) || isEmployeeExecuted(task))) {
    // Review after the fact: the step stays closed, the review is recorded.
    nextStatus = "DONE";
    progress = 100;
    nextMeta.reviewedBy = approverId;
    nextMeta.reviewedAt = now;
    nextMeta.reviewNote = review.note;
    nextMeta.reviewPending = false;
    message = `راجع ${agentName(approverId)} التنفيذ وأقرّه؛ الخطوة منجزة.`;
  } else if (realWorld && !isOwnerConfirmed(task)) {
    const category = chairmanCategory(task);
    nextStatus = "REVIEW";
    progress = REAL_WORLD_AGENT_PROGRESS_CAP;
    nextMeta.leadApprovedBy = approverId;
    nextMeta.leadApprovedAt = now;
    if (category) {
      nextMeta.awaitingChairman = category;
      nextMeta.requiresChairman = category;
      nextMeta.readyForOwner = true;
      message = `سُجّل اعتماد ${agentName(approverId)}. الخطوة جاهزة وتنتظر رئيس المجلس لـ«${chairmanActionLabels[category]}» فقط.`;
    } else {
      delete nextMeta.readyForOwner;
      message = `سُجّل اعتماد ${agentName(approverId)} للمخرج. الخطوة تنفيذ فعلي: يغلقها ${agentName(owner)} بنفسه بدليل التنفيذ (action: complete).`;
    }
  } else {
    nextStatus = "DONE";
    progress = 100;
    nextMeta.approvedBy = approverId;
    nextMeta.approvedAt = now;
    nextMeta.approvalNote = review.note;
    message = `اعتمد ${agentName(approverId)} الخطوة: منجزة 100%.`;
  }
  const { error: updateError } = await client.from("tasks").update({
    status: nextStatus,
    progress_percent: progress,
    metadata: nextMeta,
    updated_at: now,
    ...(nextStatus === "DONE" ? { completed_at: now } : {}),
  }).eq("id", task.id).eq("tenant_id", tenantId);
  if (updateError) throw updateError;
  return { taskId: task.id, projectId: task.project_id, title: task.title, owner, approver: approverId, decision: input.decision, previous: review.from, status: nextStatus, progress, realWorld, message };
}

export type EvidenceInput = { summary: string; doneOn: string; links?: string[]; files?: string[]; notes?: string };

/** Pure checks on an employee's evidence; returns the problems in words. */
export function evidenceProblems(evidence: Partial<EvidenceInput> | null | undefined, today = riyadhToday()): string[] {
  const problems: string[] = [];
  const summary = String(evidence?.summary || "").trim();
  if (summary.length < 20) problems.push("evidence.summary: اكتب ما نُفّذ فعلاً (20 حرفاً على الأقل)");
  const doneOn = String(evidence?.doneOn || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(doneOn)) problems.push("evidence.doneOn: تاريخ التنفيذ بصيغة YYYY-MM-DD");
  else if (doneOn > today) problems.push("evidence.doneOn: لا يكون تاريخ التنفيذ في المستقبل");
  const links = (evidence?.links || []).map((v) => String(v).trim()).filter(Boolean);
  const files = (evidence?.files || []).map((v) => String(v).trim()).filter(Boolean);
  const notes = String(evidence?.notes || "").trim();
  if (!links.length && !files.length && notes.length < 10) problems.push("evidence.links / evidence.files / evidence.notes: أرفق دليلاً واحداً على الأقل (رابط أو ملف أو ملاحظة 10 أحرف)");
  return problems;
}

/**
 * Owner-execution policy (5/12): the step's own employee closes a real-world
 * step with evidence. A step outside the Chairman's three categories becomes
 * DONE at once and Sultan / the project lead review it after the fact (they
 * may reopen it with reject). A step in one of the categories (spend,
 * external send, legal signature) is recorded as prepared and waits on the
 * Chairman for that act only.
 */
export async function completeStep(agentId: string, input: { taskId: string; evidence: EvidenceInput; master?: boolean }, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const problems = evidenceProblems(input.evidence);
  if (problems.length) throw new Error(`الدليل ناقص: ${problems.join("؛ ")}.`);
  const { data, error } = await client.from("tasks").select("id,project_id,title,description,status,owner_role,progress_percent,metadata").eq("id", input.taskId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("الخطوة غير موجودة.");
  if (String((data as { status?: unknown }).status).toUpperCase() === "CANCELLED") throw new Error(CANCELLED_STEP_MESSAGE);
  const task = data as StepRow;
  const owner = stepAgent(task);
  if (owner !== agentId && !input.master) throw new Error("هذه الخطوة ليست مسندة إليك؛ يغلقها مسؤولها فقط.");
  if (isDuplicateStep(task)) throw new Error("هذه الخطوة مدموجة في خطوة أخرى.");
  const status = String(task.status).toUpperCase();
  if (status === "ON_HOLD") throw new Error(`الخطوة موقوفة${meta(task).heldBy ? ` بقرار ${agentName(String(meta(task).heldBy))}: ${String(meta(task).holdNote || "")}` : ""}.`);
  if (status === "WAITING_FUNDING") throw new Error("خطوة صرف: لا تُنفَّذ قبل قرار سلسلة الصرف.");
  if (status === "DONE" || status === "ARCHIVED") throw new Error("الخطوة مغلقة بالفعل.");
  if (!isRealWorldTask(task)) throw new Error("خطوة داخلية: سلّم مخرجها (action: deliver) ويعتمدها قائد المشروع أو سلطان.");
  const metadata = meta(task);
  const now = new Date().toISOString();
  const evidence = {
    summary: input.evidence.summary.trim().slice(0, 4000),
    doneOn: input.evidence.doneOn.trim(),
    links: (input.evidence.links || []).map((v) => String(v).trim()).filter(Boolean).slice(0, 40),
    files: (input.evidence.files || []).map((v) => String(v).trim()).filter(Boolean).slice(0, 40),
    notes: input.evidence.notes ? String(input.evidence.notes).trim().slice(0, 2000) : null,
    by: agentId,
    at: now,
  };
  const category = chairmanCategory(task);
  const base: Record<string, unknown> = {
    ...metadata,
    assignedAgent: owner,
    requiresChairman: category || "none",
    evidence,
    evidenceHistory: [...(Array.isArray(metadata.evidenceHistory) ? metadata.evidenceHistory.slice(-4) : []), { at: now, by: agentId, summary: evidence.summary.slice(0, 300) }],
    ...(typeof metadata.output === "string" ? {} : { output: evidence.summary, outputBy: agentId, outputAt: now, outputSources: [...evidence.links, ...evidence.files].slice(0, 40) }),
  };
  let nextStatus: string;
  let progress: number;
  let message: string;
  if (category) {
    nextStatus = "REVIEW";
    progress = REAL_WORLD_AGENT_PROGRESS_CAP;
    Object.assign(base, { awaitingChairman: category, readyForOwner: true, preparedBy: agentId, preparedAt: now, awaitingApproval: false });
    if (category === "external_send") base.preparedMessage = (evidence.notes || evidence.summary).slice(0, 4000);
    const rule = readDueRule(task);
    if (rule && category === "external_send" && rule.stage !== "pending_decision") base.dueRule = { ...rule, stage: "awaiting_send_approval" };
    message = `سُجّل ما نفّذته. بقي إجراء واحد لرئيس المجلس: «${chairmanActionLabels[category]}» (${chairmanCategoryLabels[category]})، ثم تُغلق الخطوة.`;
  } else {
    nextStatus = "DONE";
    progress = 100;
    Object.assign(base, { executedBy: agentId, executedAt: now, evidenceNote: evidence.summary, evidenceDoneOn: evidence.doneOn, reviewPending: true, awaitingApproval: false });
    delete base.readyForOwner;
    delete base.awaitingChairman;
    message = "أُغلقت الخطوة بدليلك: منجزة 100%. يراجعها سلطان أو قائد المشروع بعد الإنجاز وقد يعيد فتحها بملاحظة.";
  }
  const { error: updateError } = await client.from("tasks").update({
    status: nextStatus,
    progress_percent: progress,
    metadata: base,
    updated_at: now,
    ...(nextStatus === "DONE" ? { completed_at: now } : {}),
  }).eq("id", task.id).eq("tenant_id", tenantId);
  if (updateError) throw updateError;
  return { taskId: task.id, projectId: task.project_id, title: task.title, owner, previous: { status, progress: Number(task.progress_percent || 0) }, status: nextStatus, progress, requiresChairman: category, awaitingChairman: category, message };
}

export type ProgressInput = { taskId: string; note: string; progress?: number | null; output?: string | null; sources?: string[]; requestedStatus?: string | null; ignoredFields?: string[]; master?: boolean };

/** Highest progress a progress note may set: DONE (100) comes only from complete or an approval. */
export const PROGRESS_NOTE_MAX = 95;

/** Pure: what a progress note applies, and what it reads back as not applied. */
export function planProgress(current: { status: string; progress: number; awaitingChairman: boolean }, input: { progress?: number | null; requestedStatus?: string | null; ignoredFields?: string[] }) {
  const ignored = [...(input.ignoredFields || [])];
  const status = current.status.toUpperCase();
  const nextStatus = ["TODO", "OPEN", "BLOCKED"].includes(status) ? "IN_PROGRESS" : status;
  let progress = current.progress;
  const asked = typeof input.progress === "number" && Number.isFinite(input.progress) ? input.progress : null;
  if (asked !== null) {
    if (current.awaitingChairman) ignored.push(`progress=${asked} (الخطوة جاهزة وتنتظر إجراء رئيس المجلس)`);
    else {
      progress = Math.round(Math.min(Math.max(asked, 0), PROGRESS_NOTE_MAX));
      if (progress !== asked) ignored.push(`progress=${asked} (طُبّق ${progress}: الحد ${PROGRESS_NOTE_MAX}، والإغلاق عبر complete)`);
    }
  } else if (status !== nextStatus && progress < 10) progress = 10;
  const askedStatus = String(input.requestedStatus || "").trim();
  if (askedStatus && normalizeStatus(askedStatus) !== nextStatus) ignored.push(`status=${askedStatus} (التقدم لا يغيّر الحالة؛ الإغلاق عبر complete)`);
  return { status: nextStatus, progress, ignored };
}

/**
 * An employee records progress on their step: a note (output, or
 * evidence.summary / evidence.notes) and optionally a progress % within
 * 0–95. Never closes the step. What was not applied is read back.
 */
export async function progressStep(agentId: string, input: ProgressInput, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const note = String(input.note || "").trim();
  if (note.length < 10) throw new Error("ملاحظة التقدم مطلوبة (10 أحرف على الأقل) في output أو evidence.summary أو evidence.notes.");
  const { data, error } = await client.from("tasks").select("id,project_id,title,status,owner_role,progress_percent,metadata").eq("id", input.taskId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("الخطوة غير موجودة.");
  if (String((data as { status?: unknown }).status).toUpperCase() === "CANCELLED") throw new Error(CANCELLED_STEP_MESSAGE);
  const task = data as StepRow;
  const owner = stepAgent(task);
  if (owner !== agentId && !input.master) throw new Error("هذه الخطوة ليست مسندة إليك.");
  if (isDuplicateStep(task)) throw new Error("هذه الخطوة مدموجة في خطوة أخرى.");
  const status = String(task.status).toUpperCase();
  if (status === "ON_HOLD") throw new Error(`الخطوة موقوفة${meta(task).heldBy ? ` بقرار ${agentName(String(meta(task).heldBy))}` : ""}.`);
  if (status === "WAITING_FUNDING") throw new Error("خطوة صرف: لا تُنفَّذ قبل قرار سلسلة الصرف.");
  if (status === "DONE" || status === "ARCHIVED") throw new Error("الخطوة مغلقة؛ يعيد فتحها سلطان أو قائد المشروع (reject).");
  const metadata = meta(task);
  const plan = planProgress({ status, progress: Number(task.progress_percent || 0), awaitingChairman: Boolean(awaitingChairman(task)) }, input);
  const now = new Date().toISOString();
  const next: Record<string, unknown> = {
    ...metadata,
    assignedAgent: owner,
    progressNotes: [...(Array.isArray(metadata.progressNotes) ? metadata.progressNotes.slice(-9) : []), { at: now, by: agentId, note: note.slice(0, 2000), progress: plan.progress, sources: (input.sources || []).slice(0, 20) }],
  };
  const output = String(input.output || "").trim();
  if (output.length >= 40) {
    const history = Array.isArray(metadata.outputHistory) ? metadata.outputHistory.slice(-4) : [];
    Object.assign(next, { output: output.slice(0, 60_000), outputBy: agentId, outputAt: now, outputSources: (input.sources || []).slice(0, 40), outputHistory: typeof metadata.output === "string" ? [...history, { at: metadata.outputAt, by: metadata.outputBy, length: String(metadata.output).length }] : history });
  }
  const { error: updateError } = await client.from("tasks").update({ status: plan.status, progress_percent: plan.progress, metadata: next, updated_at: now }).eq("id", task.id).eq("tenant_id", tenantId);
  if (updateError) throw updateError;
  const askedProgress = typeof input.progress === "number" ? input.progress : null;
  return {
    taskId: task.id, projectId: task.project_id, title: task.title, owner,
    previous: { status, progress: Number(task.progress_percent || 0) },
    status: plan.status, progress: plan.progress,
    requested: { status: input.requestedStatus || null, progress: askedProgress },
    applied: { status: plan.status, progress: plan.progress, note: note.slice(0, 200) },
    ignored: plan.ignored,
    statusUnchangedAsRequested: plan.ignored.some((i) => i.startsWith("status=") || i.startsWith("progress=")),
    message: `سُجّل التقدم: «${plan.status === "IN_PROGRESS" ? "قيد التنفيذ" : plan.status}» ${plan.progress}%.${plan.ignored.length ? ` لم يُطبَّق: ${plan.ignored.join("، ")}.` : ""} الإغلاق بالدليل عبر action: complete.`,
  };
}

/**
 * The Chairman approves a prepared external send (his own session in the
 * site, never an agent). The step goes back to its owner to send; an
 * event-based due date moves to "awaiting the reply". His next act, if the
 * step needs another (chairmanActs), becomes the step's category.
 */
export async function approveExternalSend(input: { taskId: string; actorId: string; note?: string }, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const { data, error } = await client.from("tasks").select("id,project_id,title,status,owner_role,progress_percent,metadata").eq("id", input.taskId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("الخطوة غير موجودة.");
  if (String((data as { status?: unknown }).status).toUpperCase() === "CANCELLED") throw new Error(CANCELLED_STEP_MESSAGE);
  const task = data as StepRow;
  if (awaitingChairman(task) !== "external_send") throw new Error("هذه الخطوة لا تنتظر اعتماد إرسال خارجي.");
  const metadata = meta(task);
  const now = new Date().toISOString();
  const acts = (Array.isArray(metadata.chairmanActs) ? metadata.chairmanActs.map(String) : []).filter((act) => act !== "external_send" && act !== "spend");
  const next: Record<string, unknown> = {
    ...metadata,
    chairmanSendApproval: { at: now, by: input.actorId, note: input.note || null },
    requiresChairman: acts[0] || "none",
  };
  for (const key of ["awaitingChairman", "readyForOwner"]) delete next[key];
  const rule = readDueRule(task);
  if (rule) next.dueRule = { ...rule, stage: "awaiting_reply", sendApprovedAt: now, sendApprovedBy: input.actorId };
  const { error: updateError } = await client.from("tasks").update({ status: "IN_PROGRESS", metadata: next, updated_at: now }).eq("id", task.id).eq("tenant_id", tenantId);
  if (updateError) throw updateError;
  return { taskId: task.id, title: task.title, owner: stepAgent(task), status: "IN_PROGRESS", dueRule: next.dueRule || null, requiresChairman: next.requiresChairman };
}

/**
 * The owner records the external party's reply on a step whose due date
 * waits for it: the due date becomes the reply date + N working days
 * (Sunday–Thursday, Riyadh).
 */
export async function recordExternalReply(agentId: string, input: { taskId: string; receivedOn: string; summary: string; links?: string[]; files?: string[]; master?: boolean }, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const today = riyadhToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.receivedOn) || input.receivedOn > today) throw new Error("receivedOn: تاريخ الرد بصيغة YYYY-MM-DD ولا يكون بعد اليوم (توقيت الرياض).");
  if (String(input.summary || "").trim().length < 10) throw new Error("summary: لخّص الرد (10 أحرف على الأقل).");
  const { data, error } = await client.from("tasks").select("id,project_id,title,status,owner_role,progress_percent,metadata").eq("id", input.taskId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("الخطوة غير موجودة.");
  if (String((data as { status?: unknown }).status).toUpperCase() === "CANCELLED") throw new Error(CANCELLED_STEP_MESSAGE);
  const task = data as StepRow;
  const owner = stepAgent(task);
  if (owner !== agentId && !input.master) throw new Error("هذه الخطوة ليست مسندة إليك.");
  const rule = readDueRule(task);
  if (!rule || rule.stage !== "awaiting_reply") throw new Error("هذه الخطوة لا تنتظر رداً خارجياً (يلزم اعتماد الإرسال أولاً).");
  const due = addWorkingDays(input.receivedOn, rule.workingDaysAfterReply);
  const metadata = meta(task);
  const now = new Date().toISOString();
  const next = {
    ...metadata,
    dueRule: { ...rule, stage: "dated", replyReceivedOn: input.receivedOn },
    externalReply: { receivedOn: input.receivedOn, summary: input.summary.trim().slice(0, 2000), links: (input.links || []).slice(0, 20), files: (input.files || []).slice(0, 20), by: agentId, at: now },
  };
  const { error: updateError } = await client.from("tasks").update({ due_date: due, metadata: next, updated_at: now }).eq("id", task.id).eq("tenant_id", tenantId);
  if (updateError) throw updateError;
  return { taskId: task.id, title: task.title, owner, receivedOn: input.receivedOn, dueDate: due, message: `سُجّل الرد (${arDate(input.receivedOn)}). الموعد صار ${arDate(due)} (+${rule.workingDaysAfterReply} أيام عمل، الأحد–الخميس).` };
}

/** The note written on steps moved back to their owners by the 5/12 policy. */
export const OWNER_POLICY_NOTE = "التنفيذ على المسؤول — سياسة 5/12";

export type PolicyMigrationItem = {
  taskId: string; projectId: string | null; projectNumber: number | null; title: string; owner: string; ownerName: string;
  from: { status: string; progress: number; dueDate: string | null }; to: { status: string; progress: number; dueDate: string | null };
  chairmanCategory: ChairmanCategory | null; waitsOnChairman: boolean; reason: string;
};

/**
 * Pure: what the 5/12 policy does to one step that waited on the Chairman's
 * proof under the old rule (real-world, REVIEW or readyForOwner, not closed,
 * not held, not spend-gated). Null when the step is not affected or was
 * already migrated. A step of the Chairman's categories keeps waiting on him
 * only when its owner already prepared the deliverable; otherwise it goes back
 * to the owner like every other step. Nothing is marked DONE here.
 */
export function planPolicyMigration(task: StepRow, today = riyadhToday()): Omit<PolicyMigrationItem, "projectNumber" | "ownerName"> | null {
  const metadata = meta(task);
  const status = String(task.status).toUpperCase();
  if (!isRealWorldTask(task) || isDuplicateStep(task)) return null;
  if (["DONE", "ARCHIVED", "ON_HOLD", "WAITING_FUNDING", "BLOCKED"].includes(status)) return null;
  if (metadata.policy0512) return null;
  if (status !== "REVIEW" && !metadata.readyForOwner) return null;
  const category = chairmanCategory(task);
  const progress = Number(task.progress_percent || 0);
  const from = { status, progress, dueDate: task.due_date ? String(task.due_date).slice(0, 10) : null };
  const prepared = typeof metadata.output === "string" && metadata.output.trim().length >= 40;
  if (category && prepared) {
    return { taskId: task.id, projectId: task.project_id, title: task.title, owner: stepAgent(task), from, to: { status: "REVIEW", progress, dueDate: from.dueDate }, chairmanCategory: category, waitsOnChairman: true, reason: `مُعدّة وتنتظر رئيس المجلس لـ«${chairmanActionLabels[category]}» فقط` };
  }
  const due = addDays(today, 3);
  const nextStatus = progress > 0 || typeof metadata.output === "string" ? "IN_PROGRESS" : "TODO";
  return {
    taskId: task.id, projectId: task.project_id, title: task.title, owner: stepAgent(task), from,
    to: { status: nextStatus, progress: Math.min(progress, 50), dueDate: due },
    chairmanCategory: category, waitsOnChairman: false,
    reason: category ? `أُعيدت للمسؤول للتجهيز والتنفيذ؛ بعدها تنتظر رئيس المجلس لـ«${chairmanActionLabels[category]}» فقط` : "أُعيدت للمسؤول: ينفّذها ويغلقها بدليل",
  };
}

/**
 * Applies (or, by default, only reports) the 5/12 policy to the steps that
 * waited on the Chairman's proof. Idempotent: a migrated step carries
 * metadata.policy0512 and is never touched again.
 */
export async function migrateOwnerExecutionPolicy(options: { apply?: boolean; actor?: string; notify?: Notify; tenantId?: string } = {}) {
  const tenantId = options.tenantId || getTenantId();
  const { client, projects, tasks } = await loadSteps(tenantId);
  const numberOf = new Map(projects.map((p) => [String(p.id), (p.project_number as number | null) ?? null]));
  const statusOf = new Map(projects.map((p) => [String(p.id), String(p.status || "").toUpperCase()]));
  const today = riyadhToday();
  const now = new Date().toISOString();
  const items: PolicyMigrationItem[] = [];
  for (const task of tasks) {
    if (["CANCELLED", "ARCHIVED", "CLOSED", "COMPLETED"].includes(statusOf.get(String(task.project_id)) || "")) continue;
    const plan = planPolicyMigration(task, today);
    if (!plan) continue;
    const item = { ...plan, projectNumber: numberOf.get(String(task.project_id)) ?? null, ownerName: agentName(plan.owner) };
    items.push(item);
    if (!options.apply || !client) continue;
    const metadata = meta(task);
    const next: Record<string, unknown> = {
      ...metadata,
      assignedAgent: plan.owner,
      requiresChairman: plan.chairmanCategory || "none",
      policy0512: { at: now, by: options.actor || "policy-0512", from: plan.from, to: plan.to, reason: plan.reason },
      policyNote: OWNER_POLICY_NOTE,
    };
    if (plan.waitsOnChairman) {
      next.awaitingChairman = plan.chairmanCategory;
      next.readyForOwner = true;
    } else {
      delete next.readyForOwner;
      delete next.awaitingChairman;
      delete next.awaitingApproval;
      delete next.leadApprovedBy;
      delete next.leadApprovedAt;
      next.returnedBy = options.actor || "policy-0512";
      next.returnedAt = now;
      next.returnNote = OWNER_POLICY_NOTE;
      delete next.escalatedOn;
    }
    const { error } = await client.from("tasks").update({
      status: plan.to.status,
      progress_percent: plan.to.progress,
      due_date: plan.to.dueDate,
      metadata: next,
      updated_at: now,
    }).eq("id", task.id).eq("tenant_id", tenantId).eq("status", task.status);
    if (error) throw error;
    if (options.notify && !plan.waitsOnChairman) {
      await options.notify(plan.owner, `${OWNER_POLICY_NOTE}: ${ownerReminder({ ...task, metadata: next }, item.projectNumber, `عادت إليك للتنفيذ، والموعد الجديد ${arDate(plan.to.dueDate)}`)}`).catch(() => undefined);
    }
  }
  if (options.apply && options.notify && items.length) {
    await options.notify("sultan", `${OWNER_POLICY_NOTE}: أُعيدت ${items.filter((i) => !i.waitsOnChairman).length} خطوة فعلية لمسؤوليها للتنفيذ بأنفسهم (موعد جديد +3 أيام)، و${items.filter((i) => i.waitsOnChairman).length} تنتظر رئيس المجلس لصرف أو إرسال خارجي أو توقيع. تُغلق الخطوة بدليل المسؤول، وتراجعها أنت أو قائد المشروع بعد الإنجاز (approve | reject).`).catch(() => undefined);
  }
  return { applied: Boolean(options.apply), count: items.length, items };
}

const KEEP_ON_DECISION = new Set(["IN_PROGRESS", "REVIEW", "DONE", "ARCHIVED", "WAITING_FUNDING", "ON_HOLD"]);

/** Step states before a project decision, so the decision cannot erase work. */
export async function snapshotProjectSteps(projectId: string, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) return [];
  const { data, error } = await client.from("tasks").select("id,status,progress_percent").eq("project_id", projectId).eq("tenant_id", tenantId);
  if (error) throw error;
  return ((data || []) as Array<{ id: string; status: string; progress_percent: number | null }>)
    .filter((row) => KEEP_ON_DECISION.has(String(row.status).toUpperCase()));
}

export async function restoreProgressedSteps(snapshot: Array<{ id: string; status: string; progress_percent: number | null }>, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) return 0;
  for (const row of snapshot) {
    await client.from("tasks").update({ status: row.status, progress_percent: row.progress_percent ?? 0 }).eq("id", row.id).eq("tenant_id", tenantId);
  }
  return snapshot.length;
}

/** Master-only correction of a step: reassign its owner or fix its execution kind. */
export async function updateStepRouting(input: {
  taskId: string; agentId?: string; executionKind?: "INTERNAL" | "REAL_WORLD"; requiresChairman?: ChairmanCategory | "none"; dueDate?: string; actor: string;
  description?: string; acceptanceCriteria?: string[]; chairmanActs?: ChairmanCategory[];
  dueRule?: { text: string; workingDaysAfterReply?: number; stage?: DueRule["stage"]; decisionNote?: string } | null;
}, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const { data, error } = await client.from("tasks").select("id,status,metadata").eq("id", input.taskId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("الخطوة غير موجودة.");
  if (String((data as { status?: unknown }).status).toUpperCase() === "CANCELLED") throw new Error(CANCELLED_STEP_MESSAGE);
  if (input.dueRule && input.dueDate) throw new Error("dueDate وdueRule لا يجتمعان: الموعد إما تاريخ أو مرتبط بحدث.");
  const metadata = meta(data as StepRow);
  const status = String((data as StepRow).status).toUpperCase();
  if (input.executionKind === "INTERNAL" && metadata.executionKind === "REAL_WORLD" && ["DONE", "REVIEW"].includes(status)) {
    throw new Error("لا تُحوَّل خطوة فعلية إلى داخلية بعد تسليمها.");
  }
  const next = {
    ...metadata,
    ...(input.agentId ? { assignedAgent: input.agentId, reassignedBy: input.actor, reassignedAt: new Date().toISOString() } : {}),
    ...(input.executionKind ? { executionKind: input.executionKind } : {}),
    ...(input.requiresChairman ? { requiresChairman: input.requiresChairman, requiresChairmanSetBy: input.actor } : {}),
    ...(input.chairmanActs ? { chairmanActs: input.chairmanActs } : {}),
    ...(input.acceptanceCriteria ? { acceptanceCriteria: input.acceptanceCriteria.map((c) => c.trim()).filter(Boolean).slice(0, 20), acceptanceSetBy: input.actor, acceptanceSetAt: new Date().toISOString() } : {}),
    ...(input.dueRule ? { dueRule: { kind: "event", text: input.dueRule.text, stage: input.dueRule.stage || "awaiting_send_approval", workingDaysAfterReply: input.dueRule.workingDaysAfterReply ?? 5, decisionNote: input.dueRule.decisionNote || null, setBy: input.actor, setAt: new Date().toISOString() } } : {}),
  } as Record<string, unknown>;
  if (input.dueRule === null || input.dueDate) delete next.dueRule;
  const { error: updateError } = await client.from("tasks").update({
    metadata: next, updated_at: new Date().toISOString(),
    ...(input.dueDate ? { due_date: input.dueDate } : {}),
    ...(input.dueRule ? { due_date: null } : {}),
    ...(input.description ? { description: input.description.slice(0, 4000) } : {}),
  }).eq("id", input.taskId).eq("tenant_id", tenantId);
  if (updateError) throw updateError;
  return { taskId: input.taskId, agent: stepAgent({ owner_role: null, metadata: next }), executionKind: next.executionKind || "INTERNAL", requiresChairman: next.requiresChairman || null, chairmanActs: next.chairmanActs || [], acceptanceCriteria: next.acceptanceCriteria || [], dueRule: next.dueRule || null, description: input.description || null, dueDate: input.dueRule ? null : input.dueDate || null };
}

/** The planning role written on a step added for an employee (display only; assignedAgent decides). */
const AGENT_ROLE: Record<string, string> = {
  abdulrahman: "CFO",
  hares: "Risk & Governance",
  majed: "Legal & Compliance",
  khalid: "Supply Chain",
  fahad: "Operations Manager",
  noura: "Marketing",
  sara: "Sales",
  rased: "Strategy",
  ameen: "Accounting",
  sultan: "CEO",
  lama: "Creative & Design Director",
};

export type AddStepInput = {
  projectId: string;
  title: string;
  agentId: string;
  dueDate?: string;
  description?: string;
  executionKind?: "INTERNAL" | "REAL_WORLD";
  priority?: "LOW" | "MEDIUM" | "HIGH";
  actor: string;
  source?: string;
};

/**
 * Adds a no-spend step to a project, owned by one employee (it appears in
 * their bridge inbox at once). Idempotent by title within the project: an
 * existing live step with the same title is re-routed instead of duplicated.
 * Spend steps go through openProjectSpendStep, never here.
 */
export async function addProjectStep(input: AddStepInput, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const title = input.title.trim().slice(0, 200);
  if (title.length < 3) throw new Error("عنوان الخطوة قصير.");
  const { data: project, error } = await client.from("projects").select("id,project_number,status").eq("id", input.projectId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  if (!project) throw new Error("المشروع غير موجود.");
  if (String((project as { status?: unknown }).status).toUpperCase() === "CANCELLED") throw new Error(CANCELLED_STEP_MESSAGE);
  const { data: existing, error: existingError } = await client.from("tasks").select("id,status,metadata").eq("tenant_id", tenantId).eq("project_id", input.projectId).eq("title", title);
  if (existingError) throw existingError;
  const live = ((existing || []) as StepRow[]).find((task) => !isDuplicateStep(task) && String(task.status).toUpperCase() !== "ARCHIVED");
  if (live) {
    const routed = await updateStepRouting({ taskId: live.id, agentId: input.agentId, dueDate: input.dueDate, actor: input.actor }, tenantId);
    return { taskId: live.id, created: false, agent: routed.agent, status: String(live.status) };
  }
  const now = new Date().toISOString();
  const taskId = `project-step-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const detail = (input.description || title).slice(0, 4000);
  const { error: insertError } = await client.from("tasks").insert({
    id: taskId,
    tenant_id: tenantId,
    project_id: input.projectId,
    title,
    description: detail,
    content: detail,
    status: "TODO",
    priority: input.priority || "MEDIUM",
    owner_role: AGENT_ROLE[input.agentId] || "Executive Office",
    due_date: input.dueDate || null,
    progress_percent: 0,
    created_at: now,
    updated_at: now,
    metadata: {
      assignedAgent: input.agentId,
      executionKind: input.executionKind || "INTERNAL",
      keepSeparate: true,
      addedBy: input.actor,
      addedAt: now,
      source: input.source || "bridge-add-step",
    },
  });
  if (insertError) throw insertError;
  return { taskId, created: true, agent: input.agentId, status: "TODO" };
}

/**
 * The whole team's open steps, for the CEO (sultan) and the executive office
 * (diwan) who follow every project: one compact line per step with its owner.
 */
export async function teamStepsOverview(tenantId = getTenantId()) {
  const report = await projectStepsReport(tenantId);
  return report.projects
    .filter((project) => project.counts.open > 0)
    .map((project) => ({
      projectId: project.id,
      projectNumber: project.number,
      projectName: project.name.slice(0, 140),
      status: project.status,
      steps: project.steps
        .filter((step) => !step.duplicateOf && OPEN.has(step.status.toUpperCase()))
        .map((step) => ({ id: step.id, title: step.title.slice(0, 160), agent: step.agent, status: step.status, dueDate: step.dueDate, overdue: step.overdue })),
    }));
}

/** Employees who see the whole team's steps in their inbox. */
export const TEAM_OVERVIEW_AGENTS = new Set(["sultan", "diwan"]);

export type ProjectBudgetState = {
  state: "APPROVED" | "NOT_APPROVED" | "PENDING" | "NONE" | "CANCELLED" | "UNBACKED";
  requestedSAR: number;
  approvedSAR: number;
  label: string;
  /** True when no approved money is claimed, or the claimed money is backed by the owner's recorded decision. */
  backed: boolean;
};

const LIVE_PROJECT = new Set(["ACTIVE", "IN_PROGRESS", "OPEN", "RESULTS_READY", "EXECUTING", "PLANNING"]);

/**
 * The project's money position in plain words. A project the Chairman
 * reactivated with zero spend keeps its old rejected budget approval in the
 * database; showing that as a bare "REJECTED" next to "ACTIVE" read as a
 * contradiction. It is: active, budget not approved, 0 SAR approved.
 */
export function projectBudgetState(
  project: { status?: unknown; approval_status?: unknown; approved_budget?: unknown; budget?: unknown },
  /** The owner's recorded decision for this project. Without it an approved budget above zero is shown as unbacked. */
  decision?: { id: string } | null,
): ProjectBudgetState {
  const status = String(project.status || "").toUpperCase();
  const approval = String(project.approval_status || "").toUpperCase();
  const requestedSAR = Number(project.budget || 0) || 0;
  // The approved figure is the stored approved budget only; it never falls back
  // to the requested amount (that fallback showed AUTO-gated projects as funded).
  const storedSAR = approval === "APPROVED" ? Number(project.approved_budget || 0) || 0 : 0;
  const money = (value: number) => `${Math.round(value).toLocaleString("en-US")} ر.س`;
  // Cancelled by the owner's order: nothing is approved, whatever the old approval row says.
  if (status === "CANCELLED") return { state: "CANCELLED", requestedSAR, approvedSAR: 0, backed: true, label: "ملغى بأمر المالك — الميزانية المعتمدة 0 ر.س" };
  if (approval === "APPROVED") {
    // A status or a stored number is not an approval: only the owner's recorded decision is (C-038).
    if (storedSAR > 0 && !decision) {
      return { state: "UNBACKED", requestedSAR, approvedSAR: 0, backed: false, label: `موقوف حكمًا: ${money(storedSAR)} مسجّلة معتمدة بلا قرار مسجّل من رئيس مجلس الإدارة (تُعرض 0 ر.س)` };
    }
    return { state: "APPROVED", requestedSAR, approvedSAR: storedSAR, backed: true, label: `الميزانية معتمدة: ${money(storedSAR)}` };
  }
  if (approval === "PENDING" || approval === "DEFERRED") return { state: "PENDING", requestedSAR, approvedSAR: 0, backed: true, label: `الميزانية بانتظار الاعتماد (${money(requestedSAR)})` };
  if (approval === "REJECTED") {
    if (LIVE_PROJECT.has(status)) {
      return { state: "NOT_APPROVED", requestedSAR, approvedSAR: 0, backed: true, label: `المشروع نشط بلا صرف — الميزانية غير معتمدة (المعتمد 0 ر.س${requestedSAR ? `، والمطلوب سابقاً ${money(requestedSAR)} رُفض` : ""})` };
    }
    return { state: "NOT_APPROVED", requestedSAR, approvedSAR: 0, backed: true, label: "الميزانية غير معتمدة" };
  }
  return { state: "NONE", requestedSAR, approvedSAR: 0, backed: true, label: requestedSAR ? `ميزانية مقترحة ${money(requestedSAR)} غير معروضة للاعتماد` : "بلا ميزانية (لا صرف)" };
}


/**
 * Corrects a step's review record, audited in its metadata (the caller writes
 * the work event): revoke a lead/Sultan approval that was recorded in error,
 * and/or hold the step (ON_HOLD) with the decision's words. A held step is
 * never escalated as overdue and cannot be handed in until it is released.
 */
export async function correctStep(input: { taskId: string; revokeApprovalBy?: string; revokeNote?: string; hold?: { by: string; note: string } ; release?: { by: string; note: string }; actor: string }, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const { data, error } = await client.from("tasks").select("id,project_id,title,status,owner_role,progress_percent,metadata").eq("id", input.taskId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("الخطوة غير موجودة.");
  if (String((data as { status?: unknown }).status).toUpperCase() === "CANCELLED") throw new Error(CANCELLED_STEP_MESSAGE);
  const task = data as StepRow;
  const metadata = meta(task);
  const now = new Date().toISOString();
  const status = String(task.status).toUpperCase();
  const progressNow = Number(task.progress_percent || 0);
  const corrections = Array.isArray(metadata.corrections) ? metadata.corrections.slice(-9) : [];
  const next: Record<string, unknown> = { ...metadata };
  const done: string[] = [];
  if (input.revokeApprovalBy) {
    const by = input.revokeApprovalBy;
    const had = next.leadApprovedBy === by || next.approvedBy === by;
    if (!had) throw new Error(`لا اعتماد مسجّل من ${agentName(by)} على هذه الخطوة.`);
    if (status === "DONE" && next.approvedBy === by) throw new Error("الخطوة مغلقة؛ يلزم إعادة فتحها أولاً.");
    const reviews = (Array.isArray(next.reviews) ? next.reviews : []) as Array<Record<string, unknown>>;
    next.reviews = reviews.map((r) => (r.by === by && r.decision === "approve" && !r.revokedAt ? { ...r, revokedAt: now, revokedBy: input.actor, revokeNote: input.revokeNote || "" } : r));
    if (metadata.leadApprovedBy === by) { delete next.leadApprovedBy; delete next.leadApprovedAt; }
    if (metadata.approvedBy === by) { delete next.approvedBy; delete next.approvedAt; delete next.approvalNote; }
    corrections.push({ at: now, by: input.actor, kind: "revoke_approval", approver: by, note: input.revokeNote || "" });
    done.push(`أُلغي اعتماد ${agentName(by)}`);
  }
  let nextStatus = status;
  if (input.hold) {
    if (status === "DONE" || status === "ARCHIVED") throw new Error("لا تُوقف خطوة مغلقة.");
    nextStatus = "ON_HOLD";
    next.heldBy = input.hold.by;
    next.heldAt = now;
    next.holdNote = input.hold.note;
    next.statusBeforeHold = status;
    next.awaitingApproval = false;
    corrections.push({ at: now, by: input.actor, kind: "hold", decidedBy: input.hold.by, note: input.hold.note, from: status });
    done.push(`أوقفت الخطوة بقرار ${agentName(input.hold.by)}`);
  } else if (input.release) {
    if (status !== "ON_HOLD" || !metadata.heldBy) throw new Error("الخطوة ليست موقوفة بقرار.");
    nextStatus = String(metadata.statusBeforeHold || "TODO");
    corrections.push({ at: now, by: input.actor, kind: "release", decidedBy: input.release.by, note: input.release.note });
    for (const key of ["heldBy", "heldAt", "holdNote", "statusBeforeHold"]) delete next[key];
    done.push(`أُعيدت الخطوة إلى ${nextStatus} بقرار ${agentName(input.release.by)}`);
  }
  if (!done.length) throw new Error("لا تصحيح مطلوب.");
  next.corrections = corrections;
  const { error: updateError } = await client.from("tasks").update({ status: nextStatus, metadata: next, updated_at: now }).eq("id", task.id).eq("tenant_id", tenantId);
  if (updateError) throw updateError;
  return { taskId: task.id, title: task.title, owner: stepAgent(task), previous: { status, progress: progressNow }, status: nextStatus, progress: progressNow, message: done.join("؛ ") + "." };
}

export type CreateBridgeProjectStepInput = {
  title: string;
  ownerAgentId: string;
  status?: "TODO" | "IN_PROGRESS" | "IN_REVIEW" | "DONE";
  note?: string;
  description?: string;
  dueDate?: string;
  deliverablePath?: string;
  executionKind?: "INTERNAL" | "REAL_WORLD";
  priority?: "LOW" | "MEDIUM" | "HIGH";
};

export type CreateBridgeProjectInput = {
  name: string;
  description?: string;
  ownerAgentId: string;
  sourceCommandId?: string;
  budgetSAR?: 0;
  steps?: CreateBridgeProjectStepInput[];
  actor: string;
};

/**
 * Creates a non-spend (0 SAR) project via the master bridge, optionally with
 * initial department steps. Never bypasses the owner-decision spend gate:
 * budget and approved_budget are always 0, approval_status is null, and any
 * future spend > 0 must still go through openProjectSpendStep + owner decision.
 *
 * Idempotent by sourceCommandId (or exact active project name): retrying returns
 * the existing project and adds any missing steps by title.
 */
export async function createBridgeProject(input: CreateBridgeProjectInput, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  if (input.budgetSAR !== undefined && input.budgetSAR !== 0) {
    throw new Error("إنشاء مشروع عبر الجسر متاح للمشاريع غير المالية فقط (0 ر.س). أي صرف يتطلب قرار رئيس مجلس الإدارة.");
  }
  const name = input.name.trim().slice(0, 240);
  if (name.length < 3) throw new Error("اسم المشروع قصير.");
  const description = (input.description || name).trim().slice(0, 2000);
  const sourceCommandId = input.sourceCommandId?.trim() || null;
  const strategicDirection = sourceCommandId ? `command:${sourceCommandId}` : `owner:${input.ownerAgentId}`;
  const now = new Date().toISOString();

  // Check for existing live project (idempotency)
  let existingProject: { id: string; project_number: number | null; status: string } | null = null;
  if (sourceCommandId) {
    const { data, error } = await client
      .from("projects")
      .select("id,project_number,status")
      .eq("tenant_id", tenantId)
      .eq("strategic_direction", strategicDirection)
      .neq("status", "CANCELLED")
      .maybeSingle();
    if (error) throw error;
    if (data) existingProject = data as { id: string; project_number: number | null; status: string };
  }
  if (!existingProject) {
    const { data, error } = await client
      .from("projects")
      .select("id,project_number,status")
      .eq("tenant_id", tenantId)
      .eq("name", name)
      .neq("status", "CANCELLED")
      .maybeSingle();
    if (error) throw error;
    if (data) existingProject = data as { id: string; project_number: number | null; status: string };
  }

  let projectId: string;
  let projectNumber: number | null = null;
  let created = false;

  if (existingProject) {
    projectId = String(existingProject.id);
    projectNumber = existingProject.project_number ?? null;
  } else {
    projectId = `project-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const { data: inserted, error: insertError } = await client
      .from("projects")
      .insert({
        id: projectId,
        tenant_id: tenantId,
        name,
        request: description,
        status: "ACTIVE",
        approval_status: null,
        budget: 0,
        approved_budget: 0,
        financial_snapshot: {
          budgetSAR: 0,
          nonSpend: true,
          ownerAgentId: input.ownerAgentId,
          sourceCommandId,
          source: "bridge-create-project",
          createdBy: input.actor,
        },
        risk_level: "LOW",
        strategic_direction: strategicDirection,
        created_at: now,
        updated_at: now,
      })
      .select("id,project_number")
      .single();
    if (insertError) throw insertError;
    projectId = String(inserted.id);
    projectNumber = (inserted.project_number as number | null) ?? null;
    created = true;
  }

  const createdSteps: Array<{ taskId: string; title: string; ownerAgentId: string; status: string; created: boolean }> = [];
  for (const step of input.steps || []) {
    const stepTitle = step.title.trim().slice(0, 200);
    if (stepTitle.length < 3) continue;
    const { data: existingSteps, error: existingStepsError } = await client
      .from("tasks")
      .select("id,status,metadata")
      .eq("tenant_id", tenantId)
      .eq("project_id", projectId)
      .eq("title", stepTitle);
    if (existingStepsError) throw existingStepsError;
    const live = ((existingSteps || []) as StepRow[]).find(
      (task) => !isDuplicateStep(task) && String(task.status).toUpperCase() !== "ARCHIVED",
    );
    if (live) {
      createdSteps.push({
        taskId: live.id,
        title: stepTitle,
        ownerAgentId: step.ownerAgentId,
        status: String(live.status),
        created: false,
      });
      continue;
    }

    const stepStatus = step.status || "TODO";
    const progressPercent =
      stepStatus === "DONE" ? 100 : stepStatus === "IN_REVIEW" ? 80 : stepStatus === "IN_PROGRESS" ? 50 : 0;
    const taskId = `project-step-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const detail = (step.description || step.note || stepTitle).slice(0, 4000);
    const metadata: Record<string, unknown> = {
      assignedAgent: step.ownerAgentId,
      executionKind: step.executionKind || "INTERNAL",
      keepSeparate: true,
      addedBy: input.actor,
      addedAt: now,
      source: "bridge-create-project",
      ...(step.note ? { output: step.note.slice(0, 4000), outputBy: step.ownerAgentId, outputAt: now } : {}),
      ...(step.deliverablePath ? { deliverablePath: step.deliverablePath.slice(0, 500) } : {}),
    };
    const { error: stepInsertError } = await client.from("tasks").insert({
      id: taskId,
      tenant_id: tenantId,
      project_id: projectId,
      title: stepTitle,
      description: detail,
      content: detail,
      status: stepStatus,
      priority: step.priority || "MEDIUM",
      owner_role: AGENT_ROLE[step.ownerAgentId] || "Executive Office",
      due_date: step.dueDate || null,
      progress_percent: progressPercent,
      created_at: now,
      updated_at: now,
      metadata,
    });
    if (stepInsertError) throw stepInsertError;
    createdSteps.push({
      taskId,
      title: stepTitle,
      ownerAgentId: step.ownerAgentId,
      status: stepStatus,
      created: true,
    });
  }

  return {
    projectId,
    projectNumber,
    name,
    status: "ACTIVE",
    budgetSAR: 0,
    ownerAgentId: input.ownerAgentId,
    sourceCommandId,
    created,
    steps: createdSteps,
  };
}
