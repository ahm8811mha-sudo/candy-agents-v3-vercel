import { expect, it, vi, beforeEach, afterEach } from "vitest";
import { reviewMail, createDraft, sendCorrespondence, listCorrespondence } from "./correspondence";
import { sendGmailMessage } from "./gmailProvider";

vi.mock("./gmailProvider",()=>({ hasGmailEnv:()=>true, sendGmailMessage:vi.fn(async()=>({ok:true,messageId:"fixture",reason:"test"})) }));
const message = {toEmail:"test@example.invalid", subject:"fixture", bodyText:"synthetic test"};
beforeEach(()=>{ vi.stubEnv("EMAIL_PROVIDER","GMAIL"); vi.clearAllMocks(); });
it("saves an outgoing draft as needing approval",async()=>{
  const draft=await createDraft(message);
  expect(draft.needsApproval).toBe(true);
  expect((await listCorrespondence()).find(m=>m.id===draft.id)?.needsApproval).toBe(true);
});
it("does not deliver a direct request or a draft without approvals",async()=>{
  await expect(sendCorrespondence(message)).rejects.toThrow();
  expect(sendGmailMessage).not.toHaveBeenCalled();
});
afterEach(()=>vi.unstubAllEnvs());
const owner={role:"OWNER",authMethod:"OWNER_DEVICE",name:"Test"} as const;
const note="Documented review for synthetic message";
async function reviewed() {
  let draft = await createDraft({...message,needsApproval:true});
  for (const agent of ["majed","hares","sultan"]) {
    draft = await reviewMail(agent,{id:draft.id,revision:draft.revision!,accepted:true,note});
  }
  return {...message,id:draft.id,revision:draft.revision};
}
it("prevents skipping a reviewer, reusing a refusal, or sending a changed message",async()=>{
  const draft=await createDraft({...message,needsApproval:true});
  const review={id:draft.id,revision:0,accepted:true,note};
  await expect(reviewMail("hares",review)).rejects.toThrow();
  await reviewMail("majed",{...review,accepted:false});
  await expect(reviewMail("hares",{...review,revision:1})).rejects.toThrow();
  const input=await reviewed();
  await expect(sendCorrespondence(input,{...owner,role:"ADMIN"})).rejects.toThrow();
  await expect(sendCorrespondence({...input,toEmail:"other@example.invalid"},owner)).rejects.toThrow();
  await expect(sendCorrespondence({...input,bodyText:"changed"},owner)).rejects.toThrow();
  expect(sendGmailMessage).not.toHaveBeenCalled();
});
it("claims a reviewed version once during concurrent approval",async()=>{
  const input=await reviewed();
  const results=await Promise.allSettled([sendCorrespondence(input,owner),sendCorrespondence(input,owner)]);
  expect(results.filter(r=>r.status==="fulfilled" && r.value.sent)).toHaveLength(1);
  expect(sendGmailMessage).toHaveBeenCalledTimes(1);
  expect((await listCorrespondence()).find(m=>m.id===input.id)).toMatchObject({status:"SENT",approvedBy:"Test",providerMessageId:"fixture"});
});
it("requires a provider receipt and never retries an ambiguous send automatically",async()=>{
  const input=await reviewed();
  vi.mocked(sendGmailMessage).mockResolvedValueOnce({ok:true,messageId:"",reason:"missing"});
  const result=await sendCorrespondence(input,owner);
  expect(result.sent).toBe(false);
  expect(result.message.status).toBe("FAILED");
  expect(result.message.sentAt).toBeUndefined();
  await expect(sendCorrespondence(input,owner)).rejects.toThrow();
  expect(sendGmailMessage).toHaveBeenCalledTimes(1);
});
