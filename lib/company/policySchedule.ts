import { riyadhToday } from "./riyadhTime";
import type { Policy, PolicyVersion } from "./meetingsStore";

// The reviewed versions are a baseline for change detection, not an assertion of compliance.
// Sales is event-driven. The other policies also require review on material changes.
const baseline: Record<string, [number, number | null, string]> = {
  general: [2,3,"تغيّر وضع السجل أو قرار المالك"],
  executive: [2,3,"تغيّر الصلاحيات"],
  finance: [2,3,"تغيّر الأنظمة الضريبية أو الصلاحيات"],
  accounting: [2,3,"تغيّر المتطلبات المحاسبية"],
  governance: [3,3,"تعميم أو تجاوز أو تغيّر الصلاحيات"],
  "government-relations": [3,3,"تغيّر السجل أو الأنظمة أو وقوع حادثة"],
  it: [2,3,"حادثة أمنية أو تغيير الجسر أو سلسلة الاعتماد"],
  marketing: [3,3,"تغيّر الصلاحيات أو فشل حملة"],
  operations: [3,3,"تغيّر السجل أو إطلاق جديد"],
  opportunities: [2,3,"تغيّر جوهري أو تعميم"],
  procurement: [2,6,"تغيّر الوضع النظامي أو نموذج العمل أو تعميم"],
  diwan: [3,3,"صدور تعميم أو تعديله"],
  sales: [3,null,"تغيّر نظامي أو قبل إطلاق تجربة الطلب"],
};

export function policySchedule(p: Policy, today = riyadhToday()) {
  const rule = baseline[p.department];
  if (!p.approvedVersion) return { state: "unapproved", due: null, trigger: null };
  if (!rule || rule[0] !== p.approvedVersion) return { state: "changed", due: null, trigger: null };
  const [, months, trigger] = rule;
  if (!months) return { state: "event", due: null, trigger };
  if (!p.approvedAt || !Number.isFinite(Date.parse(p.approvedAt))) return { state: "unknown", due: null, trigger };
  const [year,month,day] = riyadhToday(new Date(p.approvedAt)).split("-").map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  const due = new Date(Date.UTC(year, month - 1 + months, Math.min(day,last))).toISOString().slice(0,10);
  return { state: today >= due ? "due" : "scheduled", due, trigger };
}

export function effectivePolicy(p: Policy, versions: PolicyVersion[]) {
  if (!p.approvedVersion) return null;
  const approved = versions.find(v => v.policyId === p.id && v.tenantId === p.tenantId && v.version === p.approvedVersion);
  if (!approved) return null;
  return { version:approved.version, title:approved.title, content:approved.content, approvedAt:p.approvedAt };
}
