import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ANALYSIS_BUDGET_CAP_SAR, analysisTransactionRow, capAnalysisBudget } from "@/lib/company/analysisFinance";
import { isApprovedFinancialRow, spendFromRows } from "@/lib/company/projectGovernance";

describe("market-analysis budget row (C-043)", () => {
  it("is PENDING, never APPROVED, whatever budget is asked for", () => {
    for (const budget of [0, 500, 10_000, 50_000, 5_000_000, Number.NaN]) {
      const row = analysisTransactionRow({ id: "fin-x", opportunityId: "opp-x", budget });
      expect(row.status).toBe("PENDING");
      expect(row.amount).toBeLessThanOrEqual(ANALYSIS_BUDGET_CAP_SAR);
      expect(row.amount).toBeGreaterThanOrEqual(1_000);
      expect(row).not.toHaveProperty("approved_by");
    }
    expect(capAnalysisBudget(9_999_999)).toBe(ANALYSIS_BUDGET_CAP_SAR);
    expect(capAnalysisBudget("abc")).toBe(10_000);
  });

  it("the route writes that row and no APPROVED literal reaches financial_transactions", () => {
    const source = readFileSync("app/api/intelligence/analyze/route.ts", "utf8");
    expect(source).toContain("analysisTransactionRow(");
    expect(source).not.toMatch(/status:\s*"APPROVED"/);
  });
});

describe("a financial row counts as money only when approved with an approver", () => {
  const approved = { id: "f1", opportunity_id: "o", type: "BUDGET", amount: 100, status: "APPROVED", approved_by: "أحمد ناصر الأحمد", owner_decision_id: "od-1", duplicate_of: null };
  it("counts only the approved, approver-backed row", () => {
    expect(isApprovedFinancialRow(approved)).toBe(true);
    expect(spendFromRows([approved])).toBe(100);
    for (const row of [
      { ...approved, status: "PENDING" },
      { ...approved, status: "ANALYSIS_ONLY" },
      { ...approved, approved_by: null },
      { ...approved, owner_decision_id: "" },
      { ...approved, duplicate_of: "f0" },
    ]) {
      expect(isApprovedFinancialRow(row)).toBe(false);
      expect(spendFromRows([row])).toBe(0);
    }
  });
  it("an old APPROVED row with no approver does not count", () => {
    expect(spendFromRows([{ id: "old", opportunity_id: "o", type: "BUDGET", amount: 30000, status: "APPROVED" }])).toBe(0);
  });
});
