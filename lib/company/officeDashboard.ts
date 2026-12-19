/**
 * Office operations dashboard: one read-only model for /office.
 *
 * Every number is the length of a real list built from the same sources the
 * bridge uses (projectStepsReport for steps, buildSpendQueue for spend,
 * chairman commands for decisions), so the dashboard can never disagree with
 * the chairman digest or the projects report. A week-over-week delta is shown
 * only when a stored daily snapshot from 6 to 8 days ago exists; otherwise the
 * delta is null and the UI omits it. Nothing here is estimated.
 */
import { getAgent } from "./agents";
import type { ProjectStepView } from "./projectSteps";
import { chairmanActionLabels, chairmanCategoryLabels } from "./executionHonesty";
import { addDays, riyadhToday } from "./riyadhTime";
import type { SpendQueueItem } from "./spendQueue";

export type Tone = "ok" | "wait" | "late" | "none";

export type KpiKey = "activeProjects" | "progress" | "overdueSteps" | "stuckSteps" | "awaitingChairman" | "openSpend";
export type KpiValues = Record<KpiKey, number | null>;

export type DashboardKpi = { key: KpiKey; label: string; value: number | null; unit: "" | "%"; tone: Tone; delta: number | null; href: string; hint: string };

export type ActionItem = { id: string; kind: "spend" | "command" | "proof" | "policy"; title: string; detail: string; amountSAR: number | null; since: string | null; href: string; hrefLabel: string; secondaryHref?: string; secondaryLabel?: string };

export type StuckItem = {
  id: string; kind: "step" | "spend"; tone: Tone; reason: "overdue" | "held" | "blocked" | "funding" | "spend" | "external" | "decision";
  reasonLabel: string; title: string; projectNumber: number | null; projectHref: string | null;
  ownerId: string; ownerName: string; since: string | null; note: string | null;
  escalation: string; deadline: string | null; href: string; hrefLabel: string;
};

export type DashboardStep = { id: string; title: string; status: string; statusLabel: string; tone: Tone; ownerName: string; dueDate: string | null; holdNote: string | null; href: string; hrefLabel: string };
export type DashboardProject = {
  id: string; number: number | null; name: string; status: string; statusLabel: string; active: boolean; progress: number; tone: Tone;
  counts: { total: number; open: number; overdue: number; stuck: number; done: number; cancelled: number };
  /** Cancelled by the owner's order: a read-only archive that counts in no KPI. */
  archived: boolean; archiveNote: string | null;
  href: string; steps: DashboardStep[];
  spend: Array<{ id: string; subject: string; amountSAR: number; holderName: string; stuck: boolean; href: string }>;
};

/** The company's start date and the owner's recorded decisions (read from the bridge too). */
export type OfficeCompany = { startDate: string | null; ownerDecisions: Array<{ id: string; text: string; decidedOn: string; decidedBy: string; source: string }> };

export type OfficeDashboard = {
  company?: OfficeCompany;
  asOf: string; kpis: DashboardKpi[]; values: KpiValues; history: { baselineDate: string | null };
  needsAction: ActionItem[]; stuck: StuckItem[]; projects: DashboardProject[];
};

export type ReportProject = {
  id: string; number: number | null; name: string; status: string; progress?: number;
  counts: { total: number; open: number; stuck: number; overdue: number; done: number; cancelled?: number };
  archive?: { readOnly: boolean; note: string; decisionId: string } | null;
  steps: ProjectStepView[];
};
export type StepsReportLike = { totals: { projects: number; stuckSteps: number; overdueSteps: number }; projects: ReportProject[] };
export type CommandLike = { id: string; text: string; status: string; updatedAt: string; ownerAgentId: string };
/** A policy reviewed and submitted by Sultan, waiting for the chairman's approval in the site. */
export type PolicyAwaiting = { id: string; departmentName: string; title: string; version: number; submittedAt: string | null; reviewedByName: string };
export type KpiSnapshot = { date: string; values: Partial<KpiValues> };

