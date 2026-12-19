import { getTenantId } from "../tenant";
import { isChairmanSession } from "./meetingsBridge";
import type { AuthUser } from "../auth";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase";
import { gmailReadiness, hasGmailEnv, listGmailInbox, sendGmailMessage } from "./gmailProvider";

export type CorrespondenceDirection = "INBOUND" | "OUTBOUND";
export type CorrespondenceMailbox = "INBOX" | "SENT" | "DRAFTS" | "ARCHIVED";
export type CorrespondenceStatus = "RECEIVED" | "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "SENT" | "FAILED" | "ARCHIVED";
export type CorrespondenceContactType = "GOVERNMENT" | "COMPANY" | "INDIVIDUAL";
export type CorrespondencePriority = "NORMAL" | "IMPORTANT" | "URGENT";
export type CorrespondenceProvider = "RESEND" | "GMAIL" | "SMTP" | "MANUAL";

export type MailReview = { by:string; note:string; at:string; accepted:boolean };
export type CorrespondenceMessage = {
  revision?: number;
  reviews?: MailReview[];
  id: string;
  reference: string;
  direction: CorrespondenceDirection;
  mailbox: CorrespondenceMailbox;
  fromEmail: string;
  fromName?: string;
  toEmail: string;
  toName?: string;
  cc?: string;
  bcc?: string;
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  status: CorrespondenceStatus;
  priority: CorrespondencePriority;
  contactType: CorrespondenceContactType;
  provider?: CorrespondenceProvider;
  providerMessageId?: string;
  threadId?: string;
  needsApproval: boolean;
  approvedBy?: string;
  createdAt: string;
  sentAt?: string;
  receivedAt?: string;
  archivedAt?: string;
};

export type DraftInput = {
  toEmail?: string;
  toName?: string;
  subject?: string;
  bodyText?: string;
  contactType?: CorrespondenceContactType;
  priority?: CorrespondencePriority;
  needsApproval?: boolean;
};

function nowIso() {
  return new Date().toISOString();
}

function newId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function reference() {
  const year = new Date().getFullYear();
  return `ORV-COR-${year}-${Date.now().toString().slice(-6)}`;
}

function senderEmail() {
  return process.env.GMAIL_SENDER_EMAIL || process.env.CORRESPONDENCE_FROM_EMAIL || "orvantacompany@gmail.com";
}

function normalizeMailbox(value: unknown): CorrespondenceMailbox {
  const v = String(value || "INBOX").toUpperCase();
  if (v === "SENT") return "SENT";
  if (v === "DRAFT" || v === "DRAFTS") return "DRAFTS";
  if (v === "ARCHIVE" || v === "ARCHIVED") return "ARCHIVED";
  return "INBOX";
}

function fromDb(row: Record<string, unknown>): CorrespondenceMessage {
  return {
    id: String(row.id),
    reference: String(row.reference || ""),
    direction: String(row.direction || "INBOUND") as CorrespondenceDirection,
    mailbox: normalizeMailbox(row.mailbox),
    fromEmail: String(row.from_email || ""),
    fromName: row.from_name ? String(row.from_name) : undefined,
    toEmail: String(row.to_email || ""),
    toName: row.to_name ? String(row.to_name) : undefined,
    cc: row.cc ? String(row.cc) : undefined,
    bcc: row.bcc ? String(row.bcc) : undefined,
    subject: String(row.subject || ""),
    bodyText: String(row.body_text || ""),
    bodyHtml: row.body_html ? String(row.body_html) : undefined,
    status: String(row.status || "RECEIVED") as CorrespondenceStatus,
    priority: String(row.priority || "NORMAL") as CorrespondencePriority,
    contactType: String(row.contact_type || "COMPANY") as CorrespondenceContactType,
    provider: row.provider ? String(row.provider) as CorrespondenceProvider : undefined,
    providerMessageId: row.provider_message_id ? String(row.provider_message_id) : undefined,
    threadId: row.thread_id ? String(row.thread_id) : undefined,
    needsApproval: row.needs_approval === true,
    revision: Number(row.revision || 0),
    reviews: Array.isArray(row.reviews) ? row.reviews : [],
    approvedBy: row.approved_by ? String(row.approved_by) : undefined,
    createdAt: String(row.created_at || nowIso()),
    sentAt: row.sent_at ? String(row.sent_at) : undefined,
    receivedAt: row.received_at ? String(row.received_at) : undefined,
    archivedAt: row.archived_at ? String(row.archived_at) : undefined,
  };
}

