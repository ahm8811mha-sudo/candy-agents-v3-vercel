/**
 * Pure domain logic for Orvanta's Project Lifecycle & Stage-Gate System:
 * - 4-state project lifecycle: STUDY_READY -> REVISION_REQUESTED -> IN_EXECUTION -> COMPLETED
 * - Hard Gate Lock evaluation (phase ordering + explicit step dependencies)
 * - Audited gate override authorization (Owner or Sultan only, with mandatory reason)
 * - Automatic per-phase and overall project progress calculation
 *
 * Spend governance is strictly preserved: approving a study/project is a 0-SAR
 * administrative execution transition only. Any monetary spend (>0 SAR) still
 * requires the independent spend chain and OWNER_DECISION_REQUIRED gate.
 */

export type ProjectLifecycleStage =
  | "STUDY_READY"
  | "REVISION_REQUESTED"
  | "IN_EXECUTION"
  | "COMPLETED";

export type StepPriority = "P1" | "P2" | "P3";

export type ContactCategory = "executive" | "employee" | "client" | "vendor";

export type RevisionStatus = "OPEN" | "IN_PROGRESS" | "RESOLVED";

export type GateStepInput = {
  id: string;
  title?: string;
  status: string;
  phaseOrder: number;
  phaseLabel?: string | null;
  dependsOnStepIds?: string[];
  gateOverrideReason?: string | null;
  gateOverrideBy?: string | null;
  isDuplicate?: boolean;
};

export type StepGateEvaluation = {
  locked: boolean;
  blockedByPhase: number | null;
  blockedByPhaseLabel: string | null;
  blockedByStepIds: string[];
  reason: string | null;
};

export type PhaseProgressSummary = {
  phaseOrder: number;
  phaseLabel: string;
  total: number;
  done: number;
  percent: number;
  locked: boolean;
  blockedByPhase: number | null;
  blockedByPhaseLabel: string | null;
};

export type ProjectProgressSummary = {
  total: number;
  done: number;
  percent: number;
  phases: PhaseProgressSummary[];
};

export const LIFECYCLE_STAGE_LABELS: Record<ProjectLifecycleStage, string> = {
  STUDY_READY: "دراسة جاهزة للاعتماد",
  REVISION_REQUESTED: "تحت التعديل",
  IN_EXECUTION: "قيد التنفيذ",
  COMPLETED: "مكتمل",
};

export const PRIORITY_LABELS: Record<StepPriority, string> = {
  P1: "أولوية قصوى (P1)",
  P2: "أولوية متوسطة (P2)",
  P3: "أولوية عادية (P3)",
};

export const CONTACT_CATEGORY_LABELS: Record<ContactCategory, string> = {
  executive: "المسؤولون والإدارة العليا",
  employee: "فريق العمل والموظفون",
  client: "العملاء والشركاء",
  vendor: "مقدمو الخدمات والموردون",
};

export const ORVANTA_EMPLOYEE_OPTIONS: Array<{ id: string; name: string; role: string }> = [
  { id: "sultan", name: "سلطان", role: "الرئيس التنفيذي" },
  { id: "diwan", name: "ريّان", role: "المتابع الأول وضابط البوابات" },
  { id: "abdulrahman", name: "عبدالرحمن", role: "المدير المالي" },
  { id: "noura", name: "نورة", role: "التسويق والنمو" },
  { id: "fahad", name: "فهد", role: "العمليات والتقنية" },
  { id: "sara", name: "سارة", role: "المبيعات وتجربة العميل" },
  { id: "khalid", name: "خالد", role: "المشتريات والموردون" },
  { id: "majed", name: "ماجد", role: "الامتثال والعلاقات الحكومية" },
  { id: "rased", name: "راصد", role: "البحث والفرص" },
  { id: "ameen", name: "أمين", role: "السكرتارية والأرشيف" },
  { id: "hares", name: "حارس", role: "المخاطر والحوكمة" },
  { id: "lama", name: "لمى", role: "التصميم والهوية البصرية" },
];

