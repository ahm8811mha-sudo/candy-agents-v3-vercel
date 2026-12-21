import { NextRequest, NextResponse, after } from "next/server";
import { z } from "zod";
import { requireCompanyContext } from "@/lib/company-os/context";
import { logError } from "@/lib/logger";
import { GateLockedError } from "@/lib/company/projectGates";
import {
  addProjectNote,
  approveProjectStudy,
  reopenProjectStudy,
  requestProjectRevision,
  toggleProjectStep,
} from "@/lib/company/projectLifecycle";
import {
  dispatchProjectRevisionRequestedWebhook,
  dispatchProjectStudyApprovedWebhook,
} from "@/lib/company/commandWebhook";

export const dynamic = "force-dynamic";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("approve_study"),
  }),
  z.object({
    action: z.literal("reopen_study"),
    note: z.string().trim().max(2000).optional(),
  }),
  z.object({
    action: z.literal("add_note"),
    body: z.string().trim().min(2).max(4000),
  }),
  z.object({
    action: z.literal("request_revision"),
    targetAgentId: z.string().trim().min(2).max(40),
    instruction: z.string().trim().min(3).max(4000),
    versionTag: z.string().trim().max(60).optional(),
  }),
  z.object({
    action: z.literal("toggle_step"),
    taskId: z.string().trim().min(2).max(160),
    done: z.boolean(),
    overrideReason: z.string().trim().max(500).optional(),
    evidenceNote: z.string().trim().max(1000).optional(),
  }),
  z.object({
    action: z.literal("override_gate"),
    taskId: z.string().trim().min(2).max(160),
    overrideReason: z.string().trim().min(5).max(500),
    done: z.boolean().default(true),
  }),
]);

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCompanyContext(req, "ADMIN");
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const projectId = (id || "").trim();
  if (!projectId) {
    return NextResponse.json({ ok: false, error: "معرّف المشروع غير صالح." }, { status: 400 });
  }

  try {
    const body = actionSchema.parse(await req.json().catch(() => ({})));
    const tenantId = auth.context.tenantId;
    const actorId = "owner";

    if (body.action === "approve_study") {
      const result = await approveProjectStudy(projectId, actorId, tenantId);
      try {
        after(() => dispatchProjectStudyApprovedWebhook(result));
      } catch {
        void dispatchProjectStudyApprovedWebhook(result).catch(() => undefined);
      }
      return NextResponse.json({ ok: true, result });
    }

    if (body.action === "reopen_study") {
      const result = await reopenProjectStudy(projectId, actorId, body.note, tenantId);
      return NextResponse.json({ ok: true, result });
    }

    if (body.action === "add_note") {
      const note = await addProjectNote(
        projectId,
        { authorType: "owner", authorId: actorId, body: body.body },
        tenantId,
      );
      return NextResponse.json({ ok: true, note });
    }

    if (body.action === "request_revision") {
      const result = await requestProjectRevision(
        projectId,
        {
          targetAgentId: body.targetAgentId,
          requestedBy: actorId,
          instruction: body.instruction,
          versionTag: body.versionTag,
        },
        tenantId,
      );
      const webhookPayload = {
        projectId,
        projectName: result.projectName,
        revisionId: result.revision.id,
        targetAgentId: result.revision.targetAgentId,
        instruction: result.revision.instruction,
        createdAt: result.revision.createdAt,
      };
      try {
        after(() => dispatchProjectRevisionRequestedWebhook(webhookPayload));
      } catch {
        void dispatchProjectRevisionRequestedWebhook(webhookPayload).catch(() => undefined);
      }
      return NextResponse.json({ ok: true, result });
    }

    if (body.action === "toggle_step" || body.action === "override_gate") {
      const result = await toggleProjectStep(
        projectId,
        {
          taskId: body.taskId,
          done: body.done,
          actor: actorId,
          overrideReason: body.overrideReason,
          evidenceNote: body.action === "toggle_step" ? body.evidenceNote : undefined,
        },
        tenantId,
      );
      return NextResponse.json({ ok: true, result });
    }

    return NextResponse.json({ ok: false, error: "إجراء غير مدعوم." }, { status: 400 });
  } catch (error) {
    if (error instanceof GateLockedError) {
      return NextResponse.json(
        { ok: false, code: error.code, error: error.message, gate: error.gate },
        { status: 409 },
      );
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { ok: false, error: error.issues[0]?.message || "بيانات الطلب غير مكتملة." },
        { status: 400 },
      );
    }
    await logError("PROJECT_ACTION_FAILED", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "تعذر تنفيذ الإجراء على المشروع." },
      { status: 400 },
    );
  }
}
