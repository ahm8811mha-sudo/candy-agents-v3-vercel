import { describe, expect, it } from "vitest";
import { createMemoryStore } from "./meetingsStore";
import { meetingAttachment, meetingDetail, meetingList, runMeetingAction, RuleError } from "./meetings";
import { decidePolicyAsChairman, policiesAwaitingChairman, policyList, runPolicyAction, unappliedFields } from "./policies";
import { COMPANY_WIDE_POLICIES, EMPLOYEE_POLICY_DEPARTMENT, POLICY_DEPARTMENTS } from "./policyDepartments";
import { employeeIds, employeeName } from "./meetings";
import { isChairmanSession } from "./meetingsBridge";

const T = "t1";
const content = "## الغرض\nنص السياسة الكامل بما يكفي ليقبله النظام كمسودة حقيقية.";

async function open(store = createMemoryStore()) {
  const out = await runMeetingAction({ store, tenant: T }, "sultan", "create_meeting", { title: "اجتماع السياسات", date: "2026-12-05", agenda: ["الأمن", "الصرف"], attendees: ["it", "hares", "ghost"], decisions: "تقرر كتابة سياسة لكل إدارة." });
  return { store, id: out.result.meetingId as string, out };
}

describe("meetings", () => {
  it("creates once, reports attendees it could not add, and records the legacy decisions text as a decision", async () => {
    const { store, id, out } = await open();
    expect(out.result.created).toBe(true);
    expect(out.unapplied).toEqual([{ field: "attendees[ghost]", reason: expect.any(String) }]);
    const again = await runMeetingAction({ store, tenant: T }, "sultan", "create_meeting", { title: "اجتماع السياسات", date: "2026-12-05" });
    expect(again.result).toMatchObject({ created: false, meetingId: id });
    const d = await meetingDetail(store, T, id);
    expect(d.meeting.attendees).toEqual(["it", "hares"]);
    expect(d.decisions).toHaveLength(1);
  });

  it("only Sultan opens, decides and closes; anyone files their own contribution", async () => {
    const { store, id } = await open();
    const run = (actor: string, action: any, input: any) => runMeetingAction({ store, tenant: T }, actor, action, input);
    await expect(run("it", "create_meeting", { title: "اجتماع آخر" })).rejects.toMatchObject({ status: 403 });
    await expect(run("it", "add_decision", { meetingId: id, body: "قرار من غير رئيس" })).rejects.toBeInstanceOf(RuleError);
    await expect(run("it", "close_meeting", { meetingId: id })).rejects.toMatchObject({ status: 403 });
    const c = await run("khalid", "add_contribution", { meetingId: id, body: "مداخلة خالد عن الموردين", agendaItem: 2 });
    expect(c.result).toMatchObject({ created: true, agentId: "khalid", attendeeAdded: true });
    expect((await run("khalid", "add_contribution", { meetingId: id, body: "مداخلة خالد عن الموردين" })).result.created).toBe(false);
    await expect(run("khalid", "add_contribution", { meetingId: id, body: "باسم غيري", agentId: "hares" })).rejects.toMatchObject({ status: 403 });
    const onBehalf = await run("sultan", "add_contribution", { meetingId: id, body: "رأي حارس نقلاً عنه", agentId: "hares", agendaItem: 9 });
    expect(onBehalf.unapplied[0].field).toBe("agendaItem");
    const closed = await run("sultan", "close_meeting", { meetingId: id, summary: "ملخص", minutes: "## المحضر\nنص" });
    expect(closed.result.closed).toBe(true);
    await expect(run("it", "add_contribution", { meetingId: id, body: "بعد الإغلاق" })).rejects.toMatchObject({ status: 409 });
    const list = await meetingList(store, T);
    expect(list[0]).toMatchObject({ status: "CLOSED", contributions: 2, decisions: 1, hasMinutes: true });
  });

  it("dryRun validates and writes nothing", async () => {
    const store = createMemoryStore();
    const out = await runMeetingAction({ store, tenant: T, dryRun: true }, "sultan", "create_meeting", { title: "تجربة", date: "2026-12-05" });
    expect(out.dryRun).toBe(true);
    expect(await store.listMeetings(T)).toHaveLength(0);
  });

  it("never stores a box path as an attachment: it is refused by name, or stored as text on its own page", async () => {
    const { store, id } = await open();
    const run = (actor: string, action: any, input: any) => runMeetingAction({ store, tenant: T }, actor, action, input);
    const refused = await run("it", "add_attachment", { meetingId: id, label: "سياسة التقنية", url: "/workspace/orvanta/policies/drafts/it.md" }).catch((e) => e);
    expect(refused).toBeInstanceOf(RuleError);
    expect(refused.unapplied[0].field).toBe("url");
    await expect(run("it", "add_attachment", { meetingId: id, label: "x", url: "javascript:alert(1)" })).rejects.toBeInstanceOf(RuleError);
    const link = await run("it", "add_attachment", { meetingId: id, label: "السياسة", url: "/policies/pol-t-it" });
    expect(link.result.created).toBe(true);
    const text = await run("it", "add_attachment", { meetingId: id, label: "مسودة", content: "## عنوان\nنص", url: "/workspace/x.md" });
    expect(text.result.url).toMatch(new RegExp(`^/meetings/${id}/attachments/att-`));
    expect((await run("it", "add_attachment", { meetingId: id, label: "مسودة", content: "## عنوان\nنص" })).result.created).toBe(false);
    const att = await meetingAttachment(store, T, id, text.result.attachmentId as string);
    expect(att.content).toBe("## عنوان\nنص");
    const detail = await meetingDetail(store, T, id);
    expect(JSON.stringify(detail.meeting.attachments)).not.toContain("نص");
    expect(detail.meeting.attachments.every((a) => !/^\/workspace/.test(a.url))).toBe(true);
    const created = await run("sultan", "create_meeting", { title: "اجتماع مرفقات", date: "2026-12-06", attachments: [{ label: "ملف", url: "/workspace/a.md" }, { label: "صفحة", url: "https://example.com/a" }] });
    expect(created.unapplied.map((u) => u.field)).toEqual(["attachments[0].url"]);
    const c = await run("it", "add_contribution", { meetingId: id, body: "مداخلة بمرفق", attachments: [{ label: "ملف", url: "/workspace/a.md" }] });
    expect(c.unapplied[0].field).toBe("attachments[0].url");
  });

  it("Sultan or It can repair, replace and remove attachments; others cannot", async () => {
    const store = createMemoryStore();
    const run = (actor: string, action: any, input: any) => runMeetingAction({ store, tenant: T }, actor, action, input);
    const id = (await run("sultan", "create_meeting", { title: "اجتماع قديم", date: "2026-12-05" })).result.meetingId as string;
    // a legacy, path-only attachment as it exists in production
    const m = (await store.getMeeting(T, id))!;
    await store.saveMeeting({ ...m, attachments: [{ label: "قديم", url: "/workspace/orvanta/policies/drafts/opportunities.md" }, { label: "مكرر", url: "/policies/pol-t-it" }, { label: "مكرر", url: "/workspace/it.md" }] });
    await expect(run("hares", "replace_attachment", { meetingId: id, matchUrl: "/workspace/orvanta/policies/drafts/opportunities.md", label: "x" })).rejects.toMatchObject({ status: 403 });
    await expect(run("it", "replace_attachment", { meetingId: id, matchUrl: "/workspace/orvanta/policies/drafts/opportunities.md", url: "/workspace/other.md" })).rejects.toBeInstanceOf(RuleError);
    const r = await run("it", "replace_attachment", { meetingId: id, matchUrl: "/workspace/orvanta/policies/drafts/opportunities.md", label: "سياسة الفرص (راصد)", url: "/policies/pol-t-opportunities" });
    expect(r.result).toMatchObject({ replaced: true, url: "/policies/pol-t-opportunities", label: "سياسة الفرص (راصد)" });
    const t = await run("sultan", "replace_attachment", { meetingId: id, matchUrl: "/workspace/it.md", content: "نص كامل" });
    expect(t.result.url).toMatch(/\/attachments\/att-/);
    expect((await store.getMeeting(T, id))!.attachments[2].sourcePath).toBe("/workspace/it.md");
    expect((await run("it", "remove_attachment", { meetingId: id, matchUrl: "/policies/pol-t-it" })).result.removed).toBe(true);
    const left = (await meetingDetail(store, T, id)).meeting.attachments;
    expect(left.map((a) => a.label)).toEqual(["سياسة الفرص (راصد)", "مكرر"]);
    expect(left.every((a) => a.url.startsWith("/"))).toBe(true);
  });
});

