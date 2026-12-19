/**
 * Company policies: one per department, versioned, draft -> reviewed -> approved.
 *
 *   upsert_draft / mark_reviewed / submit_for_approval   -> the bridge (employees)
 *   approve / return_to_draft                            -> the chairman, inside the site, never the bridge
 *
 * Approval is a separate function that takes the owner's name from the
 * authenticated session; the bridge route has no way to reach it.
 */
import { policySchedule } from "./policySchedule";
import { z } from "zod";
import { employeeName, isEmployee, MEETING_CHAIR, RuleError, type OpResult, type Unapplied } from "./meetings";
import { EMPLOYEE_POLICY_DEPARTMENT, isPolicyDepartment, policyIdFor, POLICY_DEPARTMENTS } from "./policyDepartments";
import type { MeetingsStore, Policy, PolicyVersion } from "./meetingsStore";

export const policyActionSchemas = {
  upsert_draft: z.object({
    department: z.string().trim().min(2).max(40),
    title: z.string().trim().min(3).max(200),
    content: z.string().trim().min(30).max(40_000),
    meetingId: z.string().trim().min(3).max(120).optional(),
    note: z.string().trim().max(600).optional(),
  }),
  mark_reviewed: z.object({
    requiresRegulatory:z.boolean().optional(),
    department: z.string().trim().min(2).max(40),
    version: z.number().int().min(1),
    note: z.string().trim().max(600).optional(),
  }),
  submit_for_approval: z.object({
    department: z.string().trim().min(2).max(40),
    version: z.number().int().min(1),
    note: z.string().trim().max(600).optional(),
  }),
} as const;
export type PolicyAction = keyof typeof policyActionSchemas;

/** Fields an employee might send hoping to approve; each is refused by name rather than silently dropped. */
export const APPROVAL_FIELDS = ["status", "approved", "approvedBy", "approvedAt", "approvedVersion", "approve", "chairmanApproved", "chairmanNote"];

const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
export const STATUS_LABEL: Record<Policy["status"], string> = { DRAFT: "مسودة", REVIEWED: "مدققة", APPROVED: "معتمدة" };

export type PolicyDeps = { store: MeetingsStore; tenant: string; now?: Date; dryRun?: boolean };

/** Only a recorded governance assessment can waive the conditional marketing check. */
export function policyReviews(p:Policy) {
  const done=(p.reviewTrail || []).filter(r=>r.version===p.version);
  let route=["hares","majed"];
  if (["procurement","finance","government-relations"].includes(p.department)) route=["hares"];
  if (p.department==="governance" && p.author==="hares") route=["majed"];
  if (p.department==="governance" && p.author==="majed") route=["hares"];
  if (p.department==="accounting" || p.department==="marketing") route.unshift("abdulrahman");
  if (p.department==="marketing" && done.some(r=>r.by==="hares" && r.requiresRegulatory===false && (r.note?.trim().length || 0)>=10)) route.pop();
  const valid = done.every((r,i)=>r.by===route[i] && r.by!==p.author && Number.isFinite(Date.parse(r.at)));
  const complete = valid && done.length===route.length;
  const next = p.status==="DRAFT" && !p.chairmanNote && valid ? route[done.length] ?? null : null;
  return {done,next,complete};
}