function toDb(message: CorrespondenceMessage): Record<string, unknown> {
  return {
    id: message.id,
    reference: message.reference,
    direction: message.direction,
    mailbox: message.mailbox,
    from_email: message.fromEmail,
    from_name: message.fromName || null,
    to_email: message.toEmail,
    to_name: message.toName || null,
    cc: message.cc || null,
    bcc: message.bcc || null,
    subject: message.subject,
    body_text: message.bodyText,
    body_html: message.bodyHtml || null,
    status: message.status,
    priority: message.priority,
    contact_type: message.contactType,
    provider: message.provider || "MANUAL",
    provider_message_id: message.providerMessageId || null,
    thread_id: message.threadId || null,
    needs_approval: message.needsApproval,
    tenant_id: getTenantId(),
    revision: message.revision || 0,
    reviews: message.reviews || [],
    approved_by: message.approvedBy || null,
    created_at: message.createdAt,
    sent_at: message.sentAt || null,
    received_at: message.receivedAt || null,
    archived_at: message.archivedAt || null,
  };
}

const memoryMessages = new Map<string,CorrespondenceMessage>();
function mailDb() {
  const db = getSupabaseAdmin();
  if (!db && process.env.NODE_ENV === "production") throw new Error("تعذّر الوصول إلى سجل البريد.");
  return db;
}

export async function listCorrespondence(): Promise<CorrespondenceMessage[]> {
  const db = mailDb();
  if (!db) return Array.from(memoryMessages.values()).reverse();
  const {data,error} = await db.from("correspondence_messages").select("*").eq("tenant_id",getTenantId()).order("created_at",{ascending:false}).limit(200);
  if (error) throw new Error("تعذّرت قراءة سجل المراسلات.");
  return (data || []).map(fromDb);
}

async function readMail(id:string) {
  const db = mailDb();
  if (!db) return memoryMessages.get(id) || null;
  const {data,error} = await db.from("correspondence_messages").select("*").eq("tenant_id",getTenantId()).eq("id",id).maybeSingle();
  if (error) throw new Error("تعذّرت قراءة الرسالة.");
  return data ? fromDb(data) : null;
}

// A revision can be consumed once, including the claim before contacting a provider.
async function saveCorrespondence(message: CorrespondenceMessage, expected?: number) {
  const db = mailDb();
  const next = { ...message, revision: expected === undefined ? 0 : expected + 1 };
  const conflict = "تغيّرت الرسالة أو تعذّر تأكيد حفظها. راجع حالة البريد قبل أي محاولة أخرى.";
  if (!db) {
    if (memoryMessages.get(next.id)?.revision !== expected) throw new Error(conflict);
    memoryMessages.set(next.id,next);
    return next;
  }
  const table = db.from("correspondence_messages");
  const query = expected === undefined ? table.insert(toDb(next)) :
    table.update(toDb(next)).eq("tenant_id",getTenantId()).eq("id",next.id).eq("revision",expected);
  const {data,error} = await query.select("*").single();
  if (error || !data) throw new Error(conflict);
  return fromDb(data);
}

export async function createDraft(input: DraftInput) {
  return saveCorrespondence({
    id: newId("cor-draft"),
    reference: reference(),
    direction: "OUTBOUND",
    mailbox: "DRAFTS",
    fromEmail: senderEmail(),
    toEmail: input.toEmail?.trim() || "",
    toName: input.toName,
    subject: input.subject || "مسودة مخاطبة",
    bodyText: input.bodyText || "",
    status: input.needsApproval ? "PENDING_APPROVAL" : "DRAFT",
    priority: input.priority || "NORMAL",
    contactType: input.contactType || "COMPANY",
    provider: "MANUAL",
    needsApproval: true,
    createdAt: nowIso(),
  });
}