const CLOSED_PROJECT = new Set(["REJECTED", "CANCELLED", "ARCHIVED", "CLOSED", "COMPLETED"]);
const OPEN_STEP = new Set(["TODO", "OPEN", "IN_PROGRESS", "REVIEW", "BLOCKED", "WAITING_FUNDING", "ON_HOLD"]);
const DAY = 86_400_000;

export const PROJECT_STATUS_LABEL: Record<string, string> = {
  ACTIVE: "نشط", RESULTS_READY: "النتائج جاهزة", REJECTED: "مرفوض", PENDING_APPROVAL: "بانتظار الاعتماد",
  COMPLETED: "مكتمل", CLOSED: "مغلق", CANCELLED: "ملغى", ARCHIVED: "مؤرشف", EXECUTION_ATTENTION: "يحتاج متابعة",
};
export const STEP_STATUS_LABEL: Record<string, string> = {
  TODO: "لم تبدأ", OPEN: "مفتوحة", IN_PROGRESS: "قيد العمل", REVIEW: "قيد المراجعة", BLOCKED: "معطلة",
  WAITING_FUNDING: "بانتظار التمويل", ON_HOLD: "موقوفة بقرار", DONE: "منجزة", ARCHIVED: "مؤرشفة", CANCELLED: "ملغاة",
};

export const personName = (id: string | null | undefined) => {
  if (!id) return "غير محدد";
  if (id === "owner") return "رئيس مجلس الإدارة";
  return getAgent(id)?.name || id;
};
const projectHref = (id: string) => `/projects?project=${encodeURIComponent(id)}`;
const spendHref = (id: string) => `/spend/${encodeURIComponent(id)}`;

