import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  AGENT_BRIDGE_HEADER,
  CHAIRMAN_DIGEST_HEADER,
  authorizeBridgeHeaders,
} from "@/lib/security/agentBridgeAuth";
import {
  DEFAULT_STORE_CATEGORIES,
  normalizeSyncCatalogPayload,
  round2,
  toAdminStoreProduct,
  toStoreCategory,
  toStoreOrder,
} from "@/lib/store/store";

export const dynamic = "force-dynamic";

function requireMasterBridge(req: NextRequest) {
  const access = authorizeBridgeHeaders({
    pathname: req.nextUrl.pathname,
    agentBridgeKey: req.headers.get(AGENT_BRIDGE_HEADER),
    chairmanDigestKey: req.headers.get(CHAIRMAN_DIGEST_HEADER),
  });
  if (!access.ok || access.scope !== "master") {
    const status = access.ok ? 403 : access.status;
    const error = access.ok ? "هذا المسار لمفتاح الجسر الرئيسي فقط." : access.error;
    return { ok: false as const, response: NextResponse.json({ ok: false, error }, { status }) };
  }
  return { ok: true as const };
}

export async function GET(req: NextRequest) {
  const gate = requireMasterBridge(req);
  if (!gate.ok) return gate.response;

  const db = getSupabaseAdmin();
  if (!db) {
    return NextResponse.json({ ok: false, error: "قاعدة البيانات غير متاحة." }, { status: 503 });
  }

  try {
    const [catRes, prodRes, ordRes] = await Promise.all([
      db.from("store_categories").select("*").order("sort_order", { ascending: true }),
      db
        .from("store_products")
        .select("*")
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: false }),
      db.from("store_orders").select("*").order("created_at", { ascending: false }).limit(50),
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

    const avgMarginPct =
      products.length > 0
        ? round2(products.reduce((acc, p) => acc + p.profitMarginPct, 0) / products.length)
        : 0;

    return NextResponse.json(
      {
        ok: true,
        counts: {
          categories: categories.length,
          products: products.length,
          activeProducts: products.filter((p) => p.isActive).length,
          orders: orders.length,
          avgMarginPct,
        },
        categories,
        products,
        recentOrders: orders,
      },
      { headers: { "cache-control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ ok: false, error: "تعذر قراءة حالة المتجر." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const gate = requireMasterBridge(req);
  if (!gate.ok) return gate.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "صيغة JSON غير صالحة." }, { status: 400 });
  }

  if (body.action !== "sync_catalog") {
    return NextResponse.json(
      { ok: false, error: 'action غير مدعوم. استخدم "sync_catalog".' },
      { status: 400 }
    );
  }

  const parsed = normalizeSyncCatalogPayload(body);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  }

  const db = getSupabaseAdmin();
  if (!db) {
    return NextResponse.json({ ok: false, error: "قاعدة البيانات غير متاحة." }, { status: 503 });
  }

  try {
    let syncedCategories = 0;
    if (parsed.categories.length > 0) {
      const { error: catErr } = await db
        .from("store_categories")
        .upsert(parsed.categories, { onConflict: "slug" });
      if (catErr) {
        return NextResponse.json(
          { ok: false, error: `تعذر مزامنة الأقسام: ${catErr.message}` },
          { status: 500 }
        );
      }
      syncedCategories = parsed.categories.length;
    }

    let syncedProducts = 0;
    if (parsed.products.length > 0) {
      const { error: prodErr } = await db
        .from("store_products")
        .upsert(parsed.products, { onConflict: "sku" });
      if (prodErr) {
        return NextResponse.json(
          { ok: false, error: `تعذر مزامنة المنتجات: ${prodErr.message}` },
          { status: 500 }
        );
      }
      syncedProducts = parsed.products.length;
    }

    return NextResponse.json(
      {
        ok: true,
        action: "sync_catalog",
        syncedCategories,
        syncedProducts,
        skus: parsed.products.map((p) => p.sku),
      },
      { headers: { "cache-control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ ok: false, error: "حدث خطأ أثناء مزامنة كتالوج المتجر." }, { status: 500 });
  }
}
