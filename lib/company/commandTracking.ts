/**
 * Command tracking (نظام تتبع الأوامر):
 * every Chairman command carries a sequential transaction number (رقم المعاملة,
 * ORV-CMD-001 ...), a current holder (واقف عند), an expected completion time
 * (موعد الإنجاز المتوقع), a routing timeline (مسار المعاملة) and the notes each
 * employee recorded (ملاحظات الموظفين). All derived on read from the stored
 * command and its history, so existing commands get a full trail immediately.
 */

import { COMPANY_AGENTS, getAgent } from "./agents";
import type { ChairmanCommand, CommandHistoryEntry } from "./chairmanCommands";

export const REFERENCE_PREFIX = "ORV-CMD-";

export function formatReferenceNumber(seq: number): string {
  if (!Number.isInteger(seq) || seq < 1) throw new Error("رقم المعاملة يبدأ من 1.");
  return REFERENCE_PREFIX + String(seq).padStart(3, "0");
}

export function parseReferenceNumber(reference: string | null | undefined): number | null {
  const match = /^ORV-CMD-(\d{1,9})$/i.exec((reference || "").trim());
  return match ? Number(match[1]) : null;
}

type Numbered = Pick<ChairmanCommand, "id" | "createdAt"> & { referenceNumber?: string | null };

function byCreation(a: Numbered, b: Numbered) {
  const diff = (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0);
  return diff || a.id.localeCompare(b.id);
}

/**
 * Deterministic numbering, the same rule as the DB backfill: commands that
 * already carry a number keep it; the rest are numbered by createdAt ASC (then
 * id) continuing after the highest number given. Returns the commands changed.
 */
export function assignReferenceNumbers<T extends Numbered>(commands: T[]): T[] {
  const changed: T[] = [];
  let next = commands.reduce((max, command) => Math.max(max, parseReferenceNumber(command.referenceNumber) || 0), 0) + 1;
  for (const command of [...commands].sort(byCreation)) {
    if (parseReferenceNumber(command.referenceNumber)) continue;
    command.referenceNumber = formatReferenceNumber(next);
    next += 1;
    changed.push(command);
  }
  return changed;
}

export function nextReferenceNumber(commands: Numbered[]): string {
  return formatReferenceNumber(commands.reduce((max, command) => Math.max(max, parseReferenceNumber(command.referenceNumber) || 0), 0) + 1);
}

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

function latinDigits(text: string) {
  return text.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d))).replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)));
}

/**
 * Search by رقم المعاملة: "ORV-CMD-003", "orv cmd 3", "معاملة 3", "٠٠٣", "#3".
 * Also matches the internal id and the subject text.
 */
