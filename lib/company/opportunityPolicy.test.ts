import { describe, expect, it } from "vitest";
import { assessIdea } from "./ideaAssessment";
import { reviewProposal, type Idea } from "./ideas";
import { opportunityStage, opportunityReviewTask, radarStudyReady } from "./opportunityPolicy";
import { completeStudy } from "../../__tests__/fixtures/idea-study";
import { policySchedule, effectivePolicy } from "./policySchedule";
import type { Policy, PolicyVersion } from "./meetingsStore";

const time = new Date("2026-12-01T12:00:00Z");
const idea: Idea = {
  id:"test", revision:1, title:"مثال", hypothesis:"دراسة اختبارية", budgetSAR:0, source:"TEAM",
  proposedBy:"rased", proposedByName:"test", horizonDays:14, status:"UNDER_STUDY", tier:"T0", tierLabel:"test",
  createdAt:time.toISOString(), recommendations:[],
  aggregate:{verdict:"CONDITIONAL", summary:"", confidence:0, generationKey:"radar:مثال",
    assessment:assessIdea(0,{...completeStudy,kind:"COMMERCIAL"},"OPERATING_RECORDS",time)},
};
const opinion = {status:"CLEARED",revision:1,note:"مذكرة اختبارية تتضمن المرجع والنتيجة."} as const;
const legal = reviewProposal(idea,"majed",opinion,time);
const reviewed = reviewProposal({...legal,revision:2},"hares",{...opinion,revision:2},time);

describe("opportunity review file",()=>{
  it.each(["OWNER","TEAM"] as const)("holds a red %s study at zero budget",source=>{
    const held = reviewProposal({...idea,source},"majed",{...opinion,status:"BLOCKED"},time);
    expect(opportunityStage(held)).toBe("blocked");
    expect(held.approvalId).toBeUndefined();
    expect(()=>reviewProposal(held,"hares",opinion,time)).toThrow();
  });
  it("does not allow a stale, premature or relayed opinion",()=>{
    expect(()=>reviewProposal(idea,"hares",opinion,time)).toThrow();
    expect(()=>reviewProposal(idea,"sultan",opinion,time)).toThrow();
    expect(()=>reviewProposal(idea,"majed",{...opinion,revision:0},time)).toThrow();
  });
  it("requires an explicit governance disposition for conditional clearance",()=>{
    const yellow = reviewProposal(idea,"majed",{...opinion,status:"CLEARED_WITH_CONDITIONS"},time);
    expect(opportunityStage(yellow)).toBe("hares");
    expect(opportunityStage(reviewProposal(yellow,"hares",{...opinion,status:"BLOCKED"},time))).toBe("blocked");
  });
  it("routes to Sultan after 48 hours without creating an approval",()=>{
    const now = time.getTime()+48*3600000;
    expect(opportunityReviewTask(idea,now-1)).toMatchObject({reviewer:"majed",escalateTo:null});
    expect(opportunityReviewTask(legal,now)).toMatchObject({reviewer:"hares",escalateTo:"sultan"});
    expect(legal.approvalId).toBeUndefined();
  });
  it("requires study approval as well as both reviews for a radar pilot",()=>{
    expect(reviewed.status).toBe("PENDING_APPROVAL");
    expect(radarStudyReady(reviewed,idea.title)).toBe(false);
    expect(radarStudyReady({...reviewed,status:"APPROVED"},idea.title)).toBe(true);
    expect(radarStudyReady({...reviewed,status:"APPROVED"},"غير مطابق")).toBe(false);
  });
  it("requires a complete stop plan",()=>{
    for(const key of ["stopOwner","stopCondition","reviewDate"]) {
      expect(assessIdea(0,{...completeStudy,[key]:""}).readyForDecision).toBe(false);
    }
  });
});

describe("effective policy",()=>{
  const p = {id:"p",tenantId:"example",department:"general",version:3,approvedVersion:2,approvedAt:"2026-11-29T22:00:00Z"} as Policy;
  it("uses the Riyadh sign-off date and clamps month end",()=>{
    expect(policySchedule(p,"2027-02-28")).toMatchObject({due:"2027-02-28",state:"due"});
    expect(policySchedule({...p,department:"procurement"}).due).toBe("2027-05-30");
    expect(policySchedule({...p,department:"sales",approvedVersion:3}).state).toBe("event");
    expect(policySchedule({...p,approvedVersion:3}).state).toBe("changed");
  });
  it("never substitutes draft text for approved text",()=>{
    const v={policyId:p.id,tenantId:p.tenantId,version:2,content:"approved"} as PolicyVersion;
    const draft={...v,version:3,content:"draft"};
    expect(effectivePolicy(p,[draft,{...v,tenantId:"other"}])).toBeNull();
    expect(effectivePolicy(p,[draft,v])?.content).toBe("approved");
  });
});
