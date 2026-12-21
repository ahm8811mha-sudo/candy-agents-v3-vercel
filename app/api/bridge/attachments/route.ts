import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AGENT_BRIDGE_HEADER, CHAIRMAN_DIGEST_HEADER, authorizeBridgeHeaders } from "@/lib/security/agentBridgeAuth";
import { createWorkAttachment, deleteWorkAttachment, listWorkAttachments } from "@/lib/company/workAttachments";
import { appendWorkEvent } from "@/lib/company/workEvents";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function gate(req: NextRequest) {
  const access = authorizeBridgeHeaders({
    pathname: req.nextUrl.pathname,
    agentBridgeKey: req.headers.get(AGENT_BRIDGE_HEADER),
    chairmanDigestKey: req.headers.get(CHAIRMAN_DIGEST_HEADER),
  });
  if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });
  return null;
}

const jsonUploadSchema = z.object({
  projectId: z.string().trim().min(2).max(160).optional(),
  commandId: z.string().trim().min(2).max(160).optional(),
  title: z.string().trim().min(2).max(200),
  filename: z.string().trim().min(1).max(200).optional(),
  mimeType: z.string().trim().min(3).max(80),
  contentBase64: z.string().min(4),
  category: z.enum(["master_plan", "design", "deliverable", "reference"]).optional(),
  uploadedBy: z.string().trim().min(2).max(80).optional(),
});

/** Master key: list attachments metadata filtered by projectId and/or commandId. */
export async function GET(req: NextRequest) {
  const denied = gate(req);
  if (denied) return denied;
  try {
    const projectId = req.nextUrl.searchParams.get("projectId") || undefined;
    const commandId = req.nextUrl.searchParams.get("commandId") || undefined;
    const attachments = await listWorkAttachments({ projectId, commandId });
    return NextResponse.json({ ok: true, count: attachments.length, attachments });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "تعذر قراءة المرفقات." },
      { status: 500 },
    );
  }
}

/** Master key: upload a PDF or image attachment via multipart/form-data or JSON base64. */
export async function POST(req: NextRequest) {
  const denied = gate(req);
  if (denied) return denied;
  try {
    const contentType = (req.headers.get("content-type") || "").toLowerCase();
    let attachment;

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json({ ok: false, error: "حقل الملف (file) مطلوب." }, { status: 400 });
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      const projectId = form.get("projectId") ? String(form.get("projectId")) : undefined;
      const commandId = form.get("commandId") ? String(form.get("commandId")) : undefined;
      const title = form.get("title") ? String(form.get("title")) : file.name;
      const category = form.get("category") ? String(form.get("category")) : "deliverable";
      const uploadedBy = form.get("uploadedBy") ? String(form.get("uploadedBy")) : "bridge";
      const mimeType = (form.get("mimeType") ? String(form.get("mimeType")) : file.type) || "";

      attachment = await createWorkAttachment({
        projectId,
        commandId,
        title,
        filename: file.name || title,
        mimeType,
        buffer,
        category,
        uploadedBy,
      });
    } else {
      const parsed = jsonUploadSchema.parse(await req.json().catch(() => ({})));
      const cleanB64 = parsed.contentBase64.replace(/^data:[^;]+;base64,/i, "").trim();
      const buffer = Buffer.from(cleanB64, "base64");
      attachment = await createWorkAttachment({
        projectId: parsed.projectId,
        commandId: parsed.commandId,
        title: parsed.title,
        filename: parsed.filename || parsed.title,
        mimeType: parsed.mimeType,
        buffer,
        category: parsed.category,
        uploadedBy: parsed.uploadedBy || "bridge",
      });
    }

    await appendWorkEvent({
      entityType: attachment.commandId ? "command" : "task",
      entityId: attachment.projectId || attachment.commandId || attachment.id,
      actor: attachment.uploadedBy,
      action: "attachment_uploaded",
      fromState: null,
      toState: attachment.category,
      note: `${attachment.title} (${attachment.mimeType}, ${attachment.sizeBytes} bytes)`.slice(0, 600),
      evidence: attachment.id,
    }).catch(() => undefined);

    return NextResponse.json({ ok: true, attachment }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "تعذر رفع المرفق." },
      { status: 400 },
    );
  }
}

/** Master key: delete an attachment by id (?id=att-...). */
export async function DELETE(req: NextRequest) {
  const denied = gate(req);
  if (denied) return denied;
  try {
    const id = (req.nextUrl.searchParams.get("id") || "").trim();
    if (!id) return NextResponse.json({ ok: false, error: "معرّف المرفق (id) مطلوب." }, { status: 400 });
    const deleted = await deleteWorkAttachment(id);
    return NextResponse.json({ ok: true, deleted, id });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "تعذر حذف المرفق." },
      { status: 400 },
    );
  }
}