export async function runPolicyAction(deps: PolicyDeps, actor: string, action: PolicyAction, input: Record<string, unknown>): Promise<OpResult<Record<string, unknown>>> {
  const { store, tenant, dryRun = false } = deps;
  const iso = (deps.now || new Date()).toISOString();
  if (!isEmployee(actor)) throw new RuleError("موظف غير معروف.", 403);
  const parsed = policyActionSchemas[action].safeParse(input);
  if (!parsed.success) throw new RuleError(parsed.error.issues.map((i) => `${i.path.join(".") || "الطلب"}: ${i.message}`).join(" · "));
  const data = parsed.data as Record<string, any>;
  if (!isPolicyDepartment(data.department)) throw new RuleError(`إدارة غير معروفة: ${data.department}. المتاح: ${Object.keys(POLICY_DEPARTMENTS).join("، ")}.`);
  const id = policyIdFor(tenant, data.department);
  const existing = await store.getPolicy(tenant, id);
  const unapplied: Unapplied[] = [];

  if (action === "upsert_draft") {
    if (actor!==MEETING_CHAIR && EMPLOYEE_POLICY_DEPARTMENT[actor]!==data.department &&
        !(actor==="majed" && data.department==="governance")) throw new RuleError("إعداد السياسة لإدارتها أو للمكتب التنفيذي.",403);
    if (data.meetingId && !(await store.getMeeting(tenant, data.meetingId))) {
      unapplied.push({ field: "meetingId", reason: "الاجتماع غير موجود؛ لم تُربط السياسة به." });
      data.meetingId = undefined;
    }
    if (existing && existing.content === data.content && existing.title === data.title && data.meetingId && data.meetingId !== existing.meetingId) {
      // Same text, newly tied to a meeting: link it without creating a version.
      if (!dryRun) await store.savePolicy({ ...existing, meetingId: data.meetingId, updatedAt: iso },existing);
      return { result: { policyId: id, version: existing.version, status: existing.status, versionCreated: false, meetingLinked: true }, unapplied, dryRun };
    }
    if (existing && existing.content === data.content && existing.title === data.title) {
      const returned = existing.status === "DRAFT" && existing.chairmanNote;
      return { result: { policyId: id, version: existing.version, status: existing.status, versionCreated: false, note: returned ? "المحتوى مطابق للنسخة المعادة من الرئيس؛ عدّله بحسب ملاحظته ثم أعد الإرسال." : "المحتوى مطابق للنسخة الحالية؛ لم تُنشأ نسخة جديدة." }, unapplied, dryRun };
    }
    const version = existing ? existing.version + 1 : 1;
    const row: Policy = {
      id, tenantId: tenant, department: data.department, departmentName: POLICY_DEPARTMENTS[data.department], title: data.title, status: "DRAFT",
      reviewTrail:existing?.reviewTrail || [], version, approvedVersion: existing?.approvedVersion ?? null, content: data.content, meetingId: data.meetingId || existing?.meetingId || null, author: actor,
      reviewedBy: null, reviewedAt: null, submittedBy: null, submittedAt: null, approvedBy: existing?.approvedBy ?? null,
      approvedAt: existing?.approvedAt ?? null, chairmanNote: null, createdAt: existing?.createdAt || iso, updatedAt: iso,
    };
    const versionRow: PolicyVersion = { id: newId("pv"), tenantId: tenant, policyId: id, version, title: data.title, content: data.content, author: actor, note: data.note || null, meetingId: row.meetingId, createdAt: iso };
    if (!dryRun) { await store.savePolicy(row,existing); await store.addVersion(versionRow); }
    return { result: { policyId: id, created: !existing, versionCreated: true, version, status: "DRAFT", url: `/policies/${id}`, approvedVersionInForce: row.approvedVersion }, unapplied, dryRun };
  }

  if (!existing) throw new RuleError("لا توجد سياسة لهذه الإدارة بعد؛ ابدأ بمسودة.", 404);
  if (data.version !== existing.version) throw new RuleError(`الإصدار الحالي ${existing.version}، لا ${data.version}. اقرأ الإصدار الحالي أولاً.`, 409);

  if (action === "mark_reviewed") {
    if (existing.status !== "DRAFT") throw new RuleError(existing.status === "REVIEWED" ? "السياسة مدققة سابقاً." : "هذا الإصدار معتمد.", 409);
    if (actor === existing.author) throw new RuleError("لا يدقق الموظف مسودته بنفسه؛ يدققها موظف آخر (الحوكمة أو من يحدده سلطان).", 403);
    if (existing.chairmanNote) throw new RuleError("عدّل المسودة المعادة قبل إعادة التدقيق.",409);
    const review=policyReviews(existing);
    if (actor!==review.next) throw new RuleError("التدقيق الحالي من اختصاص " + employeeName(review.next || "hares"),403);
    const conditional = existing.department==="marketing" && actor==="hares";
    if (data.requiresRegulatory!==undefined && !conditional) throw new RuleError("تحديد الحاجة النظامية لحارس في التسويق فقط.",403);
    if (conditional && data.requiresRegulatory===false && (data.note?.trim().length || 0)<10) throw new RuleError("وثّق سبب عدم الحاجة إلى مراجعة نظامية.");
    const entry={version:existing.version,by:actor,at:iso,note:data.note,requiresRegulatory:data.requiresRegulatory};
    const next: Policy = { ...existing, reviewTrail:[...(existing.reviewTrail || []),entry], reviewedBy:actor, reviewedAt:iso, updatedAt:iso };
    const progress=policyReviews(next);
    if(progress.complete) next.status="REVIEWED";
    if (!dryRun) await store.savePolicy(next,existing);
    return { result: { policyId:id,version:existing.version,status:next.status,reviewedBy:actor,nextReviewer:progress.next },unapplied,dryRun };
  }

  // submit_for_approval
  if (actor !== MEETING_CHAIR) throw new RuleError("رفع السياسة لاعتماد رئيس مجلس الإدارة لسلطان وحده.", 403);
  if (existing.status !== "REVIEWED") throw new RuleError(existing.status === "APPROVED" ? "هذا الإصدار معتمد بالفعل." : "لا تُرفع للاعتماد قبل أن تُدقَّق.", 409);
  if (!policyReviews(existing).complete) throw new RuleError("لم يكتمل تدقيق هذا الإصدار.",409);
  if (existing.submittedAt) return { result: { policyId: id, version: existing.version, submitted: false, note: "مرفوعة للاعتماد سابقاً." }, unapplied, dryRun };
  const next: Policy = { ...existing, submittedBy: actor, submittedAt: iso, updatedAt: iso };
  if (!dryRun) await store.savePolicy(next,existing);
  return { result: { policyId: id, version: existing.version, submitted: true, status: "REVIEWED", awaiting: "اعتماد رئيس مجلس الإدارة داخل الموقع", url: `/policies/${id}` }, unapplied, dryRun };
}

