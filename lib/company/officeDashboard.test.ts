import { describe, expect, it } from "vitest";
import { buildOfficeDashboard, weekBaseline, type ReportProject } from "./officeDashboard";
import type { ProjectStepView } from "./projectSteps";
import type { SpendQueueItem } from "./spendQueue";

const now = new Date("2026-12-05T09:00:00Z");
const step = (over: Partial<ProjectStepView>): ProjectStepView => ({
  id: "s", title: "خطوة", status: "TODO", ownerRole: null, agent: "khalid", dueDate: null, overdue: false, spend: false, realWorld: false, progress: 0,
  duplicateOf: null, output: null, outputBy: null, outputAt: null, state: "IN_PROGRESS", heldBy: null, heldAt: null, holdNote: null, approvalId: null,
  escalatedOn: null, escalations: 0, updatedAt: "2026-12-01T00:00:00Z", requiresChairman: null, awaitingChairman: null, waitingOn: "بانتظار تنفيذ خالد", evidence: null, reviewedBy: null, description: null, acceptanceCriteria: [], dueRule: null, chairmanActs: [], lastProgressNote: null, preparedMessage: null, ...over,
});
const project = (over: Partial<ReportProject>): ReportProject => ({ id: "p5", number: 5, name: "أمازون", status: "ACTIVE", progress: 88, counts: { total: 0, open: 0, stuck: 0, overdue: 0, done: 0 }, steps: [], ...over });
const spend = (over: Partial<SpendQueueItem>): SpendQueueItem => ({
  id: "apr-1", subject: "صرف", amountSAR: 500, stage: "owner", holder: "owner", holderName: "رئيس مجلس الإدارة", createdAt: "2026-12-01T00:00:00Z", ageHours: 0,
  stageSince: "2026-12-04T00:00:00Z", stageAgeHours: 33, slaHours: 48, stuck: false, overdueHours: 0, returned: false, escalations: 0, lastEscalatedAt: null,
  projectId: "p5", fileHref: "/spend/apr-1", actionPath: null, ...over,
});

