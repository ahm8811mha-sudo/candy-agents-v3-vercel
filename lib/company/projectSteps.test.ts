import { describe, expect, it } from "vitest";
import { evidenceProblems, findDuplicateSteps, isOverdueStep, OWNER_POLICY_NOTE, planPolicyMigration, planProgress, planStepSweep, readDueRule, sameWork, stepAgent, stepEvidence, stepWaitingOn, type StepRow } from "./projectSteps";

const step = (id: string, title: string, owner_role: string, extra: Partial<StepRow> = {}): StepRow => ({
  id, project_id: "p5", title, owner_role, status: "BLOCKED", due_date: "2026-08-20", metadata: {}, ...extra,
});

// The 13 steps of project #5 as they stood on 2026-11-24.
const project5: StepRow[] = [
  step("t1", "مراجعة الأداء والتدقيق المالي", "Risk Manager"),
  step("t2", "مقارنة النماذج المالية", "CFO"),
  step("t3", "بناء اقتصاديات الوحدة", "CFO"),
  step("t4", "تأهيل الموردين", "Operations Manager"),
  step("t5", "إعداد حساب أمازون وربط المنتجات (FBM)", "Operations Manager"),
  step("t6", "تعريف العميل وعرض القيمة", "Marketing Director"),
  step("t7", "إعداد حساب أمازون وربط الكتالوج", "Supply Chain Manager"),
  step("t8", "إعداد نموذج التسويق بالعمولة", "Risk Manager"),
  step("t9", "تثبيت بوابة الصرف", "CFO"),
  step("t10", "تشغيل اختبار الطلب", "Marketing Director"),
  step("t11", "تأهيل الموردين وفحص العينات", "Supply Chain Manager"),
  step("t12", "إعداد قائمة المنتجات التجريبية", "Marketing Director"),
  step("t13", "الفحص القانوني والامتثال", "Risk Manager"),
];

describe("project steps", () => {
  it("routes each owning role to an employee", () => {
    expect(stepAgent(project5[1])).toBe("abdulrahman");
    expect(stepAgent(project5[0])).toBe("hares");
    expect(stepAgent(project5[3])).toBe("fahad");
    expect(stepAgent(project5[5])).toBe("noura");
    expect(stepAgent(project5[6])).toBe("khalid");
    expect(stepAgent({ owner_role: "CFO", metadata: { assignedAgent: "sara" } })).toBe("sara");
  });

  it("merges the two duplicate pairs of project #5 and keeps the specific title", () => {
    const pairs = findDuplicateSteps(project5).map((pair) => [pair.keep.id, pair.drop.id]);
    expect(pairs).toEqual(expect.arrayContaining([["t5", "t7"], ["t11", "t4"]]));
    expect(pairs).toHaveLength(2);
  });

  it("does not merge different work", () => {
    expect(sameWork("مقارنة النماذج المالية", "بناء اقتصاديات الوحدة")).toBe(false);
    expect(sameWork("تعريف العميل وعرض القيمة", "تشغيل اختبار الطلب")).toBe(false);
  });

  it("releases every no-spend step and sends only money to the spend chain", () => {
    const withSpend = [...project5, step("t14", "شراء عينات", "Supply Chain Manager", { metadata: { requiresFunding: true, estimatedCostSAR: 800 } })];
    const plan = planStepSweep(withSpend, "2026-11-24");
    expect(plan.release).toHaveLength(11);
    expect(plan.toFunding.map((item) => item.id)).toEqual(["t14"]);
    expect(plan.duplicates).toHaveLength(2);
    // Released steps that are past due are escalated at once.
    expect(plan.overdue.length).toBe(12);
  });

  it("counts BLOCKED steps as overdue, but not real-world steps waiting on the owner", () => {
    expect(isOverdueStep({ status: "BLOCKED", due_date: "2026-08-01", metadata: {} }, "2026-11-24")).toBe(true);
    expect(isOverdueStep({ status: "REVIEW", due_date: "2026-08-01", metadata: { awaitingChairman: "legal_signature" } }, "2026-11-24")).toBe(false);
    // Under the 5/12 policy a step merely "ready for the owner" is the employee's and runs late.
    expect(isOverdueStep({ status: "REVIEW", due_date: "2026-08-01", metadata: { readyForOwner: true } }, "2026-11-24")).toBe(true);
    expect(isOverdueStep({ status: "DONE", due_date: "2026-08-01", metadata: {} }, "2026-11-24")).toBe(false);
  });

  it("leaves a step on manual hold alone", () => {
    const plan = planStepSweep([step("h", "دراسة", "CFO", { metadata: { manualHold: true } })], "2026-11-24");
    expect(plan.release).toHaveLength(0);
  });
});