/** Fields in the request body that the action does not take, each with its reason. Approval fields get a specific reason. */
export function unappliedFields(raw: Record<string, unknown>, allowed: string[]): Unapplied[] {
  return Object.keys(raw).filter((k) => !allowed.includes(k)).map((field) => ({
    field,
    reason: APPROVAL_FIELDS.includes(field) ? "الاعتماد النهائي لرئيس مجلس الإدارة وحده من داخل الموقع؛ لا يُطبَّق عبر الجسر." : "حقل غير معروف لهذا الإجراء ولم يُطبّق.",
  }));
}

export type ChairmanDecision = { action: "approve" | "return"; version: number; note?: string };
/** Chairman only. The caller must already have proven an owner session; `ownerName` comes from that session. */
export async function decidePolicyAsChairman(deps: { store: MeetingsStore; tenant: string; now?: Date }, id: string, ownerName: string, decision: ChairmanDecision) {
  const { store, tenant } = deps;
  const iso = (deps.now || new Date()).toISOString();
  const policy = await store.getPolicy(tenant, id);
  if (!policy) throw new RuleError("السياسة غير موجودة.", 404);
  if (decision.version !== policy.version) throw new RuleError(`الإصدار الحالي ${policy.version}؛ حدّث الصفحة.`, 409);
  if (policy.status !== "REVIEWED" || !policy.submittedAt) throw new RuleError("السياسة لم تُدقَّق وتُرفع لاعتمادك بعد.", 409);
  if (decision.action==="approve" && (policy.submittedBy!==MEETING_CHAIR || !policyReviews(policy).complete)) throw new RuleError("يلزم تدقيق الإصدار ورفعه من سلطان.",409);
  if (decision.action==="approve") {
    const archived = (await store.listVersions(tenant,id)).find(v=>v.version===policy.version);
    if (!archived || archived.content!==policy.content || archived.title!==policy.title) throw new RuleError("لا تطابق المسودة الإصدار المؤرشف.",409);
  }
  if (decision.action === "return" && (decision.note || "").trim().length < 5) throw new RuleError("اكتب ملاحظة الإعادة (٥ أحرف على الأقل).");
  const next: Policy = decision.action === "approve"
    ? { ...policy, status: "APPROVED", approvedVersion: policy.version, approvedBy: ownerName, approvedAt: iso, chairmanNote: decision.note?.trim() || null, updatedAt: iso }
    : { ...policy, status: "DRAFT", reviewedBy: null, reviewedAt: null, submittedBy: null, submittedAt: null, chairmanNote: decision.note!.trim(), updatedAt: iso };
  await store.savePolicy(next,policy);
  return next;
}

export async function policyList(store: MeetingsStore, tenant: string) {
  const rows = await store.listPolicies(tenant);
  return Object.entries(POLICY_DEPARTMENTS).map(([department, departmentName]) => {
    const row = rows.find((p) => p.department === department);
    return row ? { ...row, nextReviewer:policyReviews(row).next, schedule: policySchedule(row), content: undefined, exists: true, awaitingChairman: row.status === "REVIEWED" && Boolean(row.submittedAt), authorName: employeeName(row.author) } : { department, departmentName, exists: false, id: policyIdFor(tenant, department) };
  });
}

/** Policies waiting for the chairman: reviewed and submitted by Sultan. */
export async function policiesAwaitingChairman(store: MeetingsStore, tenant: string) {
  return (await store.listPolicies(tenant)).filter((p) => p.status === "REVIEWED" && p.submittedAt);
}
