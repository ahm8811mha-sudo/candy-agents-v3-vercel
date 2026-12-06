/**
 * The market-analysis route only produces a recommendation. The budget it records is a request,
 * never an approval: the row is PENDING, capped, and carries no approver, and the database
 * refuses any APPROVED financial row that has no verified owner decision behind it.
 */
export const ANALYSIS_BUDGET_CAP_SAR = 50_000;
export const ANALYSIS_BUDGET_FLOOR_SAR = 1_000;

export function capAnalysisBudget(requested: unknown, fallback = 10_000): number {
  const n = Number(requested);
  const value = Number.isFinite(n) ? n : fallback;
  return Math.min(Math.max(value, ANALYSIS_BUDGET_FLOOR_SAR), ANALYSIS_BUDGET_CAP_SAR);
}

export function analysisTransactionRow(input: { id: string; opportunityId: string; budget: number }) {
  return {
    id: input.id,
    opportunity_id: input.opportunityId,
    type: "BUDGET",
    amount: capAnalysisBudget(input.budget),
    description: "ميزانية التحليل والاختبار (طلب تحليلي، غير معتمد)",
    status: "PENDING" as const,
  };
}
