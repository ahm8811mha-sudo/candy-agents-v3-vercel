import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isBridgeAgent } from "@/lib/company/agentBridge";
import { approveStep, completeStep, COMPLETE_STEP_PAYLOAD, deliverStep, PROGRESS_NOTE_MAX, progressStep, recordExternalReply, stepsForAgent } from "@/lib/company/projectSteps";
import { notifyAgent } from "@/lib/company/projectStepsBridge";
import { GateLockedError } from "@/lib/company/projectGates";
import { enforceStepGateForTask } from "@/lib/company/projectLifecycle";
import { appendWorkEvent } from "@/lib/company/workEvents";
import { AGENT_BRIDGE_HEADER, CHAIRMAN_DIGEST_HEADER, authorizeBridgeHeaders } from "@/lib/security/agentBridgeAuth";

export const dynamic = "force-dynamic";

function authorize(req: NextRequest, agentKey: string) {
  const access = authorizeBridgeHeaders({
    pathname: req.nextUrl.pathname,
    agentBridgeKey: req.headers.get(AGENT_BRIDGE_HEADER),
    chairmanDigestKey: req.headers.get(CHAIRMAN_DIGEST_HEADER),
  });
  if (!access.ok) return { error: NextResponse.json({ ok: false, error: access.error }, { status: access.status }), master: false };
  if (access.scope === "agent" && access.agentId !== agentKey) {
    return { error: NextResponse.json({ ok: false, error: "المفتاح لا يغطي هذا الموظف." }, { status: 403 }), master: false };
  }
  if (!isBridgeAgent(agentKey)) return { error: NextResponse.json({ ok: false, error: "موظف غير معروف." }, { status: 404 }), master: false };
  return { error: null, master: access.scope === "master" };
}

/** The project steps this employee owns and can work on now. */
export async function GET(req: NextRequest, context: { params: Promise<{ agentKey: string }> }) {
  const { agentKey } = await context.params;
  const gate = authorize(req, agentKey);
  if (gate.error) return gate.error;
  try {
    return NextResponse.json({ ok: true, agentId: agentKey, steps: await stepsForAgent(agentKey), howToComplete: COMPLETE_HELP });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "تعذر قراءة الخطوات." }, { status: 500 });
  }
}

const SUBMIT_KEYS = new Set(["action", "taskId", "output", "sources", "status", "progress", "note"]);

const submitSchema = z.object({
  action: z.enum(["deliver", "submit"]).default("deliver"),
  taskId: z.string().trim().min(3).max(160),
  output: z.string().trim().min(40).max(60_000),
  sources: z.array(z.string().trim().max(500)).max(40).optional(),
  /** Read back, never applied: a submit cannot close a step (see the response). */
  status: z.string().trim().max(40).optional(),
  progress: z.coerce.number().finite().min(0).max(100).optional(),
  note: z.string().trim().max(1000).optional(),
}).passthrough();

/**
 * Owner-execution policy (5/12): the step's own employee closes a real-world
 * step with evidence. Unknown fields are read back in `ignored`, never applied.
 */
const COMPLETE_KEYS = new Set(["action", "taskId", "evidence", "status", "progress"]);
const EVIDENCE_KEYS = new Set(["summary", "doneOn", "links", "files", "notes"]);
const completeSchema = z.object({
  action: z.literal("complete"),
  taskId: z.string().trim().min(3).max(160),
  evidence: z.object({
    summary: z.string().trim().min(20).max(4000),
    doneOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
    links: z.array(z.string().trim().max(500)).max(40).optional(),
    files: z.array(z.string().trim().max(500)).max(40).optional(),
    notes: z.string().trim().max(2000).optional(),
  }).passthrough(),
  status: z.string().trim().max(40).optional(),
  progress: z.coerce.number().finite().min(0).max(100).optional(),
}).passthrough();

/** A progress note: the note in output, evidence.summary or evidence.notes; progress applied within 0–95. */
const PROGRESS_KEYS = new Set(["action", "taskId", "output", "sources", "status", "progress", "note", "evidence"]);
const progressSchema = z.object({
  action: z.literal("progress"),
  taskId: z.string().trim().min(3).max(160),
  output: z.string().trim().max(60_000).optional(),
  note: z.string().trim().max(2000).optional(),
  sources: z.array(z.string().trim().max(500)).max(40).optional(),
  evidence: z.object({ summary: z.string().trim().max(4000).optional(), notes: z.string().trim().max(2000).optional(), links: z.array(z.string().trim().max(500)).max(40).optional(), files: z.array(z.string().trim().max(500)).max(40).optional() }).passthrough().optional(),
  status: z.string().trim().max(40).optional(),
  progress: z.coerce.number().finite().optional(),
}).passthrough();

const replySchema = z.object({
  action: z.literal("external_reply"),
  taskId: z.string().trim().min(3).max(160),
  receivedOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
  summary: z.string().trim().min(10).max(2000),
  links: z.array(z.string().trim().max(500)).max(20).optional(),
  files: z.array(z.string().trim().max(500)).max(20).optional(),
});

