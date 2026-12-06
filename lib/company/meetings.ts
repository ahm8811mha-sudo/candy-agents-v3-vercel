/**
 * Team meetings and minutes. Pure rules over a MeetingsStore.
 *
 * Who may do what (the bridge route names the acting employee; only Sultan,
 * the CEO, runs the meeting):
 *   create / update / decide / close  -> sultan
 *   contribution, attachment          -> any employee (an entry is always filed under its author)
 * Every write can be run with dryRun: it validates and returns what would be
 * written, and writes nothing.
 */
import { z } from "zod";
import { COMPANY_AGENTS, getAgent } from "./agents";
import { isPolicyDepartment, policyIdFor } from "./policyDepartments";
import { ATTACHMENT_CONTENT_MAX, BOX_PATH_MESSAGE, isBoxPath, isOpenableUrl } from "./attachments";
import type { Attachment, Meeting, MeetingEntry, MeetingsStore } from "./meetingsStore";

export const IT_AGENT_ID = "it";
export const MEETING_CHAIR = "sultan";

export type Unapplied = { field: string; reason: string };
export type OpResult<T> = { result: T; unapplied: Unapplied[]; dryRun: boolean };

export class RuleError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 = 400, readonly unapplied: Unapplied[] = []) { super(message); this.name = "RuleError"; }
}

export function employeeIds(): string[] {
  return [...new Set([...COMPANY_AGENTS.filter((a) => a.id !== "owner").map((a) => a.id), IT_AGENT_ID])];
}
export function isEmployee(id: string) { return employeeIds().includes(id); }
export function employeeName(id: string): string {
  if (id === IT_AGENT_ID) return "It";
  if (id === "owner") return "رئيس مجلس الإدارة";
  return getAgent(id)?.name || id;
}

/** A link only. Box file paths are accepted by the schema so they can be reported by name in `unapplied`, never stored. */
const attachmentSchema = z.object({
  label: z.string().trim().min(1).max(160),
  url: z.string().trim().min(1).max(600),
});
const dateSchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ بصيغة YYYY-MM-DD");

export const meetingActionSchemas = {
  create_meeting: z.object({
    title: z.string().trim().min(3).max(200),
    date: dateSchema.optional(),
    location: z.string().trim().max(200).optional(),
    agenda: z.array(z.string().trim().min(1).max(400)).max(30).optional(),
    attendees: z.array(z.string().trim().min(2).max(40)).max(20).optional(),
    /** Legacy minutes shape: one decisions text, recorded as the first decision. */
    decisions: z.string().trim().min(1).max(8000).optional(),
    minutes: z.string().trim().max(60_000).optional(),
    attachments: z.array(attachmentSchema).max(30).optional(),
  }),
  update_meeting: z.object({
    meetingId: z.string().trim().min(3).max(120),
    agenda: z.array(z.string().trim().min(1).max(400)).max(30).optional(),
    attendees: z.array(z.string().trim().min(2).max(40)).max(20).optional(),
    location: z.string().trim().max(200).optional(),
    summary: z.string().trim().max(4000).optional(),
    minutes: z.string().trim().max(60_000).optional(),
  }),
  add_contribution: z.object({
    meetingId: z.string().trim().min(3).max(120),
    body: z.string().trim().min(3).max(8000),
    agendaItem: z.number().int().min(1).max(30).optional(),
    attachments: z.array(attachmentSchema).max(10).optional(),
    /** Sultan only: file the contribution under another employee's name. */
    agentId: z.string().trim().min(2).max(40).optional(),
  }),
  add_decision: z.object({
    meetingId: z.string().trim().min(3).max(120),
    body: z.string().trim().min(3).max(4000),
    policyDepartment: z.string().trim().min(2).max(40).optional(),
  }),
  /** A link to a real page (https or /policies/{id}...), or `content` (text/markdown) stored and shown on its own page. */
  add_attachment: z.object({
    meetingId: z.string().trim().min(3).max(120),
    label: z.string().trim().min(1).max(160),
    url: z.string().trim().min(1).max(600).optional(),
    content: z.string().trim().min(1).max(ATTACHMENT_CONTENT_MAX).optional(),
  }),
  /** Sultan or It: change an attachment's label, link or stored content. Find it by `attachmentId` or `matchUrl`. */
  replace_attachment: z.object({
    meetingId: z.string().trim().min(3).max(120),
    attachmentId: z.string().trim().min(3).max(120).optional(),
    matchUrl: z.string().trim().min(1).max(600).optional(),
    label: z.string().trim().min(1).max(160).optional(),
    url: z.string().trim().min(1).max(600).optional(),
    content: z.string().trim().min(1).max(ATTACHMENT_CONTENT_MAX).optional(),
  }),
  remove_attachment: z.object({
    meetingId: z.string().trim().min(3).max(120),
    attachmentId: z.string().trim().min(3).max(120).optional(),
    matchUrl: z.string().trim().min(1).max(600).optional(),
  }),
  close_meeting: z.object({
    meetingId: z.string().trim().min(3).max(120),
    summary: z.string().trim().max(4000).optional(),
    minutes: z.string().trim().max(60_000).optional(),
  }),
} as const;
export type MeetingAction = keyof typeof meetingActionSchemas;