export function normalizeLifecycleStage(raw: unknown): ProjectLifecycleStage {
  const value = String(raw || "").trim().toUpperCase();
  if (
    value === "STUDY_READY" ||
    value === "REVISION_REQUESTED" ||
    value === "IN_EXECUTION" ||
    value === "COMPLETED"
  ) {
    return value;
  }
  return "STUDY_READY";
}

export function normalizeStepPriority(raw: unknown): StepPriority {
  const value = String(raw || "").trim().toUpperCase();
  if (value === "P1" || value === "HIGH" || value === "URGENT") return "P1";
  if (value === "P3" || value === "LOW") return "P3";
  return "P2";
}

export function stepPriorityToTaskPriority(priority: StepPriority): "HIGH" | "MEDIUM" | "LOW" {
  if (priority === "P1") return "HIGH";
  if (priority === "P3") return "LOW";
  return "MEDIUM";
}

export function normalizeContactCategory(raw: unknown): ContactCategory | null {
  const value = String(raw || "").trim().toLowerCase();
  if (value === "executive" || value === "employee" || value === "client" || value === "vendor") {
    return value;
  }
  return null;
}

export function isStepDone(status: string): boolean {
  return String(status || "").trim().toUpperCase() === "DONE";
}

export function isStepActiveForGate(step: GateStepInput): boolean {
  if (step.isDuplicate) return false;
  const st = String(step.status || "").trim().toUpperCase();
  return st !== "CANCELLED";
}

/**
 * Evaluates whether a step is locked by the Hard Gate Lock.
 * A step is LOCKED if:
 *  1) Any step listed in `dependsOnStepIds` is active and not DONE, OR
 *  2) Stage gating is enabled AND any active step in an earlier `phaseOrder < step.phaseOrder` is not DONE.
 * If the step already has a valid audited gate override recorded (`gateOverrideReason` + `gateOverrideBy`),
 * it is treated as unlocked.
 */
export function evaluateStepGate(
  step: GateStepInput,
  allSteps: GateStepInput[],
  options: { stageGatingEnabled?: boolean } = {},
): StepGateEvaluation {
  if (
    step.gateOverrideReason &&
    step.gateOverrideReason.trim().length >= 5 &&
    (step.gateOverrideBy === "owner" || step.gateOverrideBy === "sultan")
  ) {
    return {
      locked: false,
      blockedByPhase: null,
      blockedByPhaseLabel: null,
      blockedByStepIds: [],
      reason: null,
    };
  }

  const activeSteps = allSteps.filter(isStepActiveForGate);
  const byId = new Map<string, GateStepInput>();
  for (const s of activeSteps) byId.set(s.id, s);

  const blockedIds = new Set<string>();
  let earliestBlockingPhase: number | null = null;
  let earliestBlockingPhaseLabel: string | null = null;

  // 1) Explicit step dependencies
  for (const depId of step.dependsOnStepIds || []) {
    const dep = byId.get(depId);
    if (dep && !isStepDone(dep.status)) {
      blockedIds.add(dep.id);
      if (earliestBlockingPhase === null || dep.phaseOrder < earliestBlockingPhase) {
        earliestBlockingPhase = dep.phaseOrder;
        earliestBlockingPhaseLabel = dep.phaseLabel || `البوابة ${dep.phaseOrder}`;
      }
    }
  }

  // 2) Sequential stage-gate enforcement
  const hasMultiplePhases = activeSteps.some((s) => (s.phaseOrder || 1) > 1);
  const stageGatingEnabled = options.stageGatingEnabled ?? hasMultiplePhases;
  const currentPhase = Math.max(1, Number(step.phaseOrder || 1));

  if (stageGatingEnabled && currentPhase > 1) {
    for (const other of activeSteps) {
      const otherPhase = Math.max(1, Number(other.phaseOrder || 1));
      if (otherPhase < currentPhase && !isStepDone(other.status)) {
        blockedIds.add(other.id);
        if (earliestBlockingPhase === null || otherPhase < earliestBlockingPhase) {
          earliestBlockingPhase = otherPhase;
          earliestBlockingPhaseLabel = other.phaseLabel || `البوابة ${otherPhase}`;
        }
      }
    }
  }

  if (blockedIds.size === 0) {
    return {
      locked: false,
      blockedByPhase: null,
      blockedByPhaseLabel: null,
      blockedByStepIds: [],
      reason: null,
    };
  }

  const blockedByStepIds = Array.from(blockedIds);
  const label = earliestBlockingPhaseLabel || (earliestBlockingPhase ? `البوابة ${earliestBlockingPhase}` : "المتطلب السابق");
  return {
    locked: true,
    blockedByPhase: earliestBlockingPhase,
    blockedByPhaseLabel: label,
    blockedByStepIds,
    reason: `مقفلة — بانتظار إغلاق ${label} أولاً (${blockedByStepIds.length} خطوة متبقية).`,
  };
}

