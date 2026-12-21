import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCompanyContext } from "@/lib/company-os/context";
import { logError } from "@/lib/logger";
import {
  archiveProjectContact,
  listProjectContacts,
  upsertProjectContacts,
} from "@/lib/company/projectLifecycle";

export const dynamic = "force-dynamic";

const contactSchema = z.object({
  id: z.string().trim().max(120).optional(),
  category: z.enum(["executive", "employee", "client", "vendor"]),
  name: z.string().trim().min(2).max(160),
  roleTitle: z.string().trim().min(2).max(160),
  responsibility: z.string().trim().max(400).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  whatsapp: z.string().trim().max(40).optional().nullable(),
  email: z.string().trim().max(160).optional().nullable(),
  channelNote: z.string().trim().max(240).optional().nullable(),
});

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCompanyContext(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  try {
    const contacts = await listProjectContacts(id.trim(), auth.context.tenantId);
    return NextResponse.json({ ok: true, contacts }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    await logError("PROJECT_CONTACTS_LIST_FAILED", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "تعذر تحميل قائمة التواصل." },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCompanyContext(req, "ADMIN");
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  try {
    const raw = await req.json().catch(() => ({}));
    const list = Array.isArray(raw?.contacts) ? raw.contacts : [raw];
    const parsed = z.array(contactSchema).min(1).max(30).parse(list);
    const saved = await upsertProjectContacts(id.trim(), parsed, auth.context.tenantId);
    return NextResponse.json({ ok: true, contacts: saved });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { ok: false, error: error.issues[0]?.message || "بيانات جهة التواصل غير مكتملة." },
        { status: 400 },
      );
    }
    await logError("PROJECT_CONTACTS_SAVE_FAILED", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "تعذر حفظ جهة التواصل." },
      { status: 400 },
    );
  }
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireCompanyContext(req, "ADMIN");
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const contactId = req.nextUrl.searchParams.get("contactId")?.trim() || "";
  if (!contactId) {
    return NextResponse.json({ ok: false, error: "معرّف جهة التواصل مطلوب." }, { status: 400 });
  }
  try {
    const result = await archiveProjectContact(id.trim(), contactId, auth.context.tenantId);
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    await logError("PROJECT_CONTACTS_ARCHIVE_FAILED", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "تعذر أرشفة جهة التواصل." },
      { status: 400 },
    );
  }
}