const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
const riyadhDay = (now: Date) => new Date(now.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);

function requireChair(actor: string, what: string) {
  if (actor !== MEETING_CHAIR) throw new RuleError(`${what} لسلطان وحده (الرئيس التنفيذي).`, 403);
}
function requireAttachmentAdmin(actor: string) {
  if (actor !== MEETING_CHAIR && actor !== IT_AGENT_ID) throw new RuleError("تعديل المرفقات لسلطان أو للتقنية.", 403);
}
/** Keeps only attachments that open; everything else is named in `unapplied`. */
function linkOnly(list: Array<{ label: string; url: string }> | undefined, field: string): { accepted: Attachment[]; unapplied: Unapplied[] } {
  const accepted: Attachment[] = []; const unapplied: Unapplied[] = [];
  (list || []).forEach((a, i) => {
    if (isOpenableUrl(a.url)) accepted.push({ label: a.label, url: a.url });
    else unapplied.push({ field: `${field}[${i}].url`, reason: isBoxPath(a.url) ? BOX_PATH_MESSAGE : "الرابط يبدأ بـ https:// أو بمسار داخل الموقع يبدأ بـ /؛ لم يُضف." });
  });
  return { accepted, unapplied };
}
function findAttachment(meeting: Meeting, input: { attachmentId?: string; matchUrl?: string }) {
  if (!input.attachmentId && !input.matchUrl) throw new RuleError("حدّد المرفق بـ attachmentId أو matchUrl.");
  const index = meeting.attachments.findIndex((a) => (input.attachmentId && a.id === input.attachmentId) || (!input.attachmentId && a.url === input.matchUrl));
  if (index < 0) throw new RuleError("المرفق غير موجود في هذا الاجتماع.", 404);
  return index;
}
const attachmentPage = (meetingId: string, attId: string) => `/meetings/${meetingId}/attachments/${attId}`;
function splitAttendees(ids: string[] | undefined): { valid: string[]; unapplied: Unapplied[] } {
  const valid: string[] = []; const unapplied: Unapplied[] = [];
  for (const id of ids || []) {
    if (!isEmployee(id)) unapplied.push({ field: `attendees[${id}]`, reason: "ليس موظفاً معروفاً؛ لم يُضف." });
    else if (!valid.includes(id)) valid.push(id);
  }
  return { valid, unapplied };
}
async function loadMeeting(store: MeetingsStore, tenant: string, id: string) {
  const meeting = await store.getMeeting(tenant, id);
  if (!meeting) throw new RuleError("الاجتماع غير موجود.", 404);
  return meeting;
}
function requireOpen(meeting: Meeting) {
  if (meeting.status !== "OPEN") throw new RuleError("الاجتماع مغلق؛ لا تُضاف إليه مداخلات ولا قرارات.", 409);
}

export type MeetingDeps = { store: MeetingsStore; tenant: string; now?: Date; dryRun?: boolean };

