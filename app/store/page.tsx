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
  title: { absolute: "موسم | مختارات الموسم" },
  description:
    "موسم — مختارات الموسم: تجهيزات وديكور رمضان وأدوات التقديم، مستلزمات الشتاء والكشتات والقهوة المحمولة، وحلول عملية للبيت والسيارة، مع باقات توفير وتوصيل لجميع مناطق المملكة.",
  applicationName: "موسم",
  icons: {
    icon: [{ url: "/store-icon.svg", type: "image/svg+xml" }],
    shortcut: "/store-icon.svg",
    apple: [{ url: "/store-icon.svg", type: "image/svg+xml" }],
  },
  appleWebApp: { capable: true, title: "موسم", statusBarStyle: "default" },
  robots: { index: true, follow: true },
  openGraph: {
    siteName: "موسم",
    title: "موسم | مختارات الموسم",
    description:
      "مختارات موسمية للضيافة والبيت والكشتات، مع باقات توفير وتوصيل لجميع مناطق المملكة.",
    images: [{ url: "/store-images/ramadan-04.jpg", width: 800, height: 800, alt: "موسم — مختارات الموسم" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "موسم | مختارات الموسم",
    description: "مختارات موسمية للضيافة والبيت والكشتات، مع باقات توفير.",
    images: ["/store-images/ramadan-04.jpg"],
  },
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
