import { describe, expect, it } from "vitest";
import {
  classifyExecutionKind,
  confirmationProof,
  isOwnerConfirmed,
  isRealWorldTask,
  summarizeExecutionHonesty,
  taskExecutionState, awaitingChairman, chairmanCategory, isEmployeeExecuted } from "@/lib/company/executionHonesty";

describe("classifyExecutionKind", () => {
  it("marks funding-bearing steps as REAL_WORLD regardless of wording", () => {
    expect(classifyExecutionKind({ title: "تحليل السوق", requiresFunding: true })).toBe("REAL_WORLD");
    expect(classifyExecutionKind({ title: "تحليل السوق", estimatedCostSAR: 500 })).toBe("REAL_WORLD");
  });

  it("detects real-world Arabic keywords (commercial registration, bank, fees)", () => {
    expect(classifyExecutionKind({ title: "إصدار السجل التجاري" })).toBe("REAL_WORLD");
    expect(classifyExecutionKind({ title: "فتح حساب بنكي للشركة" })).toBe("REAL_WORLD");
    expect(classifyExecutionKind({ title: "متابعة", description: "سداد رسوم الترخيص" })).toBe("REAL_WORLD");
    expect(classifyExecutionKind({ title: "توقيع عقد التوريد" })).toBe("REAL_WORLD");
  });

  it("keeps analysis and documents INTERNAL", () => {
    expect(classifyExecutionKind({ title: "تحليل المنافسين" })).toBe("INTERNAL");
    expect(classifyExecutionKind({ title: "إعداد مذكرة القرار", description: "ملخص تنفيذي" })).toBe("INTERNAL");
  });
});

describe("taskExecutionState", () => {
  it("a real-world task is only REAL_DONE with the owner's evidence or the Chairman's confirmation", () => {
    const base = { metadata: { executionKind: "REAL_WORLD" } };
    expect(taskExecutionState({ ...base, status: "DONE" })).toBe("IN_PROGRESS");
    const evidence = { executedBy: "fahad", evidenceNote: "اختير المصنع ووثّق القرار", evidenceDoneOn: "2026-12-05" };
    expect(taskExecutionState({ status: "DONE", metadata: { executionKind: "REAL_WORLD", ...evidence } })).toBe("REAL_DONE");
    // The Chairman's categories never close on the employee's evidence alone.
    expect(taskExecutionState({ status: "DONE", metadata: { executionKind: "REAL_WORLD", requiresChairman: "legal_signature", ...evidence } })).toBe("IN_PROGRESS");
    expect(taskExecutionState({ status: "DONE", metadata: { executionKind: "REAL_WORLD", ownerConfirmed: true } })).toBe("REAL_DONE");
    expect(taskExecutionState({ status: "DONE", metadata: { executionKind: "REAL_WORLD", ownerConfirmed: "true" } })).toBe("REAL_DONE");
  });

  it("only a step waiting on one of the Chairman's three categories reads as plan-ready", () => {
    expect(taskExecutionState({ status: "REVIEW", metadata: { executionKind: "REAL_WORLD", readyForOwner: true } })).toBe("IN_PROGRESS");
    expect(taskExecutionState({ status: "REVIEW", metadata: { executionKind: "REAL_WORLD", awaitingChairman: "external_send" } })).toBe("PLAN_READY");
  });

  it("classifies the Chairman's categories", () => {
    expect(chairmanCategory({ title: "اختيار المصنع والمنتجات" })).toBeNull();
    expect(chairmanCategory({ title: "إطلاق التجربة الميدانية" })).toBeNull();
    expect(chairmanCategory({ title: "مراجعة الامتثال والتعاقد" })).toBe("legal_signature");
    expect(chairmanCategory({ title: "التواصل مع المصانع الخمسة" })).toBe("external_send");
    expect(chairmanCategory({ title: "عينات", metadata: { estimatedCostSAR: 500 } })).toBe("spend");
    expect(chairmanCategory({ title: "مراجعة الامتثال والتعاقد", metadata: { requiresChairman: "none" } })).toBeNull();
    expect(chairmanCategory({ title: "تحليل", metadata: { requiresChairman: "external_send" } })).toBe("external_send");
  });

  it("employee evidence needs who, a real note and is refused for the Chairman's categories", () => {
    expect(isEmployeeExecuted({ status: "DONE", metadata: { executedBy: "fahad", evidenceNote: "قصير" } })).toBe(false);
    expect(isEmployeeExecuted({ status: "DONE", metadata: { executedBy: "fahad", evidenceNote: "نُفّذ الاختيار ووثّق" } })).toBe(true);
    expect(isEmployeeExecuted({ status: "DONE", metadata: { executedBy: "fahad", evidenceNote: "نُفّذ الاختيار ووثّق", requiresChairman: "spend" } })).toBe(false);
    expect(awaitingChairman({ status: "REVIEW", metadata: { awaitingChairman: "bogus" } })).toBeNull();
  });

  it("funding and hold states win over kind", () => {
    expect(taskExecutionState({ status: "WAITING_FUNDING", metadata: { executionKind: "REAL_WORLD" } })).toBe("WAITING_FUNDING");
    expect(taskExecutionState({ status: "ON_HOLD", metadata: { executionKind: "REAL_WORLD" } })).toBe("ON_HOLD");
  });

  it("internal tasks close normally", () => {
    expect(taskExecutionState({ status: "DONE", metadata: {} })).toBe("INTERNAL_DONE");
    expect(taskExecutionState({ status: "TODO", metadata: null })).toBe("IN_PROGRESS");
  });
});