describe("policies", () => {
  const run = (store: any, actor: string, action: any, input: any, dryRun = false) => runPolicyAction({ store, tenant: T, dryRun }, actor, action, input);

  it("draft -> reviewed by someone else -> submitted by Sultan -> approved only through the chairman function", async () => {
    const { store, id } = await open();
    const draft = await run(store, "it", "upsert_draft", { department: "it", title: "سياسة التقنية والأمن", content, meetingId: id });
    expect(draft.result).toMatchObject({ created: true, version: 1, status: "DRAFT" });
    expect((await run(store, "it", "upsert_draft", { department: "it", title: "سياسة التقنية والأمن", content })).result.versionCreated).toBe(false);
    await expect(run(store, "it", "mark_reviewed", { department: "it", version: 1 })).rejects.toMatchObject({ status: 403 });
    await expect(run(store, "hares", "mark_reviewed", { department: "it", version: 7 })).rejects.toMatchObject({ status: 409 });
    await expect(run(store, "hares", "submit_for_approval", { department: "it", version: 1 })).rejects.toMatchObject({ status: 403 });
    await run(store, "hares", "mark_reviewed", { department: "it", version: 1 });
    await run(store, "majed", "mark_reviewed", { department: "it", version: 1 });
    await expect(run(store, "hares", "submit_for_approval", { department: "it", version: 1 })).rejects.toMatchObject({ status: 403 });
    expect(await policiesAwaitingChairman(store, T)).toHaveLength(0);
    const sub = await run(store, "sultan", "submit_for_approval", { department: "it", version: 1 });
    expect(sub.result.submitted).toBe(true);
    const waiting = await policiesAwaitingChairman(store, T);
    expect(waiting).toHaveLength(1);
    await expect(decidePolicyAsChairman({ store, tenant: T }, waiting[0].id, "أحمد", { action: "return", version: 1 })).rejects.toBeInstanceOf(RuleError);
    const done = await decidePolicyAsChairman({ store, tenant: T }, waiting[0].id, "أحمد", { action: "approve", version: 1 });
    expect(done).toMatchObject({ status: "APPROVED", approvedVersion: 1, approvedBy: "أحمد" });
    expect(await policiesAwaitingChairman(store, T)).toHaveLength(0);
  });

  it("the same text can be tied to a meeting afterwards without a new version", async () => {
    const { store, id } = await open();
    await run(store, "it", "upsert_draft", { department: "it", title: "سياسة", content });
    const out = await run(store, "it", "upsert_draft", { department: "it", title: "سياسة", content, meetingId: id });
    expect(out.result).toMatchObject({ versionCreated: false, meetingLinked: true, version: 1 });
    expect((await store.getPolicy(T, `pol-${T}-it`))!.meetingId).toBe(id);
    expect(await store.listVersions(T, `pol-${T}-it`)).toHaveLength(1);
  });

  it("editing an approved policy opens a new draft and keeps the approved version in force", async () => {
    const { store } = await open();
    await run(store, "it", "upsert_draft", { department: "it", title: "سياسة", content });
    await run(store, "hares", "mark_reviewed", { department: "it", version: 1 });
    await run(store, "majed", "mark_reviewed", { department: "it", version: 1 });
    await run(store, "sultan", "submit_for_approval", { department: "it", version: 1 });
    await decidePolicyAsChairman({ store, tenant: T }, `pol-${T}-it`, "أحمد", { action: "approve", version: 1 });
    const next = await run(store, "it", "upsert_draft", { department: "it", title: "سياسة", content: `${content}\nإضافة جديدة.` });
    expect(next.result).toMatchObject({ version: 2, status: "DRAFT", approvedVersionInForce: 1 });
    expect((await store.listVersions(T, `pol-${T}-it`)).map((v: any) => v.version)).toEqual([2, 1]);
  });

  it("the chairman can send it back; the note is required and the draft must change", async () => {
    const { store } = await open();
    await run(store, "it", "upsert_draft", { department: "it", title: "سياسة", content });
    await run(store, "hares", "mark_reviewed", { department: "it", version: 1 });
    await run(store, "majed", "mark_reviewed", { department: "it", version: 1 });
    await run(store, "sultan", "submit_for_approval", { department: "it", version: 1 });
    const back = await decidePolicyAsChairman({ store, tenant: T }, `pol-${T}-it`, "أحمد", { action: "return", version: 1, note: "وضّح التصعيد" });
    expect(back).toMatchObject({ status: "DRAFT", chairmanNote: "وضّح التصعيد", submittedAt: null });
    expect((await run(store, "it", "upsert_draft", { department: "it", title: "سياسة", content })).result.versionCreated).toBe(false);
  });

  it("refuses unknown departments and reports approval fields as unapplied by name", async () => {
    const store = createMemoryStore();
    await expect(run(store, "it", "upsert_draft", { department: "moon", title: "سياسة", content })).rejects.toBeInstanceOf(RuleError);
    const un = unappliedFields({ department: "it", status: "APPROVED", approvedBy: "x", colour: "red" }, ["department", "title"]);
    expect(un.map((u) => u.field)).toEqual(["status", "approvedBy", "colour"]);
    expect(un[0].reason).toContain("رئيس مجلس الإدارة");
    expect(un[2].reason).toContain("غير معروف");
  });

  it("dryRun writes nothing, and the list has one row per department", async () => {
    const store = createMemoryStore();
    const out = await run(store, "it", "upsert_draft", { department: "it", title: "سياسة", content }, true);
    expect(out.dryRun).toBe(true);
    expect(await store.listPolicies(T)).toHaveLength(0);
    const rows = await policyList(store, T);
    expect(rows.length).toBe(Object.keys(POLICY_DEPARTMENTS).length);
    expect(rows.every((r: any) => r.exists === false)).toBe(true);
  });
});

