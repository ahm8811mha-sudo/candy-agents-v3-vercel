import { NextRequest, NextResponse } from "next/server";
import { requireCompanyContext } from "@/lib/company-os/context";
import { getWorkAttachmentBinary } from "@/lib/company/workAttachments";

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

  const found = await getWorkAttachmentBinary(id, auth.context.tenantId);
  if (!found) {
    return NextResponse.json({ ok: false, error: "المرفق غير موجود." }, { status: 404 });
  }

  const download = req.nextUrl.searchParams.get("download") === "1";
  const dispositionType = download ? "attachment" : "inline";
  const asciiFallback = found.meta.filename.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "") || "attachment";
  const utf8Name = encodeURIComponent(found.meta.filename);

  return new NextResponse(new Uint8Array(found.buffer), {
    status: 200,
    headers: {
      "content-type": found.meta.mimeType,
      "content-disposition": `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${utf8Name}`,
      "content-length": String(found.buffer.length),
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=300",
    },
  });
}