describe("steps added on purpose", () => {
  it("never merges a keepSeparate step into a similar one", () => {
    const done = step("a", "مراجعة الامتثال والعقود", "Risk", { status: "DONE" });
    const added = step("b", "مراجعة الامتثال والعقود للمورد", "Risk", { status: "TODO", metadata: { keepSeparate: true } });
    expect(findDuplicateSteps([done, added])).toEqual([]);
    expect(findDuplicateSteps([done, { ...added, metadata: {} }]).length).toBe(1);
  });
  it("routes an added step to its assigned employee", () => {
    expect(stepAgent({ owner_role: "Legal & Compliance", metadata: { assignedAgent: "majed" } })).toBe("majed");
    expect(stepAgent({ owner_role: "Executive Office", metadata: { assignedAgent: "diwan" } })).toBe("diwan");
  });
});

describe("project budget display", () => {
  it("an active project with an old rejected budget reads as active, 0 SAR approved", async () => {
    const { projectBudgetState } = await import("./projectSteps");
    const state = projectBudgetState({ status: "ACTIVE", approval_status: "REJECTED", budget: 5000, approved_budget: 0 });
    expect(state.state).toBe("NOT_APPROVED");
    expect(state.approvedSAR).toBe(0);
    expect(state.label).toContain("نشط");
    expect(state.label).not.toContain("REJECTED");
    expect(projectBudgetState({ status: "ACTIVE", approval_status: "APPROVED", budget: 800, approved_budget: 800 }, { id: "od-test" }).approvedSAR).toBe(800);
  });
});

describe("step submit and approval", () => {
  it("a submit asking for completed/100 is read back as not applied, with the reason", async () => {
    const { explainSubmit } = await import("./projectSteps");
    const out = explainSubmit({ status: "completed", progress: 100 }, { status: "REVIEW", progress: 60, realWorld: true });
    expect(out.statusUnchangedAsRequested).toBe(true);
    expect(out.ignored).toEqual(["status=completed", "progress=100"]);
    expect(out.applied).toEqual({ status: "REVIEW", progress: 60 });
    expect(out.message).toContain("لم يُطبَّق");
    expect(out.message).toContain("رئيس المجلس");
  });
  it("a plain submit reports what happened without inventing an ignored field", async () => {
    const { explainSubmit } = await import("./projectSteps");
    const out = explainSubmit({}, { status: "REVIEW", progress: 90, realWorld: false });
    expect(out.statusUnchangedAsRequested).toBe(false);
    expect(out.ignored).toEqual([]);
    expect(out.message).toContain("approve");
    expect(explainSubmit({ status: "review", ignoredFields: ["percent"] }, { status: "REVIEW", progress: 90, realWorld: false }).ignored).toEqual(["percent"]);
  });
  it("only Sultan and the project's lead approve steps", async () => {
    const { stepApprovers } = await import("./projectSteps");
    expect([...stepApprovers({})]).toEqual(["sultan"]);
    expect(stepApprovers({ metadata: { leadAgent: "fahad" } }).has("fahad")).toBe(true);
    expect(stepApprovers({ lead_agent: "khalid" }).has("noura")).toBe(false);
  });
});

describe("held steps", () => {
  it("a step held by decision is never overdue", async () => {
    const { isOverdueStep } = await import("./projectSteps");
    expect(isOverdueStep({ status: "ON_HOLD", due_date: "2026-11-01", metadata: { heldBy: "sultan" } }, "2026-11-29")).toBe(false);
    expect(isOverdueStep({ status: "IN_PROGRESS", due_date: "2026-11-01", metadata: {} }, "2026-11-29")).toBe(true);
  });
});