const PROGRESS_PAYLOAD = { action: "progress", taskId: "<task id>", progress: 70, evidence: { summary: "ما تقدّم فعلاً (10 أحرف على الأقل)", links: ["https://…"] } };
const REPLY_PAYLOAD = { action: "external_reply", taskId: "<task id>", receivedOn: "YYYY-MM-DD", summary: "ملخص رد الطرف الخارجي", links: ["…"] };

const COMPLETE_HELP = {
  payload: COMPLETE_STEP_PAYLOAD,
  progress: { payload: PROGRESS_PAYLOAD, rule: `ملاحظة التقدم في output أو evidence.summary أو evidence.notes أو note (10 أحرف+). progress يُطبَّق بين 0 و${PROGRESS_NOTE_MAX}، ولا يغلق الخطوة؛ الإغلاق عبر complete. الحالة لا تتغير بطلبك، وكل ما لم يُطبَّق يعود في ignored[].` },
  externalReply: { payload: REPLY_PAYLOAD, rule: "لخطوة موعدها مرتبط برد خارجي بعد اعتماد رئيس المجلس للإرسال: الموعد = تاريخ الرد + أيام العمل المحددة (الأحد–الخميس، توقيت الرياض)." },
  dates: "كل التواريخ (doneOn، receivedOn، الاستحقاق) بتوقيت الرياض.",
  rule: "خطوة فعلية يغلقها مسؤولها بنفسه بالدليل (complete) فتصير منجزة 100% ويراجعها سلطان أو قائد المشروع بعد الإنجاز. الدليل إلزامي: summary (20 حرفاً+) وdoneOn وواحد على الأقل من links أو files أو notes. خطوات الصرف أو الإرسال الخارجي باسم رئيس المجلس أو التوقيع القانوني تُسجَّل جاهزة وتنتظره لهذا الإجراء فقط.",
  review: { action: "approve | reject", taskId: "<task id>", note: "ملاحظة المراجعة (reject يعيد فتح الخطوة)" },
};

/** The project lead or Sultan closes a handed-in step, or sends it back with a note. */
const reviewSchema = z.object({
  action: z.enum(["approve", "reject"]),
  taskId: z.string().trim().min(3).max(160),
  note: z.string().trim().min(5).max(1000),
});

/**
 * Employees: hand in a step (deliver/submit → REVIEW), save a draft (progress),
 * or close a real-world step with evidence (complete → DONE, reviewed after the fact).
 * Project lead / Sultan: approve (→ DONE 100%) or reject (→ IN_PROGRESS) a handed-in step.
 */
