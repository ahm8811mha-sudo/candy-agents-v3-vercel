/**
 * Execution honesty: the difference between "the agent produced a document"
 * and "the thing actually happened in the real world".
 *
 * Every task carries metadata.executionKind:
 *  - INTERNAL:    the deliverable IS the work (analysis, plan, memo, table).
 *    Agents may close these tasks at 100%.
 *  - REAL_WORLD:  closing requires an external fact (a registration, a paid
 *    fee, a signed contract, an opened bank account). Agents can only bring
 *    these to REVIEW at a capped progress; the owner (or an attached receipt)
 *    is the only path to DONE. A database trigger enforces the same rule.
 */

export type ExecutionKind = "INTERNAL" | "REAL_WORLD";

/** Agents may never report a real-world step above this progress. */
export const REAL_WORLD_AGENT_PROGRESS_CAP = 60;

const REAL_WORLD_PATTERNS: RegExp[] = [
  /سجل\s*تجاري|السجل\s*التجاري/,
  /حساب\s*بنكي|فتح\s*حساب|تحويل\s*بنكي/,
  /دفع|سداد|رسوم|تحصيل\s*رسمي/,
  /ترخيص|رخصة|تصريح|توثيق\s*رسمي/,
  /عقد|توقيع|اتفاقية/,
  /شراء|توريد|مخزون|مورد/,
  /حكوم|وزارة|بلدية|زكاة|ضريب|جمارك|منصة\s*اعتماد/,
  /اشتراك\s*مدفوع|بوابة\s*دفع/,
  /commercial\s*regist|bank\s*account|payment|license|permit|contract|procure|purchase|government|supplier/i,
];

/** The only acts that still wait on the Chairman himself. */
export type ChairmanCategory = "spend" | "external_send" | "legal_signature";
export const CHAIRMAN_CATEGORIES: ChairmanCategory[] = ["spend", "external_send", "legal_signature"];

export const chairmanCategoryLabels: Record<ChairmanCategory, string> = {
  spend: "صرف مالي",
  external_send: "إرسال أو تواصل خارجي باسمك",
  legal_signature: "توقيع قانوني أو معاملة حكومية",
};

/** What the Chairman does on a step of each category, as a button/label. */
export const chairmanActionLabels: Record<ChairmanCategory, string> = {
  spend: "قرار الصرف",
  external_send: "اعتماد الإرسال",
  legal_signature: "التوقيع / المعاملة الرسمية",
};

const LEGAL_PATTERNS: RegExp[] = [
  /توقيع|عقد|تعاقد|اتفاقي/,
  /سجل\s*تجاري|السجل\s*التجاري|ترخيص|رخصة|تصريح|توثيق\s*رسمي/,
  /حكوم|وزارة|بلدية|زكاة|ضريب|جمارك|منصة\s*اعتماد|فتح\s*حساب\s*بنكي/,
  /\bsign(ing|ature)?\b|contract|commercial\s*regist|license|permit|government|tax\s*regist|filing/i,
];

const EXTERNAL_SEND_PATTERNS: RegExp[] = [
  /مراسلة|راسل|إرسال\s*(بريد|رسالة|إيميل)|التواصل\s*مع|تواصل\s*مع|الاتصال\s*ب|نشر\s*(إعلان|منشور)/,
  /outreach|send\s*(an?\s*)?(email|message)|contact\s+(the\s+)?(factor|supplier|vendor|customer)/i,
];

/**
 * The Chairman category of a step: an explicit metadata.requiresChairman wins
 * ("none" means none); otherwise a spend step is "spend", and the title and
 * description decide between a legal signature, an external send, or none.
 */
export function chairmanCategory(task: { title?: string | null; description?: string | null; status?: string | null; metadata?: Record<string, unknown> | null }): ChairmanCategory | null {
  const metadata = task.metadata || {};
  const explicit = String(metadata.requiresChairman || "").trim();
  if (explicit === "none") return null;
  if ((CHAIRMAN_CATEGORIES as string[]).includes(explicit)) return explicit as ChairmanCategory;
  if (metadata.requiresFunding === true || String(metadata.requiresFunding) === "true" || Number(metadata.estimatedCostSAR || 0) > 0 || String(task.status || "").toUpperCase() === "WAITING_FUNDING") return "spend";
  const haystack = `${task.title || ""} ${task.description || ""}`;
  if (LEGAL_PATTERNS.some((pattern) => pattern.test(haystack))) return "legal_signature";
  if (EXTERNAL_SEND_PATTERNS.some((pattern) => pattern.test(haystack))) return "external_send";
  return null;
}

/** The employee closed this real-world step with evidence (owner-execution policy). */
export function isEmployeeExecuted(task: HonestyTask): boolean {
  const metadata = task.metadata || {};
  const category = String(metadata.requiresChairman || "none");
  if ((CHAIRMAN_CATEGORIES as string[]).includes(category)) return false;
  return typeof metadata.executedBy === "string" && metadata.executedBy.trim().length > 0
    && typeof metadata.evidenceNote === "string" && metadata.evidenceNote.trim().length >= 10;
}

/** A prepared step waiting on the Chairman's own act (one of his three categories). */
export function awaitingChairman(task: HonestyTask): ChairmanCategory | null {
  if (String(task.status || "").toUpperCase() === "CANCELLED") return null;
  const value = String(task.metadata?.awaitingChairman || "");
  return (CHAIRMAN_CATEGORIES as string[]).includes(value) ? (value as ChairmanCategory) : null;
}

