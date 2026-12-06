import { describe, expect, it, vi } from "vitest";
vi.mock("../supabase", () => ({ getSupabaseAdmin: () => null }));
import { duplicateProjects, normalizeProjectText, ownerDecisionForProject, rowMentions, spendFromRows } from "./projectGovernance";
import { projectBudgetState } from "./projectSteps";
import { canSignOffMoney } from "./access";
import { canRoleApprove } from "./governance";
import { withEffectiveBudget, evaluateBusiness } from "../businessBrain";
import type { OwnerDecision } from "./ownerDecisions";

const verified = { authMethod: "OWNER_DEVICE" as const, sessionIdHash: "a".repeat(64), userAgent: "test", ipAddress: "203.0.113.10", authenticatedAt: "2026-12-06T07:00:00.000Z", authLegacy: false };
const decision = (over: Partial<OwnerDecision> & { effects?: Record<string, unknown> } = {}): OwnerDecision => ({
  id: "od-budget-apr-1", decidedBy: "أحمد ناصر الأحمد", text: "اعتمدت", decidedOn: "2026-12-06", source: "site", relayedBy: null, recordedAt: "2026-12-06T07:00:00Z",
  effects: { kind: "PROJECT_BUDGET_APPROVAL", projectId: "p-1", amountSAR: 5000 }, ...verified, ...over,
});
const project = { id: "p-1", approved_budget: 5000, financial_snapshot: {} };

describe("an approved budget needs the owner's recorded decision", () => {
  it("finds the owner's decision for the project that covers the amount", () => {
    expect(ownerDecisionForProject(project, [decision()])).toMatchObject({ id: "od-budget-apr-1", decidedBy: "أحمد ناصر الأحمد", amountSAR: 5000, chairman: true });
  });
  it("ignores a decision by anyone else, for another project, of another kind, or below the amount", () => {
    expect(ownerDecisionForProject(project, [decision({ authLegacy: true, authMethod: "LEGACY", sessionIdHash: null })])).toBeNull();
    expect(ownerDecisionForProject(project, [decision({ sessionIdHash: null })])).toBeNull();
    expect(ownerDecisionForProject(project, [decision({ effects: { kind: "PROJECT_BUDGET_APPROVAL", projectId: "p-2", amountSAR: 5000 } })])).toBeNull();
    expect(ownerDecisionForProject(project, [decision({ effects: { kind: "PROJECTS_CANCELLED", projectId: "p-1", amountSAR: 5000 } })])).toBeNull();
    expect(ownerDecisionForProject(project, [decision({ effects: { kind: "PROJECT_BUDGET_APPROVAL", projectId: "p-1", amountSAR: 3000 } })])).toBeNull();
    expect(ownerDecisionForProject(project, [])).toBeNull();
  });
  it("accepts the decision on the idea a project came from", () => {
    const fromIdea = { id: "p-9", approved_budget: 800, financial_snapshot: { ideaId: "idea-1" } };
    expect(ownerDecisionForProject(fromIdea, [decision({ effects: { kind: "IDEA_BUDGET_APPROVAL", ideaId: "idea-1", amountSAR: 800 } })])).not.toBeNull();
  });
});

describe("projectBudgetState (M3)", () => {
  it("shows an approved budget with no owner decision as unbacked, zero approved", () => {
    const s = projectBudgetState({ status: "RESULTS_READY", approval_status: "APPROVED", budget: 5000, approved_budget: 5000 });
    expect(s).toMatchObject({ state: "UNBACKED", approvedSAR: 0, backed: false });
    expect(s.label).toContain("بلا قرار مسجّل");
  });
  it("shows it as approved only with the decision", () => {
    expect(projectBudgetState({ status: "ACTIVE", approval_status: "APPROVED", budget: 5000, approved_budget: 5000 }, { id: "od-1" })).toMatchObject({ state: "APPROVED", approvedSAR: 5000, backed: true });
  });
  it("never reads the requested amount as approved", () => {
    expect(projectBudgetState({ status: "ACTIVE", approval_status: "APPROVED", budget: 5000, approved_budget: 0 }).approvedSAR).toBe(0);
  });
  it("a cancelled project stays cancelled with 0 approved", () => {
    expect(projectBudgetState({ status: "CANCELLED", approval_status: "APPROVED", budget: 5000, approved_budget: 5000 })).toMatchObject({ state: "CANCELLED", approvedSAR: 0 });
  });
});

describe("only the Chairman approves money (M6)", () => {
  it("an amount above zero is the OWNER's alone, not ADMIN or CEO", () => {
    expect(canRoleApprove("OWNER", 1)).toBe(true);
    expect(canRoleApprove("ADMIN", 1)).toBe(false);
    expect(canRoleApprove("CEO", 1)).toBe(false);
    expect(canSignOffMoney("OWNER", 5000).allowed).toBe(true);
    expect(canSignOffMoney("ADMIN", 5000).allowed).toBe(false);
    expect(canSignOffMoney("MANAGER", 5000).allowed).toBe(false);
    expect(canSignOffMoney(null, 5000).allowed).toBe(false);
    expect(canSignOffMoney("ADMIN", 0).allowed).toBe(true);
  });
});

describe("the gate follows the highest budget (M4)", () => {
  const financials = { income: 100000, expenses: 40000, profit: 60000, transactionCount: 10 };
  it("a planner default above zero turns an AUTO gate into the owner's", () => {
    const base = evaluateBusiness("ادرس فكرة عرض منتجات المصانع على أمازون", financials);
    expect(base.requestedBudget).toBe(0);
    expect(base.approval.gate).toBe("AUTO");
    const effective = withEffectiveBudget(base, 5000);
    expect(effective.approval).toMatchObject({ gate: "OWNER", requiredRole: "OWNER", budget: 5000 });
  });
  it("stays AUTO only when every budget is zero", () => {
    const base = evaluateBusiness("ادرس فكرة داخلية", financials);
    expect(withEffectiveBudget(base, 0).approval.gate).toBe("AUTO");
  });
});

describe("a duplicate request does not become a second project (M9)", () => {
  const existing = [
    { id: "a", project_number: 5, name: "دراسة أمازون للمصانع", request: "ادرس فكرة عرض منتجات المصانع على أمازون", status: "REJECTED", approval_status: "REJECTED" },
    { id: "b", project_number: 1, name: "قديم", request: "طلب قديم", status: "CANCELLED", approval_status: "CANCELLED" },
  ];
  it("matches the same request through spelling variants", () => {
    expect(normalizeProjectText("ادرس  فكرة، عرض المنتجات!")).toBe(normalizeProjectText("ادرس فكره عرض المنتجات"));
    expect(duplicateProjects("ادرس فكرة عرض منتجات المصانع على أمازون.", "x", existing).map((d) => d.id)).toEqual(["a"]);
  });
  it("a cancelled project is an archive and does not block a fresh start", () => {
    expect(duplicateProjects("طلب قديم", "قديم", existing)).toEqual([]);
  });
  it("a different request is not a duplicate", () => {
    expect(duplicateProjects("طلب مختلف تماما", "اسم مختلف", existing)).toEqual([]);
  });
});

describe("project trace helpers", () => {
  it("finds a project id anywhere in a row and sums only positive amounts", () => {
    expect(rowMentions({ metadata: { entityId: "p-7" } }, ["p-7"])).toBe(true);
    expect(rowMentions({ note: "other" }, ["p-7"])).toBe(false);
    expect(spendFromRows([{ amount: 0 }, { amount_sar: 120 }, { debit: "30" }])).toBe(150);
    expect(spendFromRows([])).toBe(0);
  });
});
