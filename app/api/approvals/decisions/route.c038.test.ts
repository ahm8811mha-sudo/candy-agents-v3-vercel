/**
 * C-038 verification record, T7: an approval of money that is not the Chairman's is refused
 * by the route, whatever name the caller sends.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { session, decided, recorded } = vi.hoisted(() => ({ session: { role: "ADMIN" as string, name: "Sultan" }, decided: vi.fn(), recorded: vi.fn() }));

vi.mock("@/lib/company-os/context", () => ({
  requireCompanyContext: vi.fn(async () => ({ ok: true, context: { requestId: "r", correlationId: "c", tenantId: "orvanta", actor: { id: "u", email: "u@x", role: session.role, name: session.name, tenantId: "orvanta", authMethod: "SESSION" }, systemCall: false } })),
}));
vi.mock("@/lib/tenant", () => ({ getTenantId: () => "orvanta" }));
vi.mock("@/lib/company/hydrate", () => ({ hydrateCompany: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/supabase")>()), getSupabaseAdmin: () => null }));
vi.mock("@/lib/auth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/auth")>()), authenticateRequest: vi.fn(async () => ({ name: session.name, role: session.role })), isAuthEnabled: () => true }));
vi.mock("@/lib/approvals", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/approvals")>();
  return {
    ...original,
    getApprovalCritical: vi.fn(async () => ({ id: "apr-1", type: "BUDGET", title: "ميزانية", detail: "", amount: 5000, requestedRole: "OWNER", status: "PENDING", createdAt: new Date().toISOString(), metadata: {} })),
    decideApprovalCritical: decided,
  };
});
vi.mock("@/lib/company/projectGovernance", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/company/projectGovernance")>()), recordBudgetOwnerDecision: recorded, recordIdeaOwnerDecision: recorded }));

import { POST } from "./route";

const call = (body: Record<string, unknown>) => POST(new NextRequest("http://localhost/api/approvals/decisions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

describe("T7: only the Chairman approves money", () => {
  beforeEach(() => {
    decided.mockClear();
    recorded.mockClear();
  });

  it.each(["ADMIN", "MANAGER", "CEO", "FINANCE", "VIEWER"])("refuses %s approving 5,000 SAR, even when the body names ahmad", async (role) => {
    session.role = role;
    const res = await call({ id: "apr-1", decision: "APPROVED", decidedBy: "ahmad" });
    const text = await res.clone().text();
    expect([401, 403], text).toContain(res.status);
    // ADMIN clears the tier check; it is the money rule that refuses it.
    if (role === "ADMIN") expect(text).toContain("لرئيس مجلس الإدارة وحده");
    expect(decided).not.toHaveBeenCalled();
    expect(recorded).not.toHaveBeenCalled();
  });
});
