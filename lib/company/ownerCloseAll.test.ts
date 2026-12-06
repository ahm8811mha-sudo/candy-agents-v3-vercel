import { describe, expect, it } from "vitest";
import { CLOSE_SPECS, isClosableApproval, isOpenRow } from "./ownerCloseAll";
import { analyzeEnvEnabled } from "./intakeFreeze";

const spec = (table: string) => CLOSE_SPECS.find((s) => s.table === table)!;

describe("owner close-all 6/12 (C-044)", () => {
  it("treats every non-terminal financial row as open, the six analysis rows included", () => {
    const fin = spec("financial_transactions");
    expect(isOpenRow(fin, { id: "a", status: "APPROVED" })).toBe(true);
    expect(isOpenRow(fin, { id: "b", status: "ANALYSIS_ONLY" })).toBe(true);
    expect(isOpenRow(fin, { id: "c", status: "PENDING" })).toBe(true);
    expect(isOpenRow(fin, { id: "d", status: "CANCELLED" })).toBe(false);
    expect(isOpenRow(fin, { id: "e", status: "PAID" })).toBe(false);
  });
  it("closes a rejected project (#25) but leaves cancelled ones", () => {
    expect(isOpenRow(spec("projects"), { id: "p25", status: "REJECTED" })).toBe(true);
    expect(isOpenRow(spec("projects"), { id: "p7", status: "CANCELLED" })).toBe(false);
  });
  it("uses decision_status for the legacy decisions table and openOnly lists", () => {
    expect(isOpenRow(spec("decisions"), { id: "x", decision_status: "PENDING" })).toBe(true);
    expect(isOpenRow(spec("accounting_journal_entries"), { id: "j", status: "POSTED" })).toBe(false);
    expect(isOpenRow(spec("accounting_journal_entries"), { id: "j", status: "DRAFT" })).toBe(true);
  });
  it("never lists the policies table", () => {
    expect(CLOSE_SPECS.some((s) => s.table.startsWith("company_polic"))).toBe(false);
  });
  it("closes open and approved-not-archived money approvals, not archived ones", () => {
    expect(isClosableApproval({ type: "GENERAL", status: "PENDING", amount: 0, metadata: {} } as never)).toBe(true);
    expect(isClosableApproval({ type: "BUDGET", status: "APPROVED", amount: 5000, metadata: {} } as never)).toBe(true);
    expect(isClosableApproval({ type: "BUDGET", status: "APPROVED", amount: 5000, metadata: { archived: { reason: "x", by: "owner", at: "t" } } } as never)).toBe(false);
    expect(isClosableApproval({ type: "GENERAL", status: "REJECTED", amount: 10, metadata: {} } as never)).toBe(false);
  });
  it("keeps the analysis route off unless the env switch is exactly 1", () => {
    expect(analyzeEnvEnabled({})).toBe(false);
    expect(analyzeEnvEnabled({ ORVANTA_ANALYZE_ENABLED: "true" })).toBe(false);
    expect(analyzeEnvEnabled({ ORVANTA_ANALYZE_ENABLED: "1" })).toBe(true);
  });
});

describe("legacy APPROVED rows (C-044)", () => {
  it("treats audit-history tables as records, not approvals", async () => {
    const { AUDIT_HISTORY_TABLE } = await import("./ownerCloseAll");
    expect(AUDIT_HISTORY_TABLE.test("decision_audit_log")).toBe(true);
    expect(AUDIT_HISTORY_TABLE.test("audit_log")).toBe(true);
    expect(AUDIT_HISTORY_TABLE.test("orvanta_work_events")).toBe(true);
    expect(AUDIT_HISTORY_TABLE.test("business_actions")).toBe(false);
    expect(AUDIT_HISTORY_TABLE.test("company_approvals")).toBe(false);
    expect(AUDIT_HISTORY_TABLE.test("daily_logs")).toBe(false);
  });
});
