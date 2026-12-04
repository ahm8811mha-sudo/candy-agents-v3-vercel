import { describe, expect, it, vi } from "vitest";
vi.mock("../supabase", () => ({ getSupabaseAdmin: () => null }));
import { planMerge, rowMentions, spendFromRows } from "./projectGovernance";
import { projectBudgetState } from "./projectSteps";

const step = (id: string, title: string, status: string, metadata: Record<string, unknown> = {}) => ({ id, title, status, metadata });

describe("project governance", () => {
  it("maps finished steps by explicit mapping first, then by the same title; open or archived targets stay out", () => {
    const from = [step("a", "إعداد قائمة المنتجات التجريبية", "DONE"), step("b", "تحليل أداء المبيعات", "DONE"), step("c", "تحديد الشركاء", "DONE"), step("d", "اختيار المصنع", "ON_HOLD")];
    const into = [step("x", "إعداد قائمة المنتجات التجريبية", "DONE"), step("y", "مراجعة الأداء والتدقيق المالي", "DONE"), step("z", "تحديد الشركاء", "ARCHIVED")];
    const plan = planMerge(from as never, into as never, { b: "y" });
    expect(plan).toEqual([
      { fromTaskId: "a", fromTitle: "إعداد قائمة المنتجات التجريبية", toTaskId: "x", toTitle: "إعداد قائمة المنتجات التجريبية" },
      { fromTaskId: "b", fromTitle: "تحليل أداء المبيعات", toTaskId: "y", toTitle: "مراجعة الأداء والتدقيق المالي" },
      { fromTaskId: "c", fromTitle: "تحديد الشركاء", toTaskId: null, toTitle: null },
    ]);
  });

  it("finds a project id anywhere in a row and sums only positive amounts", () => {
    expect(rowMentions({ metadata: { entityId: "p-7" } }, ["p-7"])).toBe(true);
    expect(rowMentions({ note: "other" }, ["p-7"])).toBe(false);
    expect(spendFromRows([{ amount: 0 }, { amount_sar: 120 }, { debit: "30" }])).toBe(150);
    expect(spendFromRows([])).toBe(0);
  });
});

describe("projectBudgetState", () => {
  it("never shows the requested amount as approved", () => {
    expect(projectBudgetState({ status: "ACTIVE", approval_status: "APPROVED", budget: 5000, approved_budget: 0 }).approvedSAR).toBe(0);
    expect(projectBudgetState({ status: "ACTIVE", approval_status: "APPROVED", budget: 5000, approved_budget: 5000 }).state).toBe("APPROVED");
  });
  it("flags an approval the audit could not verify", () => {
    const s = projectBudgetState({ status: "RESULTS_READY", approval_status: "APPROVED", budget: 5000, approved_budget: 5000, financial_snapshot: { approvalAudit: { verified: false, note: "لا سجل" } } });
    expect(s.state).toBe("UNVERIFIED");
    expect(s.label).toContain("اعتماد غير موثّق");
  });
  it("a closed, cancelled project shows 0 approved", () => {
    const s = projectBudgetState({ status: "CLOSED", approval_status: "CANCELLED", budget: 5000, approved_budget: 0, financial_snapshot: { closure: { reason: "دُمج في #5" } } });
    expect(s).toMatchObject({ state: "NOT_APPROVED", approvedSAR: 0 });
  });
});
