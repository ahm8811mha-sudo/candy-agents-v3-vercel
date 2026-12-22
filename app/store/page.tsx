import type { Metadata } from "next";
import StorefrontClient from "@/components/store/StorefrontClient";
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

export const metadata: Metadata = {
  title: "متجر أورفانتا",
  description:
    "تسوّق من متجر أورفانتا: تجهيزات وديكور رمضان وأدوات التقديم، مستلزمات الشتاء والكشتات والقهوة المحمولة، وحلول ذكية للبيت والسيارة.",
  robots: { index: true, follow: true },
};

export default async function StorePage() {
  let categories: StoreCategory[] = DEFAULT_STORE_CATEGORIES;
  let products: PublicStoreProduct[] = [];

  const db = getSupabaseAdmin();
  if (db) {
    try {
      const [catRes, prodRes] = await Promise.all([
        db
          .from("store_categories")
          .select("slug,name_ar,description_ar,icon,sort_order,is_active")
          .eq("is_active", true)
          .order("sort_order", { ascending: true }),
        db
          .from("store_products")
          .select(PUBLIC_PRODUCT_SELECT)
          .eq("is_active", true)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: false }),
      ]);

      if (!catRes.error && Array.isArray(catRes.data) && catRes.data.length > 0) {
        categories = catRes.data.map((r) => toStoreCategory(r as Record<string, unknown>));
      }
      if (!prodRes.error && Array.isArray(prodRes.data)) {
        products = prodRes.data.map((r) =>
          toPublicStoreProduct(r as unknown as Record<string, unknown>)
        );
      }
    } catch {
      // Fallback to default categories & empty catalog
    }
  }

  return <StorefrontClient initialCategories={categories} initialProducts={products} />;
}