export type ClassifiableStep = {
  title: string;
  description?: string;
  requiresFunding?: boolean;
  estimatedCostSAR?: number;
};

export function classifyExecutionKind(step: ClassifiableStep): ExecutionKind {
  if (step.requiresFunding || Number(step.estimatedCostSAR || 0) > 0) return "REAL_WORLD";
  const haystack = `${step.title} ${step.description || ""}`;
  return REAL_WORLD_PATTERNS.some((pattern) => pattern.test(haystack)) ? "REAL_WORLD" : "INTERNAL";
}

export type HonestyTask = {
  status: string;
  progress_percent?: number | null;
  metadata?: Record<string, unknown> | null;
};

export type TaskExecutionState =
  | "REAL_DONE"        // real-world step executed: employee evidence or the Chairman's confirmation
  | "PLAN_READY"       // prepared by its owner; waits on the Chairman's own act (spend / external send / legal signature)
  | "WAITING_FUNDING"  // blocked on the CFO/owner budget sign-off
  | "ON_HOLD"          // funding rejected or paused
  | "INTERNAL_DONE"    // internal deliverable completed
  | "IN_PROGRESS"      // anything still moving
  | "BLOCKED"
  | "CANCELLED";       // cancelled by the owner's order: archive only, never counted

export function isRealWorldTask(task: HonestyTask): boolean {
  return String(task.metadata?.executionKind || "INTERNAL") === "REAL_WORLD";
}

export function isOwnerConfirmed(task: HonestyTask): boolean {
  return String(task.metadata?.ownerConfirmed || "") === "true" || task.metadata?.ownerConfirmed === true;
}

/** How an owner confirmation was proven: a sealed proof with its files, or a note alone. */
export function confirmationProof(task: HonestyTask): { proofId: string | null; files: number; note: string | null } | null {
  if (!isOwnerConfirmed(task)) return null;
  const metadata = task.metadata || {};
  const sealed = Number(metadata.proofVersion) === 3 && typeof metadata.proofId === "string";
  const note = typeof metadata.proofNote === "string" ? metadata.proofNote.trim() : "";
  return {
    proofId: sealed ? String(metadata.proofId) : null,
    files: sealed && Array.isArray(metadata.proofFileSha256s) ? metadata.proofFileSha256s.length : 0,
    note: note || null,
  };
}

export function taskExecutionState(task: HonestyTask): TaskExecutionState {
  const status = String(task.status || "").toUpperCase();
  if (status === "CANCELLED") return "CANCELLED";
  if (status === "WAITING_FUNDING") return "WAITING_FUNDING";
  if (status === "ON_HOLD") return "ON_HOLD";
  if (status === "BLOCKED") return "BLOCKED";
  if (isRealWorldTask(task)) {
    if ((status === "DONE" || status === "ARCHIVED") && (isOwnerConfirmed(task) || isEmployeeExecuted(task))) return "REAL_DONE";
    // Only the Chairman's three categories wait on him; everything else is the owner's to execute.
    if (awaitingChairman(task)) return "PLAN_READY";
    return "IN_PROGRESS";
  }
  return status === "DONE" || status === "ARCHIVED" ? "INTERNAL_DONE" : "IN_PROGRESS";
}

export const executionStateLabels: Record<TaskExecutionState, string> = {
  REAL_DONE: "نُفذ فعلياً",
  PLAN_READY: "جاهزة، تنتظر إجراء رئيس المجلس",
  WAITING_FUNDING: "بانتظار اعتماد التمويل",
  ON_HOLD: "موقوف",
  INTERNAL_DONE: "مكتمل (عمل داخلي)",
  IN_PROGRESS: "قيد العمل",
  BLOCKED: "بانتظار الاعتماد",
  CANCELLED: "ملغاة",
};

export type HonestySummary = {
  totalTasks: number;
  internalTotal: number;
  internalDone: number;
  realWorldTotal: number;
  realWorldConfirmed: number;
  planReady: number;
  waitingFunding: number;
  /** Percentage where real-world steps only count once truly executed (with evidence). */
  honestProgress: number;
};

export function summarizeExecutionHonesty(allTasks: HonestyTask[]): HonestySummary {
  // A step cancelled by the owner's order is an archive record, never part of the count.
  const tasks = allTasks.filter((task) => String(task.status || "").toUpperCase() !== "CANCELLED");
  const summary: HonestySummary = {
    totalTasks: tasks.length,
    internalTotal: 0,
    internalDone: 0,
    realWorldTotal: 0,
    realWorldConfirmed: 0,
    planReady: 0,
    waitingFunding: 0,
    honestProgress: 0,
  };
  for (const task of tasks) {
    const state = taskExecutionState(task);
    if (isRealWorldTask(task)) {
      summary.realWorldTotal += 1;
      if (state === "REAL_DONE") summary.realWorldConfirmed += 1;
      if (state === "PLAN_READY") summary.planReady += 1;
    } else {
      summary.internalTotal += 1;
      if (state === "INTERNAL_DONE") summary.internalDone += 1;
    }
    if (state === "WAITING_FUNDING") summary.waitingFunding += 1;
  }
  summary.honestProgress = summary.totalTasks
    ? Math.round(((summary.internalDone + summary.realWorldConfirmed) / summary.totalTasks) * 100)
    : 0;
  return summary;
}
