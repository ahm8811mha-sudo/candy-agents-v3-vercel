import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  DEFAULT_STORE_CATEGORIES,
  PUBLIC_PRODUCT_SELECT,
  toPublicStoreProduct,
  toStoreCategory,
  type PublicStoreProduct,
  type StoreCategory,
} from "@/lib/store/store";

export const dynamic = "force-dynamic";

/**
 * Public read-only storefront catalog API.
 * Strictly projects ONLY public fields — never exposes cost, DDP, VAT, fees, CPA, margin, or supplier info.
 */
export async function GET(req: NextRequest) {
  const category = (req.nextUrl.searchParams.get("category") || "").trim();
  const query = (req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();

  const db = getSupabaseAdmin();
  if (!db) {
    return NextResponse.json(
      { ok: true, categories: DEFAULT_STORE_CATEGORIES, products: [] as PublicStoreProduct[] },
      { headers: { "cache-control": "no-store" } }
    );
  }

  try {
    let productQuery = db
      .from("store_products")
      .select(PUBLIC_PRODUCT_SELECT)
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false });

    if (category && category !== "all") {
      productQuery = productQuery.eq("category_slug", category);
    }

    const [catRes, prodRes] = await Promise.all([
      db
        .from("store_categories")
        .select("slug,name_ar,description_ar,icon,sort_order,is_active")
        .eq("is_active", true)
        .order("sort_order", { ascending: true }),
      productQuery,
    ]);

    const categories: StoreCategory[] =
      !catRes.error && Array.isArray(catRes.data) && catRes.data.length > 0
        ? catRes.data.map((row) => toStoreCategory(row as Record<string, unknown>))
        : DEFAULT_STORE_CATEGORIES;

    let products: PublicStoreProduct[] =
      !prodRes.error && Array.isArray(prodRes.data)
        ? prodRes.data.map((row) => toPublicStoreProduct(row as unknown as Record<string, unknown>))
        : [];

    if (query) {
      products = products.filter(
        (p) =>
          p.nameAr.toLowerCase().includes(query) ||
          p.shortDescriptionAr.toLowerCase().includes(query) ||
          p.descriptionAr.toLowerCase().includes(query) ||
          p.sku.toLowerCase().includes(query)
      );
    }

    return NextResponse.json(
      { ok: true, categories, products },
      { headers: { "cache-control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "تعذر تحميل منتجات المتجر حالياً. يرجى المحاولة مجدداً." },
      { status: 503 }
    );
  }
}