export async function runMeetingAction(deps: MeetingDeps, actor: string, action: MeetingAction, input: Record<string, unknown>): Promise<OpResult<Record<string, unknown>>> {
  const { store, tenant, dryRun = false } = deps;
  const now = deps.now || new Date();
  if (!isEmployee(actor)) throw new RuleError("موظف غير معروف.", 403);
  const parsed = meetingActionSchemas[action].safeParse(input);
  if (!parsed.success) throw new RuleError(parsed.error.issues.map((i) => `${i.path.join(".") || "الطلب"}: ${i.message}`).join(" · "));
  const data = parsed.data as Record<string, any>;
  const unapplied: Unapplied[] = [];
  const iso = now.toISOString();

  if (action === "create_meeting") {
    requireChair(actor, "فتح اجتماع");
    const date = data.date || riyadhDay(now);
    const existing = (await store.listMeetings(tenant, 200)).find((m) => m.title === data.title && m.meetingDate === date);
    if (existing) return { result: { created: false, meetingId: existing.id, status: existing.status, note: "اجتماع بنفس العنوان والتاريخ موجود؛ لم يُنشأ مكرر." }, unapplied, dryRun };
    const attendees = splitAttendees(data.attendees);
    unapplied.push(...attendees.unapplied);
    const links = linkOnly(data.attachments, "attachments");
    unapplied.push(...links.unapplied);
    const meeting: Meeting = {
      id: newId("mtg"), tenantId: tenant, title: data.title, meetingDate: date, status: "OPEN", location: data.location || null,
      agenda: data.agenda || [], attendees: attendees.valid, summary: null, minutes: data.minutes || null, attachments: links.accepted,
      createdBy: actor, createdAt: iso, updatedAt: iso, closedAt: null, closedBy: null,
    };
    if (!dryRun) {
      await store.saveMeeting(meeting);
      if (data.decisions) await store.addEntry({ id: newId("ent"), tenantId: tenant, meetingId: meeting.id, kind: "decision", agentId: actor, body: data.decisions, agendaItem: null, attachments: [], policyId: null, createdAt: iso });
    }
    return { result: { created: true, meetingId: meeting.id, status: "OPEN", meetingDate: date, attendees: attendees.valid, url: `/meetings/${meeting.id}` }, unapplied, dryRun };
  }

  const meeting = await loadMeeting(store, tenant, data.meetingId);

  if (action === "update_meeting") {
    requireChair(actor, "تعديل بيانات الاجتماع");
    const next: Meeting = { ...meeting, updatedAt: iso };
    const applied: string[] = [];
    if (data.agenda) { next.agenda = data.agenda; applied.push("agenda"); }
    if (data.attendees) { const a = splitAttendees(data.attendees); unapplied.push(...a.unapplied); next.attendees = a.valid; applied.push("attendees"); }
    for (const key of ["location", "summary", "minutes"] as const) if (data[key] !== undefined) { next[key] = data[key]; applied.push(key); }
    if (!dryRun) await store.saveMeeting(next);
    return { result: { meetingId: meeting.id, applied, status: meeting.status }, unapplied, dryRun };
  }

  if (action === "add_contribution") {
    requireOpen(meeting);
    let author = actor;
    if (data.agentId && data.agentId !== actor) {
      requireChair(actor, "تسجيل مداخلة باسم موظف آخر");
      if (!isEmployee(data.agentId)) throw new RuleError("الموظف المذكور غير معروف.");
      author = data.agentId;
    }
    if (data.agendaItem && data.agendaItem > meeting.agenda.length) {
      unapplied.push({ field: "agendaItem", reason: `البند ${data.agendaItem} غير موجود في جدول الأعمال (${meeting.agenda.length} بنود)؛ سُجّلت المداخلة بلا بند.` });
    }
    const links = linkOnly(data.attachments, "attachments");
    unapplied.push(...links.unapplied);
    const body = author === actor ? data.body : `${data.body}\n(سُجّلت بواسطة ${employeeName(actor)})`;
    const dup = (await store.listEntries(tenant, meeting.id)).find((e) => e.kind === "contribution" && e.agentId === author && e.body === body);
    if (dup) return { result: { created: false, entryId: dup.id, note: "المداخلة نفسها مسجلة؛ لم تتكرر." }, unapplied, dryRun };
    const entry: MeetingEntry = { id: newId("ent"), tenantId: tenant, meetingId: meeting.id, kind: "contribution", agentId: author, body, agendaItem: data.agendaItem && data.agendaItem <= meeting.agenda.length ? data.agendaItem : null, attachments: links.accepted, policyId: null, createdAt: iso };
    let attendeeAdded = false;
    if (!dryRun) {
      await store.addEntry(entry);
      if (!meeting.attendees.includes(author)) { attendeeAdded = true; await store.saveMeeting({ ...meeting, attendees: [...meeting.attendees, author], updatedAt: iso }); }
    } else attendeeAdded = !meeting.attendees.includes(author);
    return { result: { created: true, entryId: entry.id, agentId: author, attendeeAdded }, unapplied, dryRun };
  }

  if (action === "add_decision") {
    requireChair(actor, "تسجيل قرار الاجتماع");
    requireOpen(meeting);
    if (data.policyDepartment && !isPolicyDepartment(data.policyDepartment)) throw new RuleError(`إدارة غير معروفة للسياسة: ${data.policyDepartment}.`);
    const policyId = data.policyDepartment ? policyIdFor(tenant, data.policyDepartment) : null;
    const entry: MeetingEntry = { id: newId("ent"), tenantId: tenant, meetingId: meeting.id, kind: "decision", agentId: actor, body: data.body, agendaItem: null, attachments: [], policyId, createdAt: iso };
    const dup = (await store.listEntries(tenant, meeting.id)).find((e) => e.kind === "decision" && e.body === data.body);
    if (dup) return { result: { created: false, entryId: dup.id, note: "القرار نفسه مسجل؛ لم يتكرر." }, unapplied, dryRun };
    if (!dryRun) await store.addEntry(entry);
    return { result: { created: true, entryId: entry.id }, unapplied, dryRun };
  }

  if (action === "add_attachment") {
    requireOpen(meeting);
    if (data.content) {
      if (meeting.attachments.some((a) => a.label === data.label && a.content === data.content)) return { result: { created: false, note: "المرفق مسجل؛ لم يتكرر." }, unapplied, dryRun };
      const id = newId("att");
      const att: Attachment = { id, label: data.label, url: attachmentPage(meeting.id, id), content: data.content, ...(data.url && isBoxPath(data.url) ? { sourcePath: data.url } : {}) };
      if (data.url && !isBoxPath(data.url) && !isOpenableUrl(data.url)) unapplied.push({ field: "url", reason: "رابط غير صالح؛ حُفظ المحتوى وحده." });
      if (!dryRun) await store.saveMeeting({ ...meeting, attachments: [...meeting.attachments, att], updatedAt: iso });
      return { result: { created: true, attachmentId: id, url: att.url, attachments: meeting.attachments.length + 1 }, unapplied, dryRun };
    }
    if (!data.url) throw new RuleError("أرسل url لصفحة تفتح، أو content ليُحفظ ويُعرض.");
    if (!isOpenableUrl(data.url)) {
      const reason = isBoxPath(data.url) ? BOX_PATH_MESSAGE : "الرابط يبدأ بـ https:// أو بمسار داخل الموقع يبدأ بـ /.";
      throw new RuleError(reason, 400, [{ field: "url", reason }]);
    }
    if (meeting.attachments.some((a) => a.url === data.url)) return { result: { created: false, note: "المرفق مسجل؛ لم يتكرر." }, unapplied, dryRun };
    const id = newId("att");
    if (!dryRun) await store.saveMeeting({ ...meeting, attachments: [...meeting.attachments, { id, label: data.label, url: data.url }], updatedAt: iso });
    return { result: { created: true, attachmentId: id, url: data.url, attachments: meeting.attachments.length + 1 }, unapplied, dryRun };
  }

  if (action === "replace_attachment") {
    requireAttachmentAdmin(actor);
    const index = findAttachment(meeting, data);
    const current = meeting.attachments[index];
    if (data.label === undefined && data.url === undefined && data.content === undefined) throw new RuleError("لا شيء للتعديل: أرسل label أو url أو content.");
    const id = current.id || newId("att");
    const next: Attachment = { ...current, id };
    if (data.label !== undefined) next.label = data.label;
    if (data.content !== undefined) {
      next.content = data.content; next.url = attachmentPage(meeting.id, id);
      if (isBoxPath(current.url)) next.sourcePath = current.url;
      if (data.url !== undefined) unapplied.push({ field: "url", reason: "مع content يُضبط الرابط على صفحة المرفق؛ لم يُطبَّق url." });
    } else if (data.url !== undefined) {
      if (!isOpenableUrl(data.url)) { const reason = isBoxPath(data.url) ? BOX_PATH_MESSAGE : "الرابط يبدأ بـ https:// أو بمسار داخل الموقع يبدأ بـ /."; throw new RuleError(reason, 400, [{ field: "url", reason }]); }
      next.url = data.url; delete next.content; delete next.sourcePath;
    }
    if (!dryRun) await store.saveMeeting({ ...meeting, attachments: meeting.attachments.map((a, i) => (i === index ? next : a)), updatedAt: iso });
    return { result: { replaced: true, attachmentId: id, label: next.label, url: next.url }, unapplied, dryRun };
  }

  if (action === "remove_attachment") {
    requireAttachmentAdmin(actor);
    const index = findAttachment(meeting, data);
    if (!dryRun) await store.saveMeeting({ ...meeting, attachments: meeting.attachments.filter((_, i) => i !== index), updatedAt: iso });
    return { result: { removed: true, label: meeting.attachments[index].label, attachments: meeting.attachments.length - 1 }, unapplied, dryRun };
  }

  // close_meeting
  requireChair(actor, "إغلاق الاجتماع");
  if (meeting.status === "CLOSED") return { result: { closed: false, note: "الاجتماع مغلق سابقاً." }, unapplied, dryRun };
  const closed: Meeting = { ...meeting, status: "CLOSED", summary: data.summary ?? meeting.summary, minutes: data.minutes ?? meeting.minutes, closedAt: iso, closedBy: actor, updatedAt: iso };
  if (!dryRun) await store.saveMeeting(closed);
  return { result: { closed: true, meetingId: meeting.id, meeting: closed }, unapplied, dryRun };
}