describe("summarizeExecutionHonesty", () => {
  it("honest progress only counts confirmed real work", () => {
    const summary = summarizeExecutionHonesty([
      { status: "DONE", metadata: {} },
      { status: "DONE", metadata: { executionKind: "REAL_WORLD" } },
      { status: "REVIEW", metadata: { executionKind: "REAL_WORLD", awaitingChairman: "legal_signature" } },
      { status: "DONE", metadata: { executionKind: "REAL_WORLD", ownerConfirmed: true } },
    ]);
    expect(summary.totalTasks).toBe(4);
    expect(summary.internalDone).toBe(1);
    expect(summary.realWorldTotal).toBe(3);
    expect(summary.realWorldConfirmed).toBe(1);
    expect(summary.planReady).toBe(1);
    expect(summary.honestProgress).toBe(50);
  });

  it("empty task list yields zero progress", () => {
    expect(summarizeExecutionHonesty([]).honestProgress).toBe(0);
  });
});

describe("guards", () => {
  it("isRealWorldTask and isOwnerConfirmed read metadata safely", () => {
    expect(isRealWorldTask({ status: "TODO", metadata: null })).toBe(false);
    expect(isOwnerConfirmed({ status: "TODO", metadata: undefined })).toBe(false);
  });
});

describe("confirmationProof", () => {
  it("names the sealed proof of a confirmation made with documents", () => {
    expect(confirmationProof({ status: "DONE", metadata: { ownerConfirmed: true, proofVersion: 3, proofId: "p-1", proofFileSha256s: ["a", "b"], proofNote: " صدر السجل " } }))
      .toEqual({ proofId: "p-1", files: 2, note: "صدر السجل" });
  });

  it("says a note-only or older confirmation has no document, and an unconfirmed step has no proof", () => {
    expect(confirmationProof({ status: "DONE", metadata: { ownerConfirmed: true, proofVersion: 2, proofNote: "تم الدفع" } })).toEqual({ proofId: null, files: 0, note: "تم الدفع" });
    expect(confirmationProof({ status: "DONE", metadata: { ownerConfirmed: "true" } })).toEqual({ proofId: null, files: 0, note: null });
    expect(confirmationProof({ status: "DONE", metadata: { proofVersion: 3, proofId: "p-1" } })).toBeNull();
  });
});
