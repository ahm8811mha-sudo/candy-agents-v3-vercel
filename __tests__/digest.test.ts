import { reviewedIdea } from "./fixtures/reviewedIdea";
import { completeStudy } from "./fixtures/idea-study";
import { describe, it, expect, beforeEach } from "vitest";
import { composeDigest, dispatchDigest } from "../lib/company/digest";
import { _clearIdeas } from "../lib/company/ideas";
import { _clearApprovals } from "../lib/approvals";

describe("daily digest (F5)", () => {
  beforeEach(() => {
    _clearIdeas();
    _clearApprovals();
  });

  it("composes an Arabic brief with the key numbers", () => {
    reviewedIdea({ study: completeStudy, title: "فكرة تجريبية للملخص", hypothesis: "ف", budgetSAR: 30_000, horizonDays: 30 });
    const d = composeDigest();
    expect(d.text).toContain("ملخص أورفانتا");
    expect(d.pendingDecisions).toBeGreaterThanOrEqual(1);
    expect(d.topPending.length).toBeGreaterThan(0);
    expect(d.text).toContain("مركز القرار");
  });

  it("headline reflects whether decisions are pending", () => {
    const empty = composeDigest();
    // Reading a digest must never create a business idea or pending approval.
    expect(empty.headline).toContain("لا قرارات معلّقة");
    expect(empty.ideasFromTeam).toBe(0);
    expect(empty.pendingDecisions).toBe(0);
  });

  it("dispatch records safely when no channel is configured", async () => {
    const { dispatch } = await dispatchDigest();
    expect(dispatch.sent).toBe(false);
    expect(dispatch.channel).toBe("none");
    expect(dispatch.reason).toContain("تسجيل");
  });
});