export function matchesCommandSearch(command: { id: string; referenceNumber?: string | null; subject?: string; text?: string }, query: string): boolean {
  const q = latinDigits(query || "").trim().toLowerCase();
  if (!q) return true;
  const ref = (command.referenceNumber || "").toLowerCase();
  const seq = parseReferenceNumber(command.referenceNumber);
  const compact = q.replace(/معاملة|رقم|الأمر|الامر|#/g, "").replace(/[\s_-]+/g, "");
  if (ref && (ref.includes(q) || ref.replace(/-/g, "").includes(compact))) return true;
  const prefixed = /^orvcmd0*(\d+)$/.exec(compact);
  if (seq != null && prefixed && Number(prefixed[1]) === seq) return true;
  if (seq != null && /^\d+$/.test(compact) && (String(seq) === String(Number(compact)) || String(seq).padStart(3, "0").includes(compact))) return true;
  if (command.id.toLowerCase().includes(q)) return true;
  const subject = (command.subject || command.text || "").toLowerCase();
  return subject.includes(q);
}

export type TrackingActor = { id: string; name: string; role: string };

export function trackingActor(agentId: string): TrackingActor {
  if (agentId === "owner") return { id: "owner", name: "أحمد", role: "المالك — رئيس مجلس الإدارة" };
  if (agentId === "system") return { id: "system", name: "النظام", role: "نظام أورفانتا" };
  const agent = getAgent(agentId);
  if (!agent) return { id: agentId, name: agentId, role: "" };
  // Rayyan heads the executive diwan; the stored title is the desk name.
  const role = agentId === "diwan" ? "رئيس الديوان التنفيذي" : agent.title;
  return { id: agentId, name: agent.name, role };
}

export type CommandStage = "new" | "triage" | "in_progress" | "handed_off" | "awaiting_owner" | "closed";

export const STAGE_LABELS: Record<CommandStage, string> = {
  new: "جديد",
  triage: "قيد الفرز",
  in_progress: "قيد التنفيذ",
  handed_off: "محوّل لموظف آخر",
  awaiting_owner: "بانتظار قرار المالك",
  closed: "مغلق",
};

export type TimelineKind = "issued" | "dispatched" | "handoff" | "assigned" | "progress" | "note" | "eta" | "escalation" | "block" | "decision" | "closed" | "reopened" | "system";

export type CommandTimelineEntry = {
  at: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  kind: TimelineKind;
  label: string;
  note: string;
};

export type CommandEmployeeNote = {
  at: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  action: string;
  actionLabel: string;
  note: string;
  evidence: string | null;
};

export type CommandTracking = {
  referenceNumber: string | null;
  currentHolder: TrackingActor & { since: string; elapsedLabel: string };
  stage: CommandStage;
  stageLabel: string;
  expectedCompletionAt: string | null;
  expectedCompletionSource: "employee" | "due" | "closed";
  dueAt: string;
  scheduleState: "overdue" | "on_track" | "closed";
  scheduleLabel: "متأخر" | "على المسار" | "مغلق";
  timeline: CommandTimelineEntry[];
  employeeNotes: CommandEmployeeNote[];
};

const HANDOFF_ACTIONS = new Set(["handoff", "assign"]);

function history(command: ChairmanCommand): CommandHistoryEntry[] {
  return [...(command.history || [])].sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
}

function name(agentId: string) {
  return trackingActor(agentId).name;
}

export function currentHolderId(command: ChairmanCommand): string {
  if (command.status === "CLOSED") return command.currentHolderAgentId || command.ownerAgentId;
  if (command.status === "AWAITING_CHAIRMAN") return "owner";
  if (command.currentHolderAgentId) return command.currentHolderAgentId;
  if (command.triage?.status === "PENDING") return "diwan";
  const open = command.steps.find((step) => step.status !== "DONE" && step.kind === "INTERNAL");
  return open?.ownerAgentId || command.ownerAgentId;
}

export function commandStage(command: ChairmanCommand): CommandStage {
  if (command.status === "CLOSED") return "closed";
  if (command.status === "AWAITING_CHAIRMAN") return "awaiting_owner";
  if (command.triage?.status === "PENDING") return "triage";
  const entries = history(command);
  const lastMove = [...entries].reverse().find((entry) => HANDOFF_ACTIONS.has(entry.action) || ["progress", "evidence", "close"].includes(entry.action));
  if (lastMove && lastMove.action === "handoff") return "handed_off";
  const worked = entries.some((entry) => entry.by !== "system" && entry.by !== "owner" && ["progress", "evidence", "note", "block", "close"].includes(entry.action)
    && !/موزّع أوامر|تنبيه عاجل|نسخة لسلطان|تصعيد/.test(entry.note));
  if (!worked && command.status !== "BLOCKED") return "new";
  return "in_progress";
}

export function elapsedLabel(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return "أقل من دقيقة";
  if (minutes < 60) return minutes + " دقيقة";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + " ساعة" + (minutes % 60 ? " و" + (minutes % 60) + " دقيقة" : "");
  const days = Math.floor(hours / 24);
  return days + " يوم" + (hours % 24 ? " و" + (hours % 24) + " ساعة" : "");
}

function holderSince(command: ChairmanCommand, holder: string): string {
  const entries = history(command);
  for (const entry of [...entries].reverse()) {
    if (HANDOFF_ACTIONS.has(entry.action)) return entry.at;
  }
  if (holder === "owner" && command.decision?.requestedAt) return command.decision.requestedAt;
  return command.createdAt;
}

const ACTION_LABELS: Record<string, string> = {
  note: "ملاحظة",
  add_note: "ملاحظة",
  progress: "تحديث تقدم",
  evidence: "دليل إنجاز",
  close: "إغلاق",
  block: "عائق",
  handoff: "تحويل",
  assign: "إسناد",
  set_eta: "تحديد موعد الإنجاز",
  reopen: "إعادة فتح",
  replan: "إعادة تخطيط",
  "archived-step": "خطوة مؤرشفة",
};

function classify(entry: CommandHistoryEntry, command: ChairmanCommand): { kind: TimelineKind; label: string } {
  const actor = name(entry.by);
  switch (entry.action) {
    case "handoff": {
      const to = /إلى\s+([^\s(،:]+)/.exec(entry.note)?.[1];
      return { kind: "handoff", label: to ? "تم التحويل من " + actor + " إلى " + to : "تم التحويل من " + actor + " إلى موظف آخر" };
    }
    case "assign":
      return { kind: "assigned", label: "تم التوجيه إلى " + name(command.ownerAgentId) + " (إسناد من " + actor + ")" };
    case "close":
      return { kind: "closed", label: "تم إغلاق الأمر بواسطة " + actor };
    case "block":
      return { kind: "block", label: "سجّل " + actor + " عائقاً" };
    case "set_eta":
      return { kind: "eta", label: "حدّد " + actor + " موعد الإنجاز المتوقع" };
    case "note":
    case "add_note":
      return { kind: "note", label: "ملاحظة من " + actor };
    case "reopen":
      return { kind: "reopened", label: "أُعيد فتح الأمر بواسطة " + actor };
    case "replan":
      return { kind: "system", label: "أُعيد تخطيط الأمر بواسطة " + actor };
    case "spend-approved":
    case "spend-rejected":
      return { kind: "decision", label: entry.action === "spend-approved" ? "اعتمد المالك الصرف" : "رفض المالك الصرف" };
    case "workflow-upgrade":
    case "history-dedupe":
      return { kind: "system", label: "تحديث من النظام" };
    default:
      if (/تصعيد|تنبيه عاجل|موزّع أوامر|متأخر|تجاوز/.test(entry.note)) return { kind: "escalation", label: "تصعيد أو تنبيه متابعة من " + actor };
      if (entry.by === "owner") return { kind: "decision", label: "إجراء من المالك" };
      return { kind: "progress", label: "تحديث تقدم من " + actor };
  }
}

export function buildCommandTimeline(command: ChairmanCommand): CommandTimelineEntry[] {
  const issued = trackingActor("owner");
  const timeline: CommandTimelineEntry[] = [{
    at: command.createdAt,
    actorId: "owner",
    actorName: issued.name,
    actorRole: issued.role,
    kind: "issued",
    label: "صدر الأمر من المالك",
    note: command.text,
  }];
  const routed = trackingActor(command.triage?.status === "PENDING" ? "diwan" : command.ownerAgentId);
  // The first owner: if the command was assigned later by triage, the dispatch went to whoever held it first.
  timeline.push({
    at: command.createdAt,
    actorId: routed.id,
    actorName: routed.name,
    actorRole: routed.role,
    kind: "dispatched",
    label: command.triage?.status === "PENDING" ? "تم التوجيه إلى ريّان للفرز والإسناد" : "تم التوجيه إلى " + routed.name + (routed.role ? " — " + routed.role : ""),
    note: "",
  });
  for (const entry of history(command)) {
    const actor = trackingActor(entry.by);
    const { kind, label } = classify(entry, command);
    timeline.push({ at: entry.at, actorId: actor.id, actorName: actor.name, actorRole: actor.role, kind, label, note: entry.note + (entry.evidence && entry.evidence !== entry.note ? "\nالدليل: " + entry.evidence : "") });
  }
  if (command.status === "CLOSED" && command.closedAt && !timeline.some((item) => item.kind === "closed")) {
    const closer = [...history(command)].reverse().find((entry) => entry.by !== "system");
    const actor = trackingActor(closer?.by || command.ownerAgentId);
    timeline.push({ at: command.closedAt, actorId: actor.id, actorName: actor.name, actorRole: actor.role, kind: "closed", label: "تم إغلاق الأمر", note: "" });
  }
  return timeline;
}

const NOTE_ACTIONS = new Set(["note", "add_note", "progress", "evidence", "close", "block", "handoff", "set_eta", "assign", "reopen", "replan", "archived-step"]);

export function buildEmployeeNotes(command: ChairmanCommand): CommandEmployeeNote[] {
  const notes: CommandEmployeeNote[] = [];
  for (const entry of history(command)) {
    if (entry.by === "system") continue;
    if (!NOTE_ACTIONS.has(entry.action) && entry.by !== "owner") continue;
    const text = (entry.note || "").trim();
    const evidence = entry.evidence && entry.evidence.trim() && entry.evidence.trim() !== text ? entry.evidence.trim() : null;
    if (!text && !evidence) continue;
    const actor = trackingActor(entry.by);
    notes.push({ at: entry.at, actorId: actor.id, actorName: actor.name, actorRole: actor.role, action: entry.action, actionLabel: ACTION_LABELS[entry.action] || (entry.by === "owner" ? "قرار المالك" : "تحديث"), note: text, evidence });
  }
  return notes;
}

export function buildCommandTracking(command: ChairmanCommand, now = new Date()): CommandTracking {
  const holderId = currentHolderId(command);
  const holder = trackingActor(holderId);
  const since = holderSince(command, holderId);
  const end = command.status === "CLOSED" && command.closedAt ? Date.parse(command.closedAt) : now.getTime();
  const elapsedMs = Math.max(0, end - (Date.parse(since) || end));
  const stage = commandStage(command);
  const expected = command.expectedCompletionAt || command.dueAt || null;
  const closed = command.status === "CLOSED";
  const overdue = !closed && expected ? now.getTime() > Date.parse(expected) : false;
  return {
    referenceNumber: command.referenceNumber || null,
    currentHolder: { ...holder, since, elapsedLabel: elapsedLabel(elapsedMs) },
    stage,
    stageLabel: STAGE_LABELS[stage],
    expectedCompletionAt: closed ? (command.closedAt || expected) : expected,
    expectedCompletionSource: closed ? "closed" : command.expectedCompletionAt ? "employee" : "due",
    dueAt: command.dueAt,
    scheduleState: closed ? "closed" : overdue ? "overdue" : "on_track",
    scheduleLabel: closed ? "مغلق" : overdue ? "متأخر" : "على المسار",
    timeline: buildCommandTimeline(command),
    employeeNotes: buildEmployeeNotes(command),
  };
}

export function isKnownEmployee(agentId: string) {
  return COMPANY_AGENTS.some((agent) => agent.id === agentId && agent.id !== "owner");
}
