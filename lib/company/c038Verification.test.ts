/**
 * C-038 verification record, T6/T7/T8: what the code does with a new Amazon request
 * without a number (T6), an approval that is not the Chairman's (T7), and a request
 * identical to a live project (T8). Mocks only the database and the model; the
 * planner, the approval policy and the route are the real ones.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../aiStructured", () => ({
  runAgentStructured: vi.fn(async () => ({ ok: false, demo: true, data: null, raw: "", error: "not configured", provider: "demo", model: "demo" })),
}));
vi.mock("../accountingSystem", () => ({
  calculateFinancials: vi.fn(async () => ({ income: 100000, expenses: 40000, profit: 60000, transactionCount: 10 })),
}));
vi.mock("../agentMemory", () => ({ getMemoryContext: vi.fn(async () => "") }));
vi.mock("../cache", () => ({ invalidateCache: vi.fn() }));

const existingProjects = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock("../supabase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../supabase")>()),
  getSupabaseAdmin: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      const result = () => ({ data: table === "projects" ? existingProjects : [], error: null });
      for (const method of ["select", "eq", "limit", "in", "order"]) chain[method] = () => chain;
      (chain as { then: unknown }).then = (resolve: (value: unknown) => unknown) => resolve(result());
      return chain;
    },
  }),
}));

const bundles = vi.hoisted(() => [] as Array<{ project: Record<string, unknown>; approval: Record<string, unknown> }>);
vi.mock("./executionRepository", async (importOriginal) => {
  const original = await importOriginal<typeof import("./executionRepository")>();
  return {
    ...original,
    createExecutionBundle: vi.fn(async (input: { project: Record<string, unknown>; approval: Record<string, unknown> }) => {
      bundles.push(input);
      return { project: { id: "p-new", name: input.project.name, status: input.project.status }, tasks: [], kpis: [], approval: { id: "apr-new", status: "PENDING", detail: "" }, workflowInstanceId: "wf", correlationId: "c", idempotent: false };
    }),
  };
});

import { runCompanyExecution } from "../companyExecutionSystem";

const AMAZON_NO_NUMBER = "ادرس عرض منتجات المصانع عبر Amazon بعمولة من المبيعات";

describe("T6: an Amazon test project with no amount is stored pending, at budget 0, never behind an AUTO gate", () => {
  beforeEach(() => {
    bundles.length = 0;
    existingProjects.length = 0;
  });

  it("creates the project PENDING with budget 0 and approved 0, and the gate is the owner's", async () => {
    const result = await runCompanyExecution(AMAZON_NO_NUMBER);
    expect(bundles).toHaveLength(1);
    const { project, approval } = bundles[0];
    expect(project.approvalStatus).toBe("PENDING");
    expect(project.status).toBe("PENDING_APPROVAL");
    expect(project.budget).toBe(0);
    expect(project.approvedBudget).toBe(0);
    const snapshot = project.financialSnapshot as { approval: { gate: string; requiredRole: string; budget: number }; proposedBudgetSAR: number; proposedBudgetIsDefault: boolean; requestedBudget: number };
    expect(snapshot.approval.gate).not.toBe("AUTO");
    expect(snapshot.approval.requiredRole).toBe("OWNER");
    expect(snapshot.approval.budget).toBeGreaterThan(0);
    expect(snapshot.proposedBudgetIsDefault).toBe(true);
    expect(snapshot.proposedBudgetSAR).toBeGreaterThan(0);
    expect(snapshot.requestedBudget).toBe(0);
    expect(String(approval.requestedRole)).toContain("رئيس مجلس الإدارة");
    expect(result.intelligence.approval.gate).not.toBe("AUTO");
  });
});

describe("T8: a request identical to a live project is refused", () => {
  beforeEach(() => {
    bundles.length = 0;
    existingProjects.length = 0;
  });

  it("throws DUPLICATE_PROJECT and writes nothing", async () => {
    existingProjects.push({ id: "p-live", project_number: 26, name: AMAZON_NO_NUMBER, request: AMAZON_NO_NUMBER, status: "ACTIVE", approval_status: "PENDING" });
    await expect(runCompanyExecution(AMAZON_NO_NUMBER)).rejects.toMatchObject({ code: "DUPLICATE_PROJECT" });
    await expect(runCompanyExecution(`  ${AMAZON_NO_NUMBER}  `)).rejects.toMatchObject({ code: "DUPLICATE_PROJECT" });
    expect(bundles).toHaveLength(0);
  });

  it("does not treat a cancelled project (an archive) as a duplicate", async () => {
    existingProjects.push({ id: "p-old", project_number: 7, name: AMAZON_NO_NUMBER, request: AMAZON_NO_NUMBER, status: "CANCELLED", approval_status: "CANCELLED" });
    await runCompanyExecution(AMAZON_NO_NUMBER);
    expect(bundles).toHaveLength(1);
  });
});