export type MeetingDetail = { meeting: Omit<Meeting, "attachments"> & { attachments: Array<Omit<Attachment, "content"> & { hasContent: boolean }> }; contributions: MeetingEntry[]; decisions: MeetingEntry[]; names: Record<string, string> };
export async function meetingDetail(store: MeetingsStore, tenant: string, id: string): Promise<MeetingDetail> {
  const meeting = await loadMeeting(store, tenant, id);
  const entries = await store.listEntries(tenant, id);
  const names: Record<string, string> = {};
  for (const key of [...meeting.attendees, ...entries.map((e) => e.agentId), meeting.createdBy]) names[key] = employeeName(key);
  // Stored attachment text is read on its own page, not with every meeting read.
  const light = { ...meeting, attachments: meeting.attachments.map(({ content, ...a }) => ({ ...a, hasContent: Boolean(content) })) };
  return { meeting: light, contributions: entries.filter((e) => e.kind === "contribution"), decisions: entries.filter((e) => e.kind === "decision"), names };
}

export async function meetingAttachment(store: MeetingsStore, tenant: string, meetingId: string, attachmentId: string) {
  const meeting = await loadMeeting(store, tenant, meetingId);
  const att = meeting.attachments.find((a) => a.id === attachmentId);
  if (!att) throw new RuleError("المرفق غير موجود.", 404);
  return { meetingId: meeting.id, meetingTitle: meeting.title, id: att.id, label: att.label, content: att.content ?? null, url: att.url };
}

export async function meetingList(store: MeetingsStore, tenant: string) {
  const [meetings, counts] = await Promise.all([store.listMeetings(tenant), store.countEntries(tenant)]);
  return meetings.map((m) => ({ ...m, minutes: undefined, hasMinutes: Boolean(m.minutes), contributions: counts[m.id]?.contributions || 0, decisions: counts[m.id]?.decisions || 0 }));
}

/** The old minutes table stays readable; a closed meeting is mirrored there in its original shape. */
export function legacyMinutesRow(meeting: Meeting, decisions: MeetingEntry[]) {
  return {
    id: `minutes-${meeting.id}`,
    title: meeting.title,
    meeting_date: meeting.meetingDate,
    attendees: meeting.attendees.map(employeeName),
    decisions: decisions.map((d) => d.body).join("\n") || meeting.summary || "لم يُسجّل قرار.",
    action_items: [{ kind: "team_meeting", meetingId: meeting.id, url: `/meetings/${meeting.id}`, attachments: meeting.attachments.map((a) => ({ label: a.label, url: a.url })) }],
  };
}
