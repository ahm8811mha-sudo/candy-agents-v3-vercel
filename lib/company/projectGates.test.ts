import { describe, expect, it, vi } from "vitest";
import {
  canOverrideGate,
  computeProjectProgress,
  evaluateStepGate,
  normalizeContactCategory,
  normalizeStepPriority,
  stepPriorityToTaskPriority,
  transitionLifecycleStage,
  type GateStepInput,
} from "./projectGates";
import {
  ORVANTA_WEBHOOK_SIGNATURE_HEADER,
  dispatchProjectRevisionRequestedWebhook,
  dispatchProjectStudyApprovedWebhook,
  signCommandWebhookPayload,
} from "./commandWebhook";

describe("projectGates — Hard Gate Lock & Lifecycle Engine", () => {
  const baseSteps: GateStepInput[] = [
    { id: "g1-a", title: "التأسيس النظامي العام", status: "DONE", phaseOrder: 1, phaseLabel: "البوابة 1" },
    { id: "g1-b", title: "اعتماد الميزانية", status: "TODO", phaseOrder: 1, phaseLabel: "البوابة 1" },
    { id: "g2-a", title: "الهوية البصرية", status: "TODO", phaseOrder: 2, phaseLabel: "البوابة 2", dependsOnStepIds: ["g1-a"] },
    { id: "g3-a", title: "تجهيز المتجر", status: "TODO", phaseOrder: 3, phaseLabel: "البوابة 3" },
  ];

  it("keeps Phase 1 steps unlocked", () => {
    const res = evaluateStepGate(baseSteps[1], baseSteps, { stageGatingEnabled: true });
    expect(res.locked).toBe(false);
    expect(res.blockedByStepIds).toEqual([]);
  });

  it("locks Phase 2 and Phase 3 while Phase 1 has incomplete steps", () => {
    const g2 = evaluateStepGate(baseSteps[2], baseSteps, { stageGatingEnabled: true });
    expect(g2.locked).toBe(true);
    expect(g2.blockedByPhase).toBe(1);
    expect(g2.blockedByStepIds).toContain("g1-b");

    const g3 = evaluateStepGate(baseSteps[3], baseSteps, { stageGatingEnabled: true });
    expect(g3.locked).toBe(true);
    expect(g3.blockedByPhase).toBe(1);
  });

  it("unlocks Phase 2 once all Phase 1 steps are DONE, while keeping Phase 3 locked", () => {
    const updated = baseSteps.map((s) => (s.id === "g1-b" ? { ...s, status: "DONE" } : s));
    const g2 = evaluateStepGate(updated[2], updated, { stageGatingEnabled: true });
    expect(g2.locked).toBe(false);

    const g3 = evaluateStepGate(updated[3], updated, { stageGatingEnabled: true });
    expect(g3.locked).toBe(true);
    expect(g3.blockedByPhase).toBe(2);
    expect(g3.blockedByStepIds).toEqual(["g2-a"]);
  });

  it("enforces explicit dependsOnStepIds even inside the same phase", () => {
    const samePhase: GateStepInput[] = [
      { id: "s1", status: "TODO", phaseOrder: 1, phaseLabel: "البوابة 1" },
      { id: "s2", status: "TODO", phaseOrder: 1, phaseLabel: "البوابة 1", dependsOnStepIds: ["s1"] },
    ];
    const gate = evaluateStepGate(samePhase[1], samePhase, { stageGatingEnabled: true });
    expect(gate.locked).toBe(true);
    expect(gate.blockedByStepIds).toEqual(["s1"]);
  });

  it("ignores CANCELLED steps when computing gate blockers", () => {
    const withCancelled: GateStepInput[] = [
      { id: "g1-a", status: "DONE", phaseOrder: 1, phaseLabel: "البوابة 1" },
      { id: "g1-old", status: "CANCELLED", phaseOrder: 1, phaseLabel: "البوابة 1" },
      { id: "g2-a", status: "TODO", phaseOrder: 2, phaseLabel: "البوابة 2" },
    ];
    const g2 = evaluateStepGate(withCancelled[2], withCancelled, { stageGatingEnabled: true });
    expect(g2.locked).toBe(false);
  });

  it("restricts audited gate overrides strictly to owner and sultan with a valid reason", () => {
    expect(canOverrideGate("owner", "تجاوز عاجل بموافقة المالك")).toBe(true);
    expect(canOverrideGate("sultan", "موافقة تنفيذية استثنائية")).toBe(true);
    expect(canOverrideGate("owner", "قصير")).toBe(false);
    expect(canOverrideGate("noura", "سبب طويل لكن بدون صلاحية")).toBe(false);
    expect(canOverrideGate("fahad", "تجاوز غير مصرح به")).toBe(false);

    const overriddenStep: GateStepInput = {
      ...baseSteps[2],
      gateOverrideBy: "owner",
      gateOverrideReason: "تجاوز استثنائي موثّق",
    };
    expect(evaluateStepGate(overriddenStep, baseSteps, { stageGatingEnabled: true }).locked).toBe(false);
  });

  it("calculates per-phase and overall project progress automatically", () => {
    const progress = computeProjectProgress(baseSteps, { stageGatingEnabled: true });
    expect(progress.total).toBe(4);
    expect(progress.done).toBe(1);
    expect(progress.percent).toBe(25);
    expect(progress.phases).toHaveLength(3);
    expect(progress.phases[0]).toMatchObject({ phaseOrder: 1, total: 2, done: 1, percent: 50, locked: false });
    expect(progress.phases[1]).toMatchObject({ phaseOrder: 2, total: 1, done: 0, percent: 0, locked: true });
    expect(progress.phases[2]).toMatchObject({ phaseOrder: 3, total: 1, done: 0, percent: 0, locked: true });
  });

  it("transitions lifecycle stages safely", () => {
    expect(transitionLifecycleStage("STUDY_READY", "approve_study")).toBe("IN_EXECUTION");
    expect(transitionLifecycleStage("STUDY_READY", "request_revision")).toBe("REVISION_REQUESTED");
    expect(transitionLifecycleStage("IN_EXECUTION", "request_revision")).toBe("IN_EXECUTION");
    expect(transitionLifecycleStage("IN_EXECUTION", "reopen_study")).toBe("STUDY_READY");
    expect(transitionLifecycleStage("IN_EXECUTION", "complete_project")).toBe("COMPLETED");
  });

  it("normalizes priorities and contact categories", () => {
    expect(normalizeStepPriority("P1")).toBe("P1");
    expect(normalizeStepPriority("HIGH")).toBe("P1");
    expect(normalizeStepPriority("P3")).toBe("P3");
    expect(stepPriorityToTaskPriority("P1")).toBe("HIGH");
    expect(stepPriorityToTaskPriority("P2")).toBe("MEDIUM");
    expect(stepPriorityToTaskPriority("P3")).toBe("LOW");

    expect(normalizeContactCategory("executive")).toBe("executive");
    expect(normalizeContactCategory("vendor")).toBe("vendor");
    expect(normalizeContactCategory("unknown")).toBeNull();
  });

  it("dispatches signed webhooks for project study approval and directed revision with diwan copy", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const env = {
      ORVANTA_COMMAND_WEBHOOK_URL: "https://example.test/webhook",
      ORVANTA_COMMAND_WEBHOOK_SECRET: "test-secret-123",
    };

    const res1 = await dispatchProjectStudyApprovedWebhook(
      {
        projectId: "proj-1",
        projectName: "براند العبايات — سَمْت",
        approvedBy: "owner",
        approvedAt: "2026-12-21T03:00:00.000Z",
      },
      { env, fetchImpl: fetchMock as unknown as typeof fetch, timestampSeconds: 1766286000 },
    );
    expect(res1).toEqual({ sent: true, status: 200 });

    const res2 = await dispatchProjectRevisionRequestedWebhook(
      {
        projectId: "proj-1",
        projectName: "براند العبايات — سَمْت",
        revisionId: "prev-1",
        targetAgentId: "lama",
        instruction: "تحديث لون التغليف",
        createdAt: "2026-12-21T03:05:00.000Z",
      },
      { env, fetchImpl: fetchMock as unknown as typeof fetch, timestampSeconds: 1766286300 },
    );
    expect(res2).toEqual({ sent: true, status: 200 });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [, secondCallInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    const parsedBody = JSON.parse(String(secondCallInit.body));
    expect(parsedBody.event).toBe("project.revision.requested");
    expect(parsedBody.copyAgentId).toBe("diwan");
    expect(parsedBody.targetAgentId).toBe("lama");

    const headers = secondCallInit.headers as Record<string, string>;
    expect(headers[ORVANTA_WEBHOOK_SIGNATURE_HEADER]).toBe(
      signCommandWebhookPayload(String(secondCallInit.body), "test-secret-123", 1766286300),
    );
  });
});
