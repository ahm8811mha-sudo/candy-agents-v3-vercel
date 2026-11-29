import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isBridgeAgent } from "@/lib/company/agentBridge";
import { approveStep, deliverStep, stepsForAgent } from "@/lib/company/projectSteps";
import { notifyAgent } from "@/lib/company/projectStepsBridge";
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
    return NextResponse.json({ ok: true, agentId: agentKey, steps: await stepsForAgent(agentKey) });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "تعذر قراءة الخطوات." }, { status: 500 });
  }
}

const SUBMIT_KEYS = new Set(["action", "taskId", "output", "sources", "status", "progress", "note"]);

const submitSchema = z.object({
  action: z.enum(["deliver", "progress", "submit"]).default("deliver"),
  taskId: z.string().trim().min(3).max(160),
  output: z.string().trim().min(40).max(60_000),
  sources: z.array(z.string().trim().max(500)).max(40).optional(),
  /** Read back, never applied: a submit cannot close a step (see the response). */
  status: z.string().trim().max(40).optional(),
  progress: z.coerce.number().finite().min(0).max(100).optional(),
  note: z.string().trim().max(1000).optional(),
}).passthrough();

/** The project lead or Sultan closes a handed-in step, or sends it back with a note. */
const reviewSchema = z.object({
  action: z.enum(["approve", "reject"]),
  taskId: z.string().trim().min(3).max(160),
  note: z.string().trim().min(5).max(1000),
});

/**
 * Employees: hand in a step (deliver/submit → REVIEW) or save a draft (progress).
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
    const body = submitSchema.parse(raw);
    const ignoredFields = Object.keys(raw).filter((key) => !SUBMIT_KEYS.has(key));
    const result = await deliverStep(agentKey, {
      taskId: body.taskId, output: body.output, sources: body.sources, master: gate.master, progressOnly: body.action === "progress",
      requested: { status: body.status ?? null, progress: body.progress ?? null, ignoredFields },
    });
    await appendWorkEvent({ entityType: "task", entityId: body.taskId, actor: agentKey, action: body.action === "progress" ? "step_progress" : "step_submit", fromState: result.previous.status, toState: result.status, note: `${result.title}: ${result.message} | ${body.output.slice(0, 200)}`.slice(0, 600), evidence: (body.sources || []).slice(0, 5).join("\n") || null }).catch(() => undefined);
    if (result.status === "REVIEW" && agentKey !== "sultan") {
      await notifyAgent("sultan", `بانتظار اعتمادك: سلّم ${agentKey} خطوة «${result.title}» (${result.taskId}). اعتمد أو أرجع عبر POST /api/bridge/agents/sultan/steps {action: approve|reject, taskId, note}.`).catch(() => undefined);
    }
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "تعذر تسليم الخطوة." }, { status: 400 });
  }
}
