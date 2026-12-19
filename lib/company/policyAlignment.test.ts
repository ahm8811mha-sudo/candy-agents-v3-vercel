import { describe, expect, it } from "vitest";
import { advanceSpendChain as move, blankSpendChain, chairmanSpendBlock, isOwnerReadySpend, pendingReviewers, spendOverdue, agentMayApproveSpend, type SpendChainState } from "./spendChain";
import { regulatoryReviewCleared } from "./ideas";
import { createMemoryStore } from "./meetingsStore";
import { decidePolicyAsChairman, runPolicyAction } from "./policies";
import { bridgeRoster } from "./agentBridge";

const base = blankSpendChain({ amountSAR: 100, preparingAgentId: "it" });
const submission = { action: "submit_department", subject: "تجربة شراء", options: "التأجيل أو الشراء", expectedReturn: "تقليل الوقت", risks: "تأخر التوريد" } as const;
const request = move(base, "it", submission);
const finance = { action: "finance_review", result: "موافق", note: "تمت مراجعة التكلفة والسيولة" } as const;
const governance = { action: "governance_review", result: "سليم", note: "تمت مراجعة المستندات" } as const;
const recommendation = { action: "sultan_recommendation", result: "موافقة", note: "أوصي بالتجربة بعد المراجعة" } as const;
const reviewed = move(move(request,"abdulrahman",finance),"hares",governance);
const memo = { background: "تغطية احتياج مثبت", impactDate: "2030-04-01", amountBasis: "تقدير", amountSource: "عرض تجريبي بتاريخ 2026-12-01" } as const;
const ready = move(reviewed,"sultan",{ ...recommendation, ...memo });
const approval = (state: SpendChainState) => ({amount:100,status:"PENDING",metadata:{spendChain:state}});
describe("Spend controls", () => {
  it("keeps all employee limits at zero", () => expect(bridgeRoster().every(a=>a.authorityLimitSAR===0 && !agentMayApproveSpend(a.id,1))).toBe(true));
  it("blocks employee sign-off", () => expect(()=>move(ready,"sultan",{action:"owner_decision",decision:"APPROVED"})).toThrow());
  it("requires the designated finance reviewer", () => expect(()=>move(request,"hares",finance)).toThrow());
  it("routes only to finance first", () => expect(pendingReviewers(request)).toEqual(["abdulrahman"]));
  it("rejects early governance", () => expect(()=>move(request,"hares",governance)).toThrow());
  it("preserves the original amount", () => expect(()=>move(base,"it",{...submission,amountSAR:101})).toThrow());
  it("blocks incomplete recommendations", () => expect(()=>move(reviewed,"sultan",recommendation)).toThrow());
  it("checks stored reviewer identities", () => expect(isOwnerReadySpend({...ready,financeReview:{...ready.financeReview!,by:"sultan"}})).toBe(false));
  it("checks recorded sequence", () => expect(isOwnerReadySpend({...ready,governanceReview:{...ready.governanceReview!,at:"2001-01-01"}})).toBe(false));
  it("requires an owner for the chairman gate", () => expect(chairmanSpendBlock("ADMIN",approval(ready))).toBeTruthy());
  it("keeps finance refusal out of the ready queue", () => expect(isOwnerReadySpend(move(request,"abdulrahman",{...finance,result:"غير موافق"}))).toBe(false));
  it("accepts a complete ordered memo", () => expect(isOwnerReadySpend(ready)).toBe(true));
  it("escalates after 48 hours without approving", () => expect(spendOverdue(approval(request),new Date(Date.parse(request.stageEnteredAt!)+48*3600000))?.holder).toBe("abdulrahman"));
  it("exempts the owner from the review clock", () => expect(spendOverdue(approval(ready),new Date("2099-01-01"))).toBeNull());
});
describe("Opportunities", () => {
  it("holds unreviewed team ideas", () => expect(regulatoryReviewCleared({source:"TEAM"})).toBe(false));
  it("holds unreviewed owner opportunities", () => expect(regulatoryReviewCleared({source:"OWNER"})).toBe(false));
  it("holds a red owner proposal", () => expect(regulatoryReviewCleared({source:"OWNER",aggregate:{verdict:"APPROVE",summary:"",confidence:0,regulatoryReview:{required:true,by:"majed",status:"BLOCKED"}}})).toBe(false));
  it("requires governance after clearance", () => expect(regulatoryReviewCleared({source:"TEAM",aggregate:{verdict:"APPROVE",summary:"",confidence:0,regulatoryReview:{required:true,by:"majed",status:"CLEARED",note:"مراجعة اختبار",at:new Date().toISOString()}}})).toBe(false));
});
describe("Policy lifecycle", () => {
  const input = { department:"it", title:"وثيقة اختبار", content:"محتوى تجريبي خاص باختبارات دورة الاعتماد فقط" };
  it("rejects self-review", async () => {
    const d={store:createMemoryStore(),tenant:"test"};
    await runPolicyAction(d,"it","upsert_draft",input);
    await expect(runPolicyAction(d,"it","mark_reviewed",{department:"it",version:1})).rejects.toMatchObject({status:403});
  });
  it("retains the signatory across successive drafts",async()=>{
    const d={store:createMemoryStore(),tenant:"test"};
    await runPolicyAction(d,"it","upsert_draft",input);
    await runPolicyAction(d,"hares","mark_reviewed",{department:"it",version:1});
    if ((await d.store.getPolicy("test","pol-test-it"))?.status==="DRAFT") await runPolicyAction(d,"majed","mark_reviewed",{department:"it",version:1});
    await runPolicyAction(d,"sultan","submit_for_approval",{department:"it",version:1});
    await decidePolicyAsChairman(d,"pol-test-it","test owner",{action:"approve",version:1});
    for(const n of [2,3]) await runPolicyAction(d,"it","upsert_draft",{...input,content:input.content+n});
    expect(await d.store.getPolicy("test","pol-test-it")).toMatchObject({approvedBy:"test owner",approvedVersion:1});
  });
});