describe("owner-execution policy 5/12", () => {
  const legacy = (id: string, title: string, agent: string, extra: Partial<StepRow> = {}): StepRow => ({
    id, project_id: "p7", title, owner_role: null, status: "REVIEW", progress_percent: 60, due_date: "2026-09-05",
    metadata: { executionKind: "REAL_WORLD", readyForOwner: true, assignedAgent: agent }, ...extra,
  });

  it("moves a step that waited on the Chairman's proof back to its owner with a fresh due date", () => {
    const plan = planPolicyMigration(legacy("s1", "اختيار المصنع والمنتجات", "fahad"), "2026-12-05")!;
    expect(plan.waitsOnChairman).toBe(false);
    expect(plan.chairmanCategory).toBeNull();
    expect(plan.from).toEqual({ status: "REVIEW", progress: 60, dueDate: "2026-09-05" });
    expect(plan.to).toEqual({ status: "IN_PROGRESS", progress: 50, dueDate: "2026-12-08" });
    expect(OWNER_POLICY_NOTE).toBe("التنفيذ على المسؤول — سياسة 5/12");
  });

  it("keeps a prepared legal step waiting on the Chairman, and returns an unprepared one to its owner", () => {
    const unprepared = planPolicyMigration(legacy("s2", "مراجعة الامتثال والتعاقد", "hares"), "2026-12-05")!;
    expect(unprepared.chairmanCategory).toBe("legal_signature");
    expect(unprepared.waitsOnChairman).toBe(false);
    expect(unprepared.to.status).toBe("IN_PROGRESS");
    const prepared = planPolicyMigration(legacy("s3", "مراجعة الامتثال والتعاقد", "hares", { metadata: { executionKind: "REAL_WORLD", readyForOwner: true, assignedAgent: "hares", output: "مسودة العقد جاهزة للتوقيع مع كل البنود المراجعة والملاحق" } }), "2026-12-05")!;
    expect(prepared.waitsOnChairman).toBe(true);
    expect(prepared.to.status).toBe("REVIEW");
  });

  it("never touches held, spend, closed, internal or already-migrated steps, and never marks DONE", () => {
    expect(planPolicyMigration(legacy("h", "تشغيل اختبار الطلب", "noura", { status: "ON_HOLD" }))).toBeNull();
    expect(planPolicyMigration(legacy("f", "عينات", "khalid", { status: "WAITING_FUNDING" }))).toBeNull();
    expect(planPolicyMigration(legacy("d", "تم", "khalid", { status: "DONE" }))).toBeNull();
    expect(planPolicyMigration(legacy("i", "تحليل", "khalid", { metadata: { readyForOwner: true } }))).toBeNull();
    expect(planPolicyMigration(legacy("m", "تحليل", "khalid", { metadata: { executionKind: "REAL_WORLD", readyForOwner: true, policy0512: {} } }))).toBeNull();
    const plan = planPolicyMigration(legacy("z", "إطلاق التجربة الميدانية", "hares", { progress_percent: 0 }), "2026-12-05")!;
    expect(plan.to.status).toBe("TODO");
  });

  it("requires real evidence: what was done, a date that is not in the future, and a link, file or note", () => {
    expect(evidenceProblems({ summary: "اختير مصنع الراشد ووقّع محضر الاختيار", doneOn: "2026-12-05", links: ["https://example.com/x"] }, "2026-12-05")).toEqual([]);
    expect(evidenceProblems({ summary: "تم", doneOn: "2026-12-05", notes: "ملاحظة كافية الطول" }, "2026-12-05")).toHaveLength(1);
    expect(evidenceProblems({ summary: "اختير مصنع الراشد ووقّع محضر الاختيار", doneOn: "2026-12-09", files: ["a.pdf"] }, "2026-12-05")).toHaveLength(1);
    expect(evidenceProblems({ summary: "اختير مصنع الراشد ووقّع محضر الاختيار", doneOn: "2026-12-05" }, "2026-12-05")).toHaveLength(1);
    expect(evidenceProblems(null, "2026-12-05").length).toBe(3);
  });

  it("labels who a step waits on in owner-facing words", () => {
    expect(stepWaitingOn(legacy("a", "اختيار المصنع", "fahad", { status: "IN_PROGRESS" }))).toBe("بانتظار تنفيذ فهد");
    expect(stepWaitingOn(legacy("b", "التواصل مع المصانع", "khalid", { metadata: { executionKind: "REAL_WORLD", assignedAgent: "khalid", awaitingChairman: "external_send" } }))).toContain("الإرسال الخارجي ينتظر موافقة رئيس المجلس");
  });
});