export async function createInbound(input: DraftInput & { fromEmail?: string; fromName?: string }) {
  return saveCorrespondence({
    id: newId("cor-in"),
    reference: reference(),
    direction: "INBOUND",
    mailbox: "INBOX",
    fromEmail: input.fromEmail || "unknown@example.com",
    fromName: input.fromName,
    toEmail: senderEmail(),
    subject: input.subject || "مخاطبة واردة",
    bodyText: input.bodyText || "",
    status: "RECEIVED",
    priority: input.priority || "NORMAL",
    contactType: input.contactType || "COMPANY",
    provider: hasGmailEnv() ? "GMAIL" : "MANUAL",
    needsApproval: false,
    createdAt: nowIso(),
    receivedAt: nowIso(),
  });
}

const mailSequence = ["majed","hares","sultan","owner"];
export function pendingMailReviewer(message:CorrespondenceMessage) {
  if (message.direction !== "OUTBOUND" || message.status !== "PENDING_APPROVAL" || message.mailbox !== "DRAFTS") return null;
  const reviews = message.reviews || [];
  if (!reviews.every((r,i) => r.accepted && r.by === mailSequence[i] && r.note.trim().length >= 10)) return null;
  return mailSequence[reviews.length] || null;
}

export async function mailReviewsFor(agentId:string) {
  if (!mailSequence.slice(0,3).includes(agentId) || !getSupabaseAdmin()) return [];
  const {data,error} = await getSupabaseAdmin()!.from("correspondence_messages").select("*").eq("tenant_id",getTenantId())
    .eq("status","PENDING_APPROVAL").order("created_at",{ascending:true});
  if (error?.code === "PGRST205" || error?.code === "42P01") return []; // Preview before the release migration.
  if (error) throw new Error("تعذّرت قراءة المراسلات المعلقة.");
  return (data || []).map(fromDb).filter(m=>pendingMailReviewer(m)===agentId)
    .map(({id,revision,toEmail,subject,bodyText,reviews})=>({id,revision,toEmail,subject,bodyText,reviews,action:"review_mail"}));
}

export async function reviewMail(agent:string, input:{id:string; revision:number; accepted:boolean; note:string}) {
  const message = await readMail(input.id);
  if (!message || message.revision !== input.revision || pendingMailReviewer(message)!==agent || agent==="owner") throw new Error("المراسلة ليست في دورك أو تغيّرت نسختها.");
  const note = input.note.trim();
  if (note.length<10 || note.length>3000) throw new Error("يلزم توثيق نتيجة المراجعة أو مذكرة التوصية.");
  const reviews = [...(message.reviews || []),{by:agent,accepted:input.accepted,note,at:nowIso()}];
  return saveCorrespondence({...message, reviews, status:input.accepted ? "PENDING_APPROVAL" : "DRAFT"},input.revision);
}

export async function archiveCorrespondence(id: string) {
  const message = await readMail(id);
  if (!message || message.status==="APPROVED") return null;
  return saveCorrespondence({...message, mailbox:"ARCHIVED",status:"ARCHIVED",archivedAt:nowIso()},message.revision);
}

type MailDecision = DraftInput & { id?:string; revision?:number };
export async function sendCorrespondence(input: MailDecision, actor?: Pick<AuthUser,"name"|"role"|"authMethod">) {
  if (!actor || !isChairmanSession(actor) || !actor.name?.trim() || !input.id) throw new Error("يتطلب الإرسال اعتماد رئيس مجلس الإدارة داخل الموقع.");
  const message = await readMail(input.id);
  if (!message || pendingMailReviewer(message)!=="owner" || input.revision!==message.revision ||
      input.subject!==message.subject || input.bodyText!==message.bodyText || input.toEmail!==message.toEmail ||
      message.fromEmail!==senderEmail() || !z.email().safeParse(message.toEmail).success ||
      /[\r\n]/.test(message.subject) || !message.bodyText.trim()) throw new Error("تأكد من مطابقة النص والمستلم واكتمال مراجعة ماجد وحارس ومذكرة سلطان.");
  if (!getSupabaseAdmin() && process.env.NODE_ENV !== "test") throw new Error("الإرسال يتطلب سجلاً دائماً.");
  const claim = await saveCorrespondence({...message, status:"APPROVED", approvedBy:actor.name, needsApproval:false},input.revision);
  // An ambiguous transport error leaves the claim locked for reconciliation, never an automatic resend.
  const result = await sendViaProvider(claim);
  const sent = Boolean(result.ok && result.messageId);
  const saved = await saveCorrespondence({...claim, status:sent?"SENT":"FAILED", mailbox:sent?"SENT":"DRAFTS",
    provider:result.provider,providerMessageId:sent?result.messageId:undefined,sentAt:sent?nowIso():undefined},claim.revision);
  return {message:saved,sent,reason:sent?"SENT":"لم يؤكد مزوّد البريد التسليم. تحقّق من الصادر قبل أي إعادة."};
}

