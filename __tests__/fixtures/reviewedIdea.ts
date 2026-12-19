import { submitIdea, reviewProposal, type SubmitIdeaInput } from "../../lib/company/ideas";
import { createApproval } from "../../lib/approvals";

/** Downstream tests start after both reviewers have read the synthetic study. */
export function reviewedIdea(input: SubmitIdeaInput) {
  const idea = submitIdea(input);
  const legal = reviewProposal(idea, "majed", {status:"CLEARED", note:"فحص نظامي تجريبي مكتمل", revision:0});
  const approvedForReview = reviewProposal({...legal, revision:1}, "hares", {status:"CLEARED", note:"تحقق الحوكمة من مستندات الاختبار", revision:1});
  if (!approvedForReview.approvalId) throw new Error("Test study did not pass review");
  Object.assign(idea, approvedForReview);
  createApproval({id:idea.approvalId, type:"IDEA", title:"فكرة: "+idea.title, detail:idea.aggregate!.summary, amount:idea.budgetSAR,
    requestedRole:idea.tierLabel, metadata:{ideaId:idea.id,tier:idea.tier},dedupeKey:"idea-"+idea.id});
  return idea;
}