export async function POST(req: NextRequest, context: { params: Promise<{ agentKey: string }> }) {
  const { agentKey } = await context.params;
  const gate = authorize(req, agentKey);
  if (gate.error) return gate.error;
  try {
    const raw = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (raw.action === "approve" || raw.action === "reject") {
      const body = reviewSchema.parse(raw);
      const result = await approveStep(agentKey, { taskId: body.taskId, decision: body.action, note: body.note });
      await appendWorkEvent({ entityType: "task", entityId: body.taskId, actor: agentKey, action: body.action === "approve" ? "step_approve" : "step_reject", fromState: result.previous.status, toState: result.status, note: `${result.title}: ${body.note}`.slice(0, 600), evidence: gate.master ? "bridge-master on behalf of " + agentKey : null }).catch(() => undefined);
      if (result.owner && result.owner !== agentKey) {
        await notifyAgent(result.owner, `${result.message} الخطوة: «${result.title}». ملاحظة: ${body.note}`.slice(0, 900)).catch(() => undefined);
      }
      return NextResponse.json({ ok: true, result });
    }
    if (raw.action === "complete") {
      const parsed = completeSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json({ ok: false, error: `الدليل ناقص أو غير صالح: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("؛ ")}`, howToComplete: COMPLETE_HELP }, { status: 400 });
      }
      const body = parsed.data;
      const ignored = [
        ...Object.keys(raw).filter((key) => !COMPLETE_KEYS.has(key)),
        ...Object.keys((raw.evidence || {}) as Record<string, unknown>).filter((key) => !EVIDENCE_KEYS.has(key)).map((key) => `evidence.${key}`),
        ...(body.status ? [`status=${body.status}`] : []),
        ...(body.progress !== undefined ? [`progress=${body.progress}`] : []),
      ];
      await enforceStepGateForTask(body.taskId, agentKey, typeof raw.overrideReason === "string" ? raw.overrideReason : undefined);
      const result = await completeStep(agentKey, { taskId: body.taskId, evidence: body.evidence, master: gate.master });
      await appendWorkEvent({ entityType: "task", entityId: body.taskId, actor: agentKey, action: "step_complete", fromState: result.previous.status, toState: result.status, note: `${result.title}: ${result.message} | ${body.evidence.summary.slice(0, 200)}`.slice(0, 600), evidence: [...(body.evidence.links || []), ...(body.evidence.files || [])].slice(0, 5).join("\n") || body.evidence.notes || null }).catch(() => undefined);
      if (agentKey !== "sultan") {
        const tail = result.awaitingChairman
          ? `جاهزة وتنتظر رئيس المجلس (${result.awaitingChairman}).`
          : `أُغلقت بدليل المسؤول. راجعها بعد الإنجاز: POST /api/bridge/agents/sultan/steps {action: approve|reject, taskId, note}.`;
        await notifyAgent("sultan", `نفّذ ${agentKey} خطوة «${result.title}» (${result.taskId}): ${body.evidence.summary.slice(0, 300)}. ${tail}`.slice(0, 900)).catch(() => undefined);
      }
      return NextResponse.json({ ok: true, result: { ...result, ignored, statusUnchangedAsRequested: ignored.some((i) => i.startsWith("status=") || i.startsWith("progress=")) }, howToComplete: COMPLETE_HELP });
    }
    if (raw.action === "progress") {
      const parsed = progressSchema.safeParse(raw);
      if (!parsed.success) return NextResponse.json({ ok: false, error: `طلب التقدم غير صالح: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("؛ ")}`, howToComplete: COMPLETE_HELP }, { status: 400 });
      const body = parsed.data;
      const note = [body.output, body.evidence?.summary, body.evidence?.notes, body.note].map((v) => String(v || "").trim()).find((v) => v.length >= 10) || "";
      const ignoredFields = [
        ...Object.keys(raw).filter((key) => !PROGRESS_KEYS.has(key)),
        ...Object.keys((raw.evidence || {}) as Record<string, unknown>).filter((key) => !["summary", "notes", "links", "files"].includes(key)).map((key) => `evidence.${key}`),
      ];
      const result = await progressStep(agentKey, {
        taskId: body.taskId, note, progress: body.progress ?? null, output: body.output || null,
        sources: [...(body.sources || []), ...(body.evidence?.links || []), ...(body.evidence?.files || [])],
        requestedStatus: body.status || null, ignoredFields, master: gate.master,
      });
      await appendWorkEvent({ entityType: "task", entityId: body.taskId, actor: agentKey, action: "step_progress", fromState: result.previous.status, toState: result.status, note: `${result.title}: ${result.progress}% | ${note.slice(0, 200)}`.slice(0, 600), evidence: (body.evidence?.links || body.sources || []).slice(0, 5).join("\n") || null }).catch(() => undefined);
      return NextResponse.json({ ok: true, result, howToComplete: COMPLETE_HELP });
    }
    if (raw.action === "external_reply") {
      const body = replySchema.parse(raw);
      const result = await recordExternalReply(agentKey, { ...body, master: gate.master });
      await appendWorkEvent({ entityType: "task", entityId: body.taskId, actor: agentKey, action: "step_external_reply", fromState: "awaiting_reply", toState: "dated", note: `${result.title}: ${result.message}`.slice(0, 600), evidence: (body.links || []).slice(0, 5).join("\n") || null }).catch(() => undefined);
      if (agentKey !== "sultan") await notifyAgent("sultan", `وصل الرد الخارجي لخطوة «${result.title}» (${result.taskId}). ${result.message}`).catch(() => undefined);
      return NextResponse.json({ ok: true, result, howToComplete: COMPLETE_HELP });
    }
    const body = submitSchema.parse(raw);
    const ignoredFields = Object.keys(raw).filter((key) => !SUBMIT_KEYS.has(key));
    await enforceStepGateForTask(body.taskId, agentKey, typeof raw.overrideReason === "string" ? raw.overrideReason : undefined);
    const result = await deliverStep(agentKey, {
      taskId: body.taskId, output: body.output, sources: body.sources, master: gate.master, progressOnly: false,
      requested: { status: body.status ?? null, progress: body.progress ?? null, ignoredFields },
    });
    await appendWorkEvent({ entityType: "task", entityId: body.taskId, actor: agentKey, action: "step_submit", fromState: result.previous.status, toState: result.status, note: `${result.title}: ${result.message} | ${body.output.slice(0, 200)}`.slice(0, 600), evidence: (body.sources || []).slice(0, 5).join("\n") || null }).catch(() => undefined);
    if (result.status === "REVIEW" && agentKey !== "sultan") {
      await notifyAgent("sultan", `بانتظار اعتمادك: سلّم ${agentKey} خطوة «${result.title}» (${result.taskId}). اعتمد أو أرجع عبر POST /api/bridge/agents/sultan/steps {action: approve|reject, taskId, note}.`).catch(() => undefined);
    }
    return NextResponse.json({ ok: true, result, howToComplete: COMPLETE_HELP });
  } catch (error) {
    if (error instanceof GateLockedError) {
      return NextResponse.json({ ok: false, code: error.code, error: error.message, gate: error.gate }, { status: 409 });
    }
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "تعذر تسليم الخطوة.", howToComplete: COMPLETE_HELP }, { status: 400 });
  }
}