describe("office dashboard", () => {
  const report = {
    totals: { projects: 3, stuckSteps: 1, overdueSteps: 1 },
    projects: [
      project({ steps: [
        step({ id: "h", status: "ON_HOLD", heldBy: "sultan", heldAt: "2026-11-29T10:00:00Z", holdNote: "متوقفة بقرار سلطان 29/11" }),
        step({ id: "o", status: "TODO", overdue: true, dueDate: "2026-12-01", escalations: 2, escalatedOn: "2026-12-05" }),
        step({ id: "r", status: "REVIEW", state: "PLAN_READY", realWorld: true, requiresChairman: "external_send", awaitingChairman: "external_send" }),
        step({ id: "w", status: "IN_PROGRESS", state: "IN_PROGRESS", realWorld: true, agent: "fahad", waitingOn: "بانتظار تنفيذ فهد" }),
        step({ id: "d", status: "DONE", state: "INTERNAL_DONE", duplicateOf: "o" }),
      ] }),
      project({ id: "p3", number: 3, progress: 50 }),
      project({ id: "p7", number: 7, status: "RESULTS_READY", progress: 100 }),
    ],
  };
  const commands = [{ id: "cmd-1", text: "أمر", status: "AWAITING_CHAIRMAN", updatedAt: "2026-12-04T00:00:00Z", ownerAgentId: "sultan" }];

  it("counts come from the same lists the bridge uses", () => {
    const d = buildOfficeDashboard({ report, spendQueue: [spend({}), spend({ id: "apr-2", holder: "abdulrahman", stage: "finance", stuck: true, overdueHours: 5 })], commands, now });
    expect(d.values).toEqual({ activeProjects: 2, progress: 69, overdueSteps: 1, stuckSteps: 1, awaitingChairman: 2, openSpend: 2 });
    expect(d.kpis.every((k) => k.delta === null)).toBe(true);
    expect(d.history.baselineDate).toBeNull();
  });

  it("needs-action lists owner spend, commands and only steps in his three categories, each with a real link", () => {
    const d = buildOfficeDashboard({ report, spendQueue: [spend({})], commands, now });
    expect(d.needsAction.map((a) => [a.kind, a.href])).toEqual([["spend", "/spend/apr-1"], ["command", "/commands#cmd-1"], ["proof", "/projects?project=p5"]]);
    expect(d.needsAction.find((a) => a.kind === "proof")!.hrefLabel).toBe("اعتماد الإرسال");
    // A real-world step outside his categories is its owner's, labelled for the owner.
    expect(d.needsAction.some((a) => a.id === "w")).toBe(false);
    expect(d.projects[0].steps.find((s) => s.id === "w")!.statusLabel).toBe("بانتظار تنفيذ فهد");
  });

  it("a reviewed policy submitted by Sultan waits in needs-action with a link, and counts as awaiting the chairman", () => {
    const policies = [{ id: "pol-t-it", departmentName: "التقنية والأمن", title: "سياسة", version: 2, submittedAt: "2026-12-05T02:00:00Z", reviewedByName: "حارس" }];
    const d = buildOfficeDashboard({ report, spendQueue: [], commands: [], policies, now });
    expect(d.needsAction.find((a) => a.kind === "policy")).toMatchObject({ id: "pol-t-it", href: "/policies/pol-t-it" });
    expect(d.values.awaitingChairman).toBe(1);
  });

  it("shows held steps with their note, apart from overdue ones", () => {
    const d = buildOfficeDashboard({ report, spendQueue: [], commands: [], now });
    const held = d.stuck.find((s) => s.id === "h")!;
    expect(held.reason).toBe("held");
    expect(held.tone).toBe("wait");
    expect(held.note).toBe("متوقفة بقرار سلطان 29/11");
    expect(held.ownerName).not.toBe("khalid");
    const late = d.stuck.find((s) => s.id === "o")!;
    expect(late.reason).toBe("overdue");
    expect(late.tone).toBe("late");
    expect(d.stuck.some((s) => s.id === "d")).toBe(false);
  });

  it("drill-down links every step to a real page and lists linked spend", () => {
    const d = buildOfficeDashboard({ report, spendQueue: [spend({})], commands: [], now });
    const p5 = d.projects.find((p) => p.id === "p5")!;
    expect(p5.steps.every((s) => s.href.startsWith("/projects?project=") || s.href.startsWith("/spend/"))).toBe(true);
    expect(p5.spend[0].href).toBe("/spend/apr-1");
    expect(d.projects[0].active).toBe(true);
  });

  it("week-over-week delta only from a snapshot 6 to 8 days old", () => {
    expect(weekBaseline([{ date: "2026-12-02", values: {} }], now)).toBeNull();
    const d = buildOfficeDashboard({ report, spendQueue: [], commands: [], now, snapshots: [{ date: "2026-11-28", values: { overdueSteps: 4, activeProjects: 2 } }, { date: "2026-11-20", values: { overdueSteps: 9 } }] });
    expect(d.history.baselineDate).toBe("2026-11-28");
    expect(d.kpis.find((k) => k.key === "overdueSteps")!.delta).toBe(-3);
    expect(d.kpis.find((k) => k.key === "activeProjects")!.delta).toBe(0);
    expect(d.kpis.find((k) => k.key === "openSpend")!.delta).toBeNull();
  });

  it("shows a step waiting on an external reply in the stuck queue with its age, and its prepared message to the Chairman", () => {
    const r = { totals: { projects: 1, stuckSteps: 0, overdueSteps: 0 }, projects: [project({ id: "p7", number: 7, steps: [
      step({ id: "x", status: "IN_PROGRESS", realWorld: true, dueRule: { kind: "event", text: "رد المصنع + 5 أيام عمل", stage: "awaiting_reply", workingDaysAfterReply: 5, sendApprovedAt: "2026-11-27T08:00:00Z" } }),
      step({ id: "m", status: "REVIEW", state: "PLAN_READY", realWorld: true, awaitingChairman: "external_send", requiresChairman: "external_send", preparedMessage: "السلام عليكم، نود عرض شراكة…" }),
    ] })] };
    const d = buildOfficeDashboard({ report: r, spendQueue: [], commands: [], now });
    const ext = d.stuck.find((s) => s.id === "x")!;
    expect(ext.reason).toBe("external");
    expect(ext.reasonLabel).toBe("بانتظار رد خارجي منذ 8 يوم");
    expect(ext.tone).toBe("late");
    expect(d.needsAction.find((a) => a.id === "m")!.detail).toContain("الرسالة الجاهزة: السلام عليكم");
  });
});