/**
 * Only the Owner (Ahmad) or CEO (Sultan) may override a Hard Gate Lock,
 * and only with a documented non-empty reason (at least 5 characters).
 */
export function canOverrideGate(actorId: string, overrideReason?: string | null): boolean {
  const actor = String(actorId || "").trim().toLowerCase();
  if (actor !== "owner" && actor !== "sultan") return false;
  return typeof overrideReason === "string" && overrideReason.trim().length >= 5;
}

/**
 * Computes per-phase completion % and overall project execution progress %.
 */
export function computeProjectProgress(
  steps: GateStepInput[],
  options: { stageGatingEnabled?: boolean } = {},
): ProjectProgressSummary {
  const active = steps.filter(isStepActiveForGate);
  const total = active.length;
  const done = active.filter((s) => isStepDone(s.status)).length;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;

  const phaseMap = new Map<number, { label: string; steps: GateStepInput[] }>();
  for (const s of active) {
    const order = Math.max(1, Number(s.phaseOrder || 1));
    const existing = phaseMap.get(order);
    if (existing) {
      existing.steps.push(s);
      if (!existing.label && s.phaseLabel) existing.label = s.phaseLabel;
    } else {
      phaseMap.set(order, {
        label: s.phaseLabel || `البوابة ${order}`,
        steps: [s],
      });
    }
  }

  const phases: PhaseProgressSummary[] = Array.from(phaseMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([phaseOrder, group]) => {
      const pTotal = group.steps.length;
      const pDone = group.steps.filter((s) => isStepDone(s.status)).length;
      const pPercent = pTotal > 0 ? Math.round((pDone / pTotal) * 100) : 0;
      const sampleGate = evaluateStepGate(
        { id: `__phase_${phaseOrder}`, status: "TODO", phaseOrder, phaseLabel: group.label },
        active,
        options,
      );
      return {
        phaseOrder,
        phaseLabel: group.label,
        total: pTotal,
        done: pDone,
        percent: pPercent,
        locked: sampleGate.locked,
        blockedByPhase: sampleGate.blockedByPhase,
        blockedByPhaseLabel: sampleGate.blockedByPhaseLabel,
      };
    });

  return { total, done, percent, phases };
}

export type LifecycleTransitionAction =
  | "approve_study"
  | "request_revision"
  | "reopen_study"
  | "complete_project";

export function transitionLifecycleStage(
  current: ProjectLifecycleStage,
  action: LifecycleTransitionAction,
): ProjectLifecycleStage {
  switch (action) {
    case "approve_study":
      return "IN_EXECUTION";
    case "request_revision":
      return current === "STUDY_READY" || current === "REVISION_REQUESTED"
        ? "REVISION_REQUESTED"
        : current;
    case "reopen_study":
      return "STUDY_READY";
    case "complete_project":
      return "COMPLETED";
  }
}

export class GateLockedError extends Error {
  readonly code = "GATE_LOCKED";
  readonly gate: StepGateEvaluation;
  constructor(gate: StepGateEvaluation) {
    super(gate.reason || "الخطوة مقفلة بانتظار إغلاق البوابة السابقة.");
    this.name = "GateLockedError";
    this.gate = gate;
  }
}