describe("chairman session", () => {
  it("is the owner's own session only", () => {
    expect(isChairmanSession({ role: "OWNER", authMethod: "OWNER_DEVICE" })).toBe(true);
    expect(isChairmanSession({ role: "ADMIN", authMethod: "SYSTEM_KEY" })).toBe(false);
    expect(isChairmanSession({ role: "OWNER", authMethod: "SYSTEM_KEY" })).toBe(false);
    expect(isChairmanSession({ role: "ADMIN", authMethod: "CRON" })).toBe(false);
    expect(isChairmanSession({ role: "CEO", authMethod: "SUPABASE" })).toBe(false);
  });
});

describe("policy departments", () => {
  it("every employee, Rayyan (diwan) and It included, maps to a policy department, and every department has an employee", () => {
    for (const id of employeeIds()) expect(POLICY_DEPARTMENTS[EMPLOYEE_POLICY_DEPARTMENT[id]], id).toBeTruthy();
    expect(Object.keys(POLICY_DEPARTMENTS).filter((d) => !COMPANY_WIDE_POLICIES.includes(d)).every((d) => Object.values(EMPLOYEE_POLICY_DEPARTMENT).includes(d))).toBe(true);
    expect(employeeName("diwan")).toBe("ريّان");
    expect(POLICY_DEPARTMENTS.opportunities).toBe("الفرص والاستخبارات");
    expect(POLICY_DEPARTMENTS.diwan).toBe("الديوان التنفيذي");
  });
});

