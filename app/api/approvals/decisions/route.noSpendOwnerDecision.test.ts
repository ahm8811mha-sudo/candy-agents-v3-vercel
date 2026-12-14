/**
 * Later release (Hares, 13/12/2026): approving an execution project without money also needs
 * the verified owner decision id. Without it the route refuses with OWNER_DECISION_REQUIRED and
 * never calls the decision RPC.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { session, atomic, recordedExec, ownerAuth } = vi.hoisted(() => ({
  session: { role: "OWNER" as string, name: "أحمد ناصر الأحمد", authMethod: "OWNER_DEVICE" as string },
  atomic: vi.fn(),
  recordedExec: vi.fn(),
  ownerAuth: { value: true },
}));

vi.mock("@/lib/company-os/context", () => ({
  requireCompanyContext: vi.fn(async () => ({ ok: true, context: { requestId: "r", correlationId: "c", tenantId: "orvanta", actor: { id: "u", email: "u@x", role: session.role, name: session.name, tenantId: "orvanta", authMethod: session.authMethod }, systemCall: false } })),
}));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), getTenantId: () => "orvanta" }));
vi.mock("@/lib/company/hydrate", () => ({ hydrateCompany: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/supabase")>()), getSupabaseAdmin: () => null }));
vi.mock("@/lib/auth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/auth")>()), authenticateRequest: vi.fn(async () => ({ name: session.name, role: session.role })), isAuthEnabled: () => true }));
vi.mock("@/lib/approvals", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/approvals")>();
  return {
    ...original,
    getApprovalCritical: vi.fn(async () => ({
      id: "apr-nospend", type: "GENERAL", title: "مشروع بلا صرف", detail: "", amount: 0, requestedRole: "OWNER", status: "PENDING", createdAt: new Date().toISOString(),
      metadata: { source: "governanceOS", actionKind: "COMPANY_EXECUTION_PROJECT", entityId: "p-1", requestedBudget: 0 },
    })),
    decideApprovalCritical: vi.fn(),
  };
});
vi.mock("@/lib/company/ownerDecisionAuth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/company/ownerDecisionAuth")>()),
  ownerDecisionAuthFromRequest: vi.fn(() => (ownerAuth.value ? { decidedBy: session.name, authMethod: "OWNER_DEVICE", sessionIdHash: "a".repeat(64), userAgent: "t", ipAddress: "203.0.113.1", authenticatedAt: new Date().toISOString() } : null)),
}));
vi.mock("@/lib/company/projectGovernance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/company/projectGovernance")>()),
  recordExecutionApprovalOwnerDecision: recordedExec,
}));
vi.mock("@/lib/company/governedApprovalExecution", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/company/governedApprovalExecution")>()),
  decideCompanyExecutionApprovalCritical: atomic,
}));
vi.mock("@/lib/company/projectSteps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/company/projectSteps")>()),
  snapshotProjectSteps: vi.fn(async () => []),
  restoreProgressedSteps: vi.fn(async () => undefined),
  runProjectSweep: vi.fn(async () => undefined),
}));

import { POST } from "./route";

const call = (body: Record<string, unknown>) => POST(new NextRequest("http://localhost/api/approvals/decisions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

describe("no-spend execution approvals need the verified owner decision", () => {
  beforeEach(() => {
    atomic.mockReset();
    recordedExec.mockReset();
    atomic.mockResolvedValue({ approval: { id: "apr-nospend", status: "APPROVED" }, execution: { entityId: "p-1" } });
    recordedExec.mockResolvedValue({ decision: { id: "od-exec-apr-nospend" } });
    session.role = "OWNER";
    ownerAuth.value = true;
  });

  it("the owner with his authenticated session: records his decision and passes its id to the RPC", async () => {
    const res = await call({ id: "apr-nospend", decision: "APPROVED" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(recordedExec).toHaveBeenCalledTimes(1);
    expect(atomic).toHaveBeenCalledWith(expect.objectContaining({ decision: "APPROVED", ownerDecisionId: "od-exec-apr-nospend" }));
  });

  it("the owner without an authenticated owner session: refused OWNER_DECISION_REQUIRED, nothing decided", async () => {
    ownerAuth.value = false;
    const res = await call({ id: "apr-nospend", decision: "APPROVED" });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, code: "OWNER_DECISION_REQUIRED" });
    expect(recordedExec).not.toHaveBeenCalled();
    expect(atomic).not.toHaveBeenCalled();
  });

  it.each(["ADMIN", "MANAGER", "CEO"])("%s approving a no-spend execution project: refused OWNER_DECISION_REQUIRED", async (role) => {
    session.role = role;
    const res = await call({ id: "apr-nospend", decision: "APPROVED" });
    expect(res.status, await res.clone().text()).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, code: "OWNER_DECISION_REQUIRED" });
    expect(atomic).not.toHaveBeenCalled();
  });

  it("a rejection by the owner needs no owner decision", async () => {
    atomic.mockResolvedValue({ approval: { id: "apr-nospend", status: "REJECTED" }, execution: { entityId: "p-1" } });
    ownerAuth.value = false;
    const res = await call({ id: "apr-nospend", decision: "REJECTED" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(atomic).toHaveBeenCalledWith(expect.objectContaining({ decision: "REJECTED" }));
  });

  it("the database refusal OWNER_DECISION_REQUIRED is returned as 409 with that code", async () => {
    atomic.mockRejectedValue(new Error("Atomic execution approval failed: OWNER_DECISION_REQUIRED: approving needs the verified owner decision id"));
    const res = await call({ id: "apr-nospend", decision: "APPROVED" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, code: "OWNER_DECISION_REQUIRED" });
  });
});