const clip = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max)}…` : text);

export function stepTone(step: Pick<ProjectStepView, "status" | "overdue" | "state">): Tone {
  const status = step.status.toUpperCase();
  if (step.overdue || status === "BLOCKED") return "late";
  if (status === "ON_HOLD" || status === "WAITING_FUNDING" || status === "REVIEW" || step.state === "PLAN_READY") return "wait";
  return "ok";
}

/** The snapshot to compare against: the one closest to 7 days ago, within 6 to 8 days. */
export function weekBaseline(snapshots: KpiSnapshot[], now: Date): KpiSnapshot | null {
  const today = Date.parse(riyadhToday(now));
  let best: KpiSnapshot | null = null;
  let bestGap = Infinity;
  for (const snap of snapshots) {
    const days = Math.round((today - Date.parse(snap.date)) / DAY);
    if (days < 6 || days > 8) continue;
    const gap = Math.abs(days - 7);
    if (gap < bestGap) { best = snap; bestGap = gap; }
  }
  return best;
}

export function buildOfficeDashboard(input: { report: StepsReportLike; spendQueue: SpendQueueItem[]; commands: CommandLike[]; policies?: PolicyAwaiting[]; snapshots?: KpiSnapshot[]; now?: Date }): OfficeDashboard {
  const now = input.now || new Date();
  const { report, spendQueue } = input;
  const live = (p: ReportProject) => p.steps.filter((s) => !s.duplicateOf);
  const activeProjects = report.projects.filter((p) => p.status.toUpperCase() === "ACTIVE");
  const progressValues = activeProjects.map((p) => p.progress).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const awaitingCommands = input.commands.filter((c) => c.status === "AWAITING_CHAIRMAN");
  const ownerSpend = spendQueue.filter((item) => item.holder === "owner" && !item.returned);

  const values: KpiValues = {
    activeProjects: activeProjects.length,
    progress: progressValues.length ? Math.round(progressValues.reduce((a, b) => a + b, 0) / progressValues.length) : null,
    overdueSteps: report.totals.overdueSteps,
    stuckSteps: report.totals.stuckSteps,
    awaitingChairman: ownerSpend.length + awaitingCommands.length + (input.policies || []).length,
    openSpend: spendQueue.length,
  };
  const baseline = weekBaseline(input.snapshots || [], now);
  const delta = (key: KpiKey) => {
    const before = baseline?.values[key];
    const current = values[key];
    return typeof before === "number" && typeof current === "number" ? current - before : null;
  };
  const kpis: DashboardKpi[] = [
    { key: "activeProjects", label: "مشاريع نشطة", value: values.activeProjects, unit: "", tone: "ok", delta: delta("activeProjects"), href: "#office-projects", hint: "المشاريع بحالة «نشط»." },
    { key: "progress", label: "التقدم العام", value: values.progress, unit: "%", tone: values.progress == null ? "none" : "ok", delta: delta("progress"), href: "#office-projects", hint: "متوسط التقدم الفعلي للمشاريع النشطة، بنفس حساب صفحة المشاريع." },
    { key: "overdueSteps", label: "خطوات متأخرة", value: values.overdueSteps, unit: "", tone: values.overdueSteps ? "late" : "ok", delta: delta("overdueSteps"), href: "#office-stuck", hint: "تجاوزت موعدها؛ الموقوفة بقرار لا تُحسب هنا." },
    { key: "stuckSteps", label: "خطوات موقوفة أو معطلة", value: values.stuckSteps, unit: "", tone: values.stuckSteps ? "wait" : "ok", delta: delta("stuckSteps"), href: "#office-stuck", hint: "موقوفة بقرار، أو معطلة، أو بانتظار التمويل." },
    { key: "awaitingChairman", label: "قرارات تنتظرك", value: values.awaitingChairman, unit: "", tone: values.awaitingChairman ? "wait" : "ok", delta: delta("awaitingChairman"), href: "#office-action", hint: "طلبات صرف وصلت لمرحلتك وأوامر تنتظر قرارك." },
    { key: "openSpend", label: "طلبات صرف مفتوحة", value: values.openSpend, unit: "", tone: spendQueue.some((s) => s.stuck) ? "late" : values.openSpend ? "wait" : "ok", delta: delta("openSpend"), href: "/decisions", hint: "كل طلب صرف لم يصدر فيه قرار، أينما كان في السلسلة." },
  ];

  // 2. Needs action: only what waits on the Chairman himself.
  const needsAction: ActionItem[] = [
    ...ownerSpend.map((item) => ({ id: item.id, kind: "spend" as const, title: item.subject, detail: `طلب صرف أكمل سلسلة المراجعة${item.stuck ? ` · متأخر ${item.overdueHours} س عن المهلة` : ""}`, amountSAR: item.amountSAR, since: item.stageSince, href: item.fileHref, hrefLabel: "افتح ملف الصرف", secondaryHref: "/decisions", secondaryLabel: "ملف القرارات" })),
    ...awaitingCommands.map((c) => ({ id: c.id, kind: "command" as const, title: c.text.slice(0, 200), detail: "أمر ينتظر قرارك", amountSAR: null, since: c.updatedAt, href: `/commands#${c.id}`, hrefLabel: "افتح الأمر" })),
    ...(input.policies || []).map((p) => ({ id: p.id, kind: "policy" as const, title: `سياسة ${p.departmentName}: ${p.title}`, detail: `دُققت (${p.reviewedByName}) ورفعها سلطان لاعتمادك النهائي · الإصدار ${p.version}`, amountSAR: null, since: p.submittedAt, href: `/policies/${encodeURIComponent(p.id)}`, hrefLabel: "راجع السياسة واعتمدها", secondaryHref: "/policies", secondaryLabel: "كل السياسات" })),
    // Owner-execution policy (5/12): only a prepared step in one of the
    // Chairman's three categories waits on him; every other step is its owner's.
    ...report.projects.filter((p) => !CLOSED_PROJECT.has(p.status.toUpperCase())).flatMap((p) => live(p)
      .filter((s) => s.state === "PLAN_READY" && s.awaitingChairman)
      .map((s) => ({ id: s.id, kind: "proof" as const, title: s.title, detail: `مشروع #${p.number ?? "؟"} · ${chairmanCategoryLabels[s.awaitingChairman!]}: أعدّها ${personName(s.agent)} وتنتظر إجراءك لهذا فقط${s.awaitingChairman === "external_send" && s.preparedMessage ? ` · الرسالة الجاهزة: ${clip(s.preparedMessage)}` : s.evidence ? ` · الدليل: ${clip(s.evidence.summary)}` : ""}`, amountSAR: null, since: s.outputAt || s.updatedAt, href: projectHref(p.id), hrefLabel: chairmanActionLabels[s.awaitingChairman!] }))),
  ];

  // 4. Stuck queue: overdue, blocked, waiting funding, held by decision, and stuck spend.
  const spendById = new Map(spendQueue.map((s) => [s.id, s]));
  const stuck: StuckItem[] = [];
  for (const p of report.projects) {
    if (CLOSED_PROJECT.has(p.status.toUpperCase())) continue;
    for (const s of live(p)) {
      const status = s.status.toUpperCase();
      if (!OPEN_STEP.has(status)) continue;
      const base = { id: s.id, kind: "step" as const, title: s.title, projectNumber: p.number, projectHref: projectHref(p.id), ownerId: s.agent, ownerName: personName(s.agent), href: projectHref(p.id), hrefLabel: "افتح المشروع" };
      if (s.dueRule?.stage === "awaiting_reply" && status !== "ON_HOLD") {
        const since = s.dueRule.sendApprovedAt;
        const age = since ? Math.max(0, Math.round((Date.parse(riyadhToday(now)) - Date.parse(riyadhToday(new Date(since)))) / DAY)) : null;
        stuck.push({ ...base, tone: age !== null && age >= 7 ? "late" : "wait", reason: "external", reasonLabel: `بانتظار رد خارجي${age !== null ? ` منذ ${age} يوم` : ""}`, since: since || null, note: s.dueRule.text,
          escalation: "يُذكَّر المسؤول يومياً من اليوم الثالث، ويُصعَّد لسلطان من اليوم السابع؛ الموعد = تاريخ الرد + " + s.dueRule.workingDaysAfterReply + " أيام عمل.", deadline: null });
        continue;
      }
      if (s.dueRule?.stage === "pending_decision" && status !== "ON_HOLD") {
        stuck.push({ ...base, tone: "wait", reason: "decision", reasonLabel: "موعد مرتبط بحدث معلّق بقرار", since: s.dueRule.setAt || s.updatedAt || null, note: s.dueRule.decisionNote || s.dueRule.text, escalation: "تنتظر حسم القرار من سلطان؛ لا تاريخ حتى يبدأ الحدث.", deadline: null });
        continue;
      }
      if (status === "ON_HOLD") {
        stuck.push({ ...base, tone: "wait", reason: "held", reasonLabel: s.heldBy ? `موقوفة بقرار ${personName(s.heldBy)}` : "موقوفة", since: s.heldAt || s.updatedAt, note: s.holdNote, escalation: s.heldBy ? "لا تصعيد: تنتظر قرار إعادة الفتح، لا صاحبها." : "لا تصعيد: الخطوة موقوفة.", deadline: null });
      } else if (s.overdue) {
        const nextDay = addDays(riyadhToday(now), 1);
        stuck.push({ ...base, tone: "late", reason: "overdue", reasonLabel: `متأخرة منذ ${s.dueDate}`, since: s.dueDate, note: null,
          escalation: s.escalations ? `صُعّدت إلى ${personName("sultan")} ${s.escalations} مرة، آخرها ${s.escalatedOn || "—"}؛ التصعيد يومي حتى تتحرك.` : `تُصعَّد إلى ${personName("sultan")} في المسح القادم.`,
          deadline: s.escalatedOn === riyadhToday(now) ? nextDay : riyadhToday(now) });
      } else if (status === "WAITING_FUNDING") {
        const spend = s.approvalId ? spendById.get(s.approvalId) : undefined;
        stuck.push({ ...base, tone: "wait", reason: "funding", reasonLabel: "بانتظار اعتماد التمويل", since: spend?.createdAt || s.updatedAt, note: null,
          escalation: spend ? `الطلب عند ${spend.holderName} منذ ${spend.stageAgeHours} س${spend.slaHours ? " (المهلة " + spend.slaHours + " س)" : ""}` : "لا طلب صرف مفتوح مرتبط بها.",
          deadline: spend?.slaHours ? new Date(Date.parse(spend.stageSince) + spend.slaHours * 3_600_000).toISOString() : null,
          ...(s.approvalId ? { href: spendHref(s.approvalId), hrefLabel: "افتح ملف الصرف" } : {}) });
      } else if (status === "BLOCKED") {
        stuck.push({ ...base, tone: "late", reason: "blocked", reasonLabel: "معطلة", since: s.updatedAt, note: null, escalation: "يُعيد المسح توجيهها لصاحبها إن لم تحتج صرفاً.", deadline: null });
      }
    }
  }
  for (const item of spendQueue.filter((s) => s.stuck)) {
    stuck.push({ id: item.id, kind: "spend", tone: "late", reason: "spend", reasonLabel: `طلب صرف متأخر ${item.overdueHours} س عن المهلة`, title: item.subject,
      projectNumber: report.projects.find((p) => p.id === item.projectId)?.number ?? null, projectHref: item.projectId ? projectHref(item.projectId) : null,
      ownerId: item.holder, ownerName: item.holderName, since: item.stageSince, note: null,
      escalation: item.escalations ? `صُعّد ${item.escalations} مرة، آخرها ${item.lastEscalatedAt?.slice(0, 10) || "—"}` : `يُصعَّد بعد ${item.slaHours} س في المرحلة`,
      deadline: item.slaHours ? new Date(Date.parse(item.stageSince) + item.slaHours * 3_600_000).toISOString() : null, href: item.fileHref, hrefLabel: "افتح ملف الصرف" });
  }
  const order: Record<StuckItem["reason"], number> = { overdue: 0, blocked: 1, spend: 2, external: 3, funding: 4, decision: 5, held: 6 };
  stuck.sort((a, b) => order[a.reason] - order[b.reason] || String(a.since || "").localeCompare(String(b.since || "")));

  // 5. Drill-down: project -> steps -> linked spend file.
  const projects: DashboardProject[] = report.projects
    .filter((p) => p.status.toUpperCase() !== "REJECTED" || p.counts.total > 0)
    .map((p) => {
      const steps = live(p).map((s) => ({
        id: s.id, title: s.title, status: s.status, statusLabel: s.overdue ? `متأخرة · ${STEP_STATUS_LABEL[s.status.toUpperCase()] || s.status}` : s.state === "PLAN_READY" && s.awaitingChairman ? `تنتظرك: ${chairmanActionLabels[s.awaitingChairman]}` : s.realWorld && ["TODO", "OPEN", "IN_PROGRESS"].includes(s.status.toUpperCase()) ? s.waitingOn : STEP_STATUS_LABEL[s.status.toUpperCase()] || s.status,
        tone: stepTone(s), ownerName: personName(s.agent), dueDate: s.dueDate, holdNote: s.status.toUpperCase() === "ON_HOLD" ? s.holdNote : null,
        href: s.approvalId ? spendHref(s.approvalId) : projectHref(p.id), hrefLabel: s.approvalId ? "ملف الصرف" : "في المشروع",
      }));
      const tone: Tone = p.counts.overdue || steps.some((s) => s.tone === "late") ? "late" : steps.some((s) => s.tone === "wait") ? "wait" : "ok";
      return {
        id: p.id, number: p.number, name: p.name, status: p.status, statusLabel: PROJECT_STATUS_LABEL[p.status.toUpperCase()] || p.status,
        active: p.status.toUpperCase() === "ACTIVE", progress: typeof p.progress === "number" ? p.progress : 0, tone,
        counts: { total: p.counts.total, open: p.counts.open, overdue: p.counts.overdue, stuck: p.counts.stuck, done: p.counts.done, cancelled: p.counts.cancelled ?? 0 },
        archived: p.status.toUpperCase() === "CANCELLED", archiveNote: p.archive?.note ?? null,
        href: projectHref(p.id), steps,
        spend: spendQueue.filter((s) => s.projectId === p.id).map((s) => ({ id: s.id, subject: s.subject, amountSAR: s.amountSAR, holderName: s.holderName, stuck: s.stuck, href: s.fileHref })),
      };
    })
    .sort((a, b) => Number(a.archived) - Number(b.archived) || Number(b.active) - Number(a.active) || (b.number ?? 0) - (a.number ?? 0));

  return { asOf: now.toISOString(), kpis, values, history: { baselineDate: baseline?.date || null }, needsAction, stuck, projects };
}