describe("policy reviewer routing",()=>{
  it.each([
    ["accounting",["abdulrahman","hares","majed"]],
    ["it",["hares","majed"]],
    ["finance",["hares"]],
    ["procurement",["hares"]],
    ["marketing",["abdulrahman","hares","majed"]],
  ] as const)("records the required reviews of %s on the same version",async(department,sequence)=>{
    const d={store:createMemoryStore(),tenant:T};
    const input={department,version:1};
    const draft={department,title:"سياسة اختبار",content};
    await runPolicyAction(d,"sultan","upsert_draft",draft);
    await expect(runPolicyAction(d,"noura","mark_reviewed",input)).rejects.toMatchObject({status:403});
    for (const actor of sequence) {
      await expect(runPolicyAction(d,"sultan","submit_for_approval",input)).rejects.toMatchObject({status:409});
      await runPolicyAction(d,actor,"mark_reviewed",input);
    }
    await runPolicyAction(d,"sultan","submit_for_approval",input);
    await decidePolicyAsChairman(d,"pol-"+T+"-"+department,"owner",{action:"approve",version:1});
    await runPolicyAction(d,"sultan","upsert_draft",{...draft,content:content+" amended"});
    const policy=await d.store.getPolicy(T,"pol-"+T+"-"+department);
    expect(policy?.reviewTrail?.map(r=>r.by)).toEqual(sequence);
    expect(policy?.approvedVersion).toBe(1);
    await expect(runPolicyAction(d,"sultan","submit_for_approval",{department,version:2})).rejects.toMatchObject({status:409});
  });
  it("requires the marketing exception to be assessed and documented by governance",async()=>{
    const d={store:createMemoryStore(),tenant:T};
    const input={department:"marketing",version:1};
    await runPolicyAction(d,"noura","upsert_draft",{department:"marketing",title:"سياسة اختبار",content});
    await runPolicyAction(d,"abdulrahman","mark_reviewed",input);
    await expect(runPolicyAction(d,"hares","mark_reviewed",{...input,requiresRegulatory:false})).rejects.toBeInstanceOf(RuleError);
    const out=await runPolicyAction(d,"hares","mark_reviewed",{...input,requiresRegulatory:false,note:"تنسيق داخلي لا يمس المتطلبات النظامية"});
    expect(out.result.status).toBe("REVIEWED");
  });
});