describe("progress notes, stored evidence and event-based due dates", () => {
  it("applies progress within 0–95 and reads back what it did not apply", () => {
    const a = planProgress({ status: "IN_PROGRESS", progress: 50, awaitingChairman: false }, { progress: 70 });
    expect(a).toEqual({ status: "IN_PROGRESS", progress: 70, ignored: [] });
    const b = planProgress({ status: "IN_PROGRESS", progress: 50, awaitingChairman: false }, { progress: 100, requestedStatus: "DONE", ignoredFields: ["percent"] });
    expect(b.progress).toBe(95);
    expect(b.status).toBe("IN_PROGRESS");
    expect(b.ignored[0]).toBe("percent");
    expect(b.ignored.some((i) => i.startsWith("progress=100"))).toBe(true);
    expect(b.ignored.some((i) => i.startsWith("status=DONE"))).toBe(true);
    const c = planProgress({ status: "TODO", progress: 0, awaitingChairman: false }, {});
    expect(c).toEqual({ status: "IN_PROGRESS", progress: 10, ignored: [] });
    const d = planProgress({ status: "REVIEW", progress: 60, awaitingChairman: true }, { progress: 80 });
    expect(d.progress).toBe(60);
    expect(d.ignored).toHaveLength(1);
    expect(planProgress({ status: "IN_PROGRESS", progress: 50, awaitingChairman: false }, { progress: 50, requestedStatus: "in_progress" }).ignored).toEqual([]);
  });

  it("projects the stored evidence on a step prepared for the Chairman, not only on a closed one", () => {
    const prepared = stepEvidence({ status: "REVIEW", metadata: { requiresChairman: "legal_signature", awaitingChairman: "legal_signature", preparedBy: "hares", evidence: { summary: "مراجعة الامتثال ومسودة الاتفاقية جاهزة للتوقيع", doneOn: "2026-12-05", links: [], files: ["/workspace/x.md"], by: "hares", at: "2026-12-04T23:30:00Z" } } })!;
    expect(prepared.summary).toContain("مسودة الاتفاقية");
    expect(prepared.closedStep).toBe(false);
    expect(prepared.files).toEqual(["/workspace/x.md"]);
    expect(stepEvidence({ status: "IN_PROGRESS", metadata: {} })).toBeNull();
  });

  it("validates doneOn against the Riyadh date", () => {
    // Called with no explicit day, "today" is Riyadh's: a Riyadh date one day ahead of UTC is not "in the future".
    expect(evidenceProblems({ summary: "اختير مصنع الراشد ووقّع محضر الاختيار", doneOn: "2026-12-05", notes: "ملاحظة كافية الطول" }, "2026-12-05")).toEqual([]);
  });

  it("reads an event-based due rule and says what the step waits on", () => {
    const task: StepRow = { id: "e", project_id: "p7", title: "اختيار المصنع", status: "IN_PROGRESS", due_date: null, owner_role: null,
      metadata: { executionKind: "REAL_WORLD", assignedAgent: "fahad", dueRule: { kind: "event", text: "اعتماد الإرسال ← رد المصنع ← +5 أيام عمل", stage: "awaiting_reply", workingDaysAfterReply: 5, sendApprovedAt: "2026-12-06T08:00:00Z" } } };
    expect(readDueRule(task)!.stage).toBe("awaiting_reply");
    expect(stepWaitingOn(task)).toContain("بانتظار رد الطرف الخارجي");
    expect(isOverdueStep(task, "2026-12-30")).toBe(false);
    expect(readDueRule({ metadata: { dueRule: { kind: "other" } } })).toBeNull();
  });
});
