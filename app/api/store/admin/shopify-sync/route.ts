import { NextRequest, NextResponse } from "next/server";
import { requireCompanyContext } from "@/lib/company-os/context";
import { getSupabaseAdmin } from "@/lib/supabase";
import { loadHubProducts, logSync, pullOrders, pushProducts } from "@/lib/store/shopifyHub";

export const dynamic = "force-dynamic";

/**
 * Owner-only manual sync with Shopify.
 * body.action: "push" (office products -> Shopify), "pull" (Shopify orders -> office), or "both" (default).
 */
export async function POST(req: NextRequest) {
  const auth = await requireCompanyContext(req, "OWNER");
  if (!auth.ok) return auth.response;
  const db = getSupabaseAdmin();
  if (!db) return NextResponse.json({ ok: false, error: "قاعدة البيانات غير متاحة حالياً." }, { status: 503 });

  const body = (await req.json().catch(() => ({}))) as { action?: string; productId?: string };
  const action = body.action === "push" || body.action === "pull" ? body.action : "both";

  const result: Record<string, unknown> = { ok: true, action };

  if (action === "push" || action === "both") {
    const { products, schemaReady } = await loadHubProducts(db);
    const targets = body.productId ? products.filter((p) => p.id === body.productId) : products;
    // Bulk sync links and updates products already on Shopify; it does not publish unmatched catalog rows.
    const push = await pushProducts(db, targets, schemaReady, Boolean(body.productId));
    result.push = push;
    await logSync(
      db,
      "products_push",
      push.skipped ? "warn" : push.failed ? "error" : "ok",
      push.skipped
        ? "مزامنة المنتجات مع شوبيفاي مؤجلة: " + (push.reason || "")
        : "مزامنة المنتجات مع شوبيفاي: " + push.synced + " ناجح، " + push.failed + " فشل."
    );
  }

  if (action === "pull" || action === "both") {
    const pull = await pullOrders(db);
    result.pull = pull;
    if (!pull.ok) result.ok = action === "pull" ? false : result.ok;
    await logSync(
      db,
      "orders_pull",
      pull.ok ? "ok" : "warn",
      pull.ok
        ? "سحب طلبات شوبيفاي: " + pull.pulled + " طلب."
        : "سحب طلبات شوبيفاي لم يتم: " + (pull.error || "")
    );
  }

  return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
}
