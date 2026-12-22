import { NextRequest, NextResponse } from "next/server";
import { requireCompanyContext } from "@/lib/company-os/context";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  DEFAULT_STORE_CATEGORIES,
  round2,
  toAdminStoreProduct,
  toStoreCategory,
  toStoreOrder,
} from "@/lib/store/store";

export const dynamic = "force-dynamic";

/**
 * Owner-only Store Dashboard API.
 * Returns full cost/DDP/VAT/fee/CPA/net profit/margin%/supplier data and customer orders.
 */
export async function GET(req: NextRequest) {
  const auth = await requireCompanyContext(req);
  if (!auth.ok) return auth.response;

  const db = getSupabaseAdmin();
  if (!db) {
    return NextResponse.json(
      { ok: false, error: "قاعدة البيانات غير متاحة حالياً." },
      { status: 503 }
    );
  }

  try {
    const [catRes, prodRes, ordRes] = await Promise.all([
      db.from("store_categories").select("*").order("sort_order", { ascending: true }),
      db
        .from("store_products")
        .select("*")
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: false }),
      db.from("store_orders").select("*").order("created_at", { ascending: false }).limit(200),
    ]);

    const categories =
      !catRes.error && Array.isArray(catRes.data) && catRes.data.length > 0
        ? catRes.data.map((r) => toStoreCategory(r as Record<string, unknown>))
        : DEFAULT_STORE_CATEGORIES;

    const products =
      !prodRes.error && Array.isArray(prodRes.data)
        ? prodRes.data.map((r) => toAdminStoreProduct(r as Record<string, unknown>))
        : [];

    const orders =
      !ordRes.error && Array.isArray(ordRes.data)
        ? ordRes.data.map((r) => toStoreOrder(r as Record<string, unknown>))
        : [];

    const activeProducts = products.filter((p) => p.isActive);
    const avgMarginPct =
      products.length > 0
        ? round2(products.reduce((acc, p) => acc + p.profitMarginPct, 0) / products.length)
        : 0;
    const totalOrderValueSar = round2(
      orders.filter((o) => o.fulfillmentState !== "cancelled").reduce((acc, o) => acc + o.totalSar, 0)
    );

    return NextResponse.json(
      {
        ok: true,
        kpis: {
          totalProducts: products.length,
          activeProducts: activeProducts.length,
          avgMarginPct,
          totalOrders: orders.length,
          totalOrderValueSar,
        },
        categories,
        products,
        orders,
      },
      { headers: { "cache-control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "تعذر تحميل بيانات لوحة المتجر." },
      { status: 503 }
    );
  }
}
