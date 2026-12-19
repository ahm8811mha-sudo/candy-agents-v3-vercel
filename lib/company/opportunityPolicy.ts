import type { Idea } from "./ideas";

export type RegulatoryReviewStatus = "PENDING" | "CLEARED" | "CLEARED_WITH_CONDITIONS" | "BLOCKED";
export type RegulatoryReview = {
  required: true; by: "majed"; status: RegulatoryReviewStatus; note?: string; at?: string; recordedBy?: string;
};
export type GovernanceReview = { by: "hares"; status: "CLEARED" | "BLOCKED"; note: string; at: string };
type Proposal = Pick<Idea, "source" | "aggregate">;
export const REGULATORY_CLEARED: RegulatoryReviewStatus[] = ["CLEARED", "CLEARED_WITH_CONDITIONS"];

export function opportunityStage(idea: Proposal) {
  const a = idea.aggregate;
  const study = a?.assessment;
  if (!a || !study?.readyForDecision || study.version !== 2) return "study";
  const input = study.input;
  if (!input.stopCondition?.trim() || !input.stopOwner?.trim() || !input.reviewDate || !Number.isFinite(Date.parse(input.reviewDate))) return "study";
  if (a.regulatoryReview?.status === "BLOCKED" || a.governanceReview?.status === "BLOCKED") return "blocked";
  // An explicitly internal improvement is not a new business opportunity.
  if (idea.source === "OWNER" && input.kind === "OPERATIONAL") return "ready";
  const review = a.regulatoryReview;
  if (!review || review.by !== "majed" || !REGULATORY_CLEARED.includes(review.status) ||
      !review.note || review.note.trim().length < 10 || !review.at ||
      !(Date.parse(review.at) >= Date.parse(study.assessedAt))) return "majed";
  const governance = a.governanceReview;
  if (governance?.status !== "CLEARED" || governance.by !== "hares" || !governance.note || governance.note.trim().length < 10 ||
      !(Date.parse(governance.at) >= Date.parse(review.at))) return "hares";
  return "ready";
}

export function regulatoryReviewCleared(idea: Proposal): boolean {
  return opportunityStage(idea) === "ready";
}

export function opportunityReviewTask(idea: Idea, now = Date.now()) {
  if (idea.status === "CANCELLED" || idea.status === "APPROVED" || idea.status === "REJECTED") return null;
  const reviewer = opportunityStage(idea);
  if (reviewer !== "majed" && reviewer !== "hares") return null;
  const received = reviewer === "majed" ? idea.aggregate?.assessment?.assessedAt : idea.aggregate?.regulatoryReview?.at;
  const start = Date.parse(received || "");
  const due = Number.isFinite(start) ? start + 48 * 3600000 : null;
  return {
    ideaId: idea.id, title: idea.title, revision: idea.revision, reviewer,
    dueAt: due === null ? null : new Date(due).toISOString(),
    escalateTo: due !== null && now >= due ? "sultan" : null,
    action: reviewer === "majed" ? "idea_regulatory_review" : "idea_governance_review",
    study: idea.aggregate?.assessment?.input, regulatoryReview: idea.aggregate?.regulatoryReview,
  };
}

export function radarStudyReady(idea: Idea | null, title: string) {
  return Boolean(idea && idea.source === "TEAM" && idea.status === "APPROVED" &&
    idea.title === title && idea.aggregate?.generationKey?.startsWith("radar:") &&
    idea.aggregate.assessment?.input.kind === "COMMERCIAL" && regulatoryReviewCleared(idea));
}
