import { NextRequest, NextResponse } from "next/server";
import { requireCompanyContext } from "@/lib/company-os/context";
import { getSupabaseAdmin } from "@/lib/supabase";
import { DEFAULT_STORE_CATEGORIES, toStoreCategory, toStoreOrder } from "@/lib/store/store";
import {
  computeStorePnl,
  loadHubOrders,
  loadHubProducts,
  loadSyncLog,
  productMarginTable,
  shopifyConnectionHealth,
} from "@/lib/store/shopifyHub";

export const dynamic = "force-dynamic";

/** Owner-only: unified Shopify + finance hub data for /office/store. */
export async function GET(req: NextRequest) {
  const auth = await requireCompanyContext(req, "OWNER");
  if (!auth.ok) return auth.response;

  const db = getSupabaseAdmin();
  if (!db) {
    return NextResponse.json({ ok: false, error: "قاعدة البيانات غير متاحة حالياً." }, { status: 503 });
  }

  try {
    const [{ products, schemaReady }, { orders: shopifyOrders, tableReady }, log, catRes, ordRes] =
      await Promise.all([
        loadHubProducts(db),
        loadHubOrders(db),
        loadSyncLog(db),
        db.from("store_categories").select("*").order("sort_order", { ascending: true }),
        db.from("store_orders").select("*").order("created_at", { ascending: false }).limit(200),
      ]);

    const categories =
      !catRes.error && Array.isArray(catRes.data) && catRes.data.length > 0
        ? catRes.data.map((r) => toStoreCategory(r as Record<string, unknown>))
        : DEFAULT_STORE_CATEGORIES;
    const officeOrders =
      !ordRes.error && Array.isArray(ordRes.data)
        ? ordRes.data.map((r) => toStoreOrder(r as Record<string, unknown>))
        : [];

    return NextResponse.json(
      {
        ok: true,
        schemaReady,
        ordersTableReady: tableReady,
        connection: shopifyConnectionHealth(),
        categories,
        products,
        shopifyOrders,
        officeOrders,
        pnl: computeStorePnl(shopifyOrders, products),
        margins: productMarginTable(products),
        log,
      },
      { headers: { "cache-control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ ok: false, error: "تعذر تحميل مركز إدارة المتجر." }, { status: 503 });
  }
}