export async function syncGmailInbox() {
  const readiness = gmailReadiness();
  if (!readiness.ready) return { synced: 0, reason: `GMAIL_MISSING:${readiness.missing.join(",")}` };
  const existing = await listCorrespondence();
  const seen = new Set(existing.map((item) => item.providerMessageId).filter(Boolean));
  const gmailResult = await listGmailInbox(15);
  if (!gmailResult.ok) return { synced: 0, reason: gmailResult.reason };
  let synced = 0;
  for (const gmail of gmailResult.messages) {
    if (seen.has(gmail.providerMessageId)) continue;
    await saveCorrespondence({
      id: newId("cor-gmail"),
      reference: reference(),
      direction: "INBOUND",
      mailbox: "INBOX",
      fromEmail: gmail.fromEmail,
      fromName: gmail.fromName,
      toEmail: gmail.toEmail,
      subject: gmail.subject,
      bodyText: gmail.bodyText,
      status: "RECEIVED",
      priority: "NORMAL",
      contactType: "COMPANY",
      provider: "GMAIL",
      providerMessageId: gmail.providerMessageId,
      needsApproval: false,
      createdAt: gmail.receivedAt || nowIso(),
      receivedAt: gmail.receivedAt || nowIso(),
    });
    synced += 1;
  }
  return { synced, reason: "SYNCED" };
}

async function sendViaProvider(message: CorrespondenceMessage): Promise<{ ok: boolean; provider: CorrespondenceProvider; messageId?: string; reason: string }> {
  if (hasGmailEnv() && (process.env.EMAIL_PROVIDER === "GMAIL" || process.env.GMAIL_SENDER_EMAIL)) {
    const result = await sendGmailMessage({
      fromEmail: senderEmail(),
      toEmail: message.toEmail,
      subject: message.subject,
      bodyText: message.bodyText,
    });
    return { ok: result.ok, provider: "GMAIL", messageId: result.messageId, reason: result.reason };
  }
  return sendViaResend(message);
}

async function sendViaResend(message: CorrespondenceMessage): Promise<{ ok: boolean; provider: "RESEND" | "MANUAL"; messageId?: string; reason: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = message.fromEmail;
  if (!apiKey || !from || from.endsWith(".local")) return { ok: false, provider: "MANUAL", reason: "EMAIL_PROVIDER_NOT_CONFIGURED" };
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [message.toEmail], subject: message.subject, text: message.bodyText }),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, provider: "RESEND", reason: String(json?.message || response.statusText) };
    return { ok: true, provider: "RESEND", messageId: String(json?.id || ""), reason: "SENT" };
  } catch (error) {
    return { ok: false, provider: "RESEND", reason: error instanceof Error ? error.message : "SEND_FAILED" };
  }
}

export function canUseRealEmail() {
  return hasGmailEnv() || Boolean(process.env.RESEND_API_KEY && process.env.CORRESPONDENCE_FROM_EMAIL);
}

export function currentEmailProvider() {
  if (hasGmailEnv()) return "GMAIL";
  if (process.env.RESEND_API_KEY) return "RESEND";
  return "NOT_CONFIGURED";
}

export function emailReadiness() {
  return gmailReadiness();
}

export function hasCorrespondenceDb() {
  return Boolean(getSupabaseAdmin());
}
