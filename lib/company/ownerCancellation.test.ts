import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CANCEL_NOTE, CANCELLED_PROJECT_NUMBERS, OWNER_ORDER_DATE, OWNER_ORDER_TEXT, isCancellableApproval, isCancellableStep } from "./ownerCancellation";
import { isOpenStep, isOverdueStep, planStepSweep, projectBudgetState, type StepRow } from "./projectSteps";
import { awaitingChairman, summarizeExecutionHonesty, taskExecutionState } from "./executionHonesty";

const step = (status: string, extra: Partial<StepRow> = {}): StepRow => ({ id: `s-${status}`, project_id: "p", title: "خطوة", status, due_date: "2026-11-01", progress_percent: 0, metadata: {}, ...extra });

describe("owner order 5/12/2026: cancel everything before the fresh start", () => {
  it("states the order, the note and the start date exactly", () => {
    expect(CANCEL_NOTE).toBe("ملغى بأمر المالك 5/12/2026 — بداية جديدة");
    expect(OWNER_ORDER_TEXT).toBe("كل الافكار والمشاريع السابقه قم بالغائها حاليا واعتمد تاريخ اليوم كبداية جديدة للشركة");
    expect(OWNER_ORDER_DATE).toBe("2026-12-05");
    expect(CANCELLED_PROJECT_NUMBERS).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("cancels every open step and leaves finished or archived ones alone", () => {
    for (const status of ["TODO", "OPEN", "IN_PROGRESS", "REVIEW", "BLOCKED", "WAITING_FUNDING", "ON_HOLD"]) expect(isCancellableStep(step(status))).toBe(true);
    for (const status of ["DONE", "ARCHIVED", "CANCELLED"]) expect(isCancellableStep(step(status))).toBe(false);
  });

  it("covers pending ideas, budgets and spend requests, not trades or income", () => {
    expect(isCancellableApproval({ type: "IDEA", status: "PENDING", amount: 0 })).toBe(true);
    expect(isCancellableApproval({ type: "GENERAL", status: "DEFERRED", amount: 5000 })).toBe(true);
    expect(isCancellableApproval({ type: "BUDGET", status: "PENDING", amount: undefined })).toBe(true);
    expect(isCancellableApproval({ type: "TRADE", status: "PENDING", amount: 0 })).toBe(false);
    expect(isCancellableApproval({ type: "IDEA", status: "APPROVED", amount: 100 })).toBe(false);
  });

  it("a cancelled step is not open, never overdue, never swept, never waiting on the Chairman, and never counted", () => {
    const cancelled = step("CANCELLED", { metadata: { awaitingChairman: "spend", requiresFunding: true } });
    expect(isOpenStep(cancelled)).toBe(false);
    expect(isOverdueStep(cancelled, "2026-12-06")).toBe(false);
    expect(awaitingChairman(cancelled)).toBeNull();
    expect(taskExecutionState(cancelled)).toBe("CANCELLED");
    const plan = planStepSweep([cancelled, step("BLOCKED", { id: "b" })], "2026-12-06");
    expect(plan.release.map((item) => item.id)).toEqual(["b"]);
    expect(plan.overdue.map((item) => item.id)).not.toContain(cancelled.id);
    expect(summarizeExecutionHonesty([cancelled, step("DONE", { id: "d" })]).totalTasks).toBe(1);
  });

  it("a cancelled project shows an approved budget of 0 whatever its old approval row says", () => {
    const budget = projectBudgetState({ status: "CANCELLED", approval_status: "APPROVED", approved_budget: 5000, budget: 5000 });
    expect(budget.state).toBe("CANCELLED");
    expect(budget.approvedSAR).toBe(0);
  });

  it("T11: cancelling writes the approval field too, so a cancelled project is never left APPROVED", () => {
    const source = readFileSync(join(process.cwd(), "lib/company/ownerCancellation.ts"), "utf8");
    expect(source).toMatch(/status: "CANCELLED", approved_budget: 0, approval_status: "CANCELLED"/);
    const migration = readFileSync(join(process.cwd(), "supabase/migrations/20261206000300_owner_decision_budget_gate.sql"), "utf8");
    expect(migration).toContain("orvanta_cancelled_project_approval");
    expect(migration).toContain("where status = 'CANCELLED' and approval_status in ('APPROVED', 'PENDING', 'DEFERRED')");
  });
});
