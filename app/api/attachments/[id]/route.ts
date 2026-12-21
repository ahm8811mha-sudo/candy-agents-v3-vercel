import { NextRequest, NextResponse } from "next/server";
import { requireCompanyContext } from "@/lib/company-os/context";
import { getWorkAttachmentAccess } from "@/lib/company/workAttachments";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireCompanyContext(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!id || id.length > 160) {
    return NextResponse.json({ ok: false, error: "معرّف المرفق غير صالح." }, { status: 400 });
  }

  const download = req.nextUrl.searchParams.get("download") === "1";
  const access = await getWorkAttachmentAccess(id, auth.context.tenantId, download);
  if (!access) {
    return NextResponse.json({ ok: false, error: "المرفق غير موجود." }, { status: 404 });
  }

  if (access.kind === "redirect") {
    return NextResponse.redirect(access.signedUrl, {
      status: 307,
      headers: {
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  }

  const dispositionType = download ? "attachment" : "inline";
  const asciiFallback = access.meta.filename.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "") || "attachment";
  const utf8Name = encodeURIComponent(access.meta.filename);

  return new NextResponse(new Uint8Array(access.buffer), {
    status: 200,
    headers: {
      "content-type": access.meta.mimeType,
      "content-disposition": `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${utf8Name}`,
      "content-length": String(access.buffer.length),
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=300",
    },
  });
}
