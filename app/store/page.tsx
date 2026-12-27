import { redirect } from "next/navigation";

// قرار المالك (27 ديسمبر 2026): إلغاء واجهة المتجر المخصصة واعتماد متجر شوبيفاي متجراً رسمياً وحيداً.
const SHOPIFY_STORE_URL = "https://dw0hc9-ru.myshopify.com";

export const dynamic = "force-dynamic";

export default function StorePage(): never {
  redirect(SHOPIFY_STORE_URL);
}
