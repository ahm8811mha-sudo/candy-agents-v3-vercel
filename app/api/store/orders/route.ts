import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  PUBLIC_PRODUCT_SELECT,
  calculateOrderTotals,
  normalizeSaudiPhone,
  toPublicStoreProduct,
  type CartOrderRequestItem,
} from "@/lib/store/store";

export const dynamic = "force-dynamic";

/**
 * Public customer checkout submission.
 * Always validates item prices against live store_products in Supabase (never trusts client totals).
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "صيغة الطلب غير صالحة." }, { status: 400 });
  }

  const customerName = typeof body.customerName === "string" ? body.customerName.trim() : "";
  const customerPhoneRaw = typeof body.customerPhone === "string" ? body.customerPhone.trim() : "";
  const customerCity = typeof body.customerCity === "string" ? body.customerCity.trim() : "";
  const customerAddress = typeof body.customerAddress === "string" ? body.customerAddress.trim() : "";
  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : "";

  if (customerName.length < 2 || customerName.length > 120) {
    return NextResponse.json({ ok: false, error: "يرجى إدخال الاسم الكامل." }, { status: 400 });
  }

  const phoneCheck = normalizeSaudiPhone(customerPhoneRaw);
  if (!phoneCheck.ok) {
    return NextResponse.json({ ok: false, error: phoneCheck.error }, { status: 400 });
  }

  if (customerCity.length < 2 || customerCity.length > 80) {
    return NextResponse.json({ ok: false, error: "يرجى إدخال المدينة." }, { status: 400 });
  }

  const rawItems = Array.isArray(body.items) ? (body.items as CartOrderRequestItem[]) : [];
  if (rawItems.length === 0) {
    return NextResponse.json({ ok: false, error: "السلة فارغة — أضف منتجاً واحداً على الأقل." }, { status: 400 });
  }

  const db = getSupabaseAdmin();
  if (!db) {
    return NextResponse.json(
      { ok: false, error: "قاعدة بيانات المتجر غير متاحة حالياً." },
      { status: 503 }
    );
  }

  try {
    const { data: productRows, error: prodErr } = await db
      .from("store_products")
      .select(PUBLIC_PRODUCT_SELECT)
      .eq("is_active", true);

    if (prodErr || !productRows) {
      return NextResponse.json(
        { ok: false, error: "تعذر التحقق من أسعار المنتجات حالياً." },
        { status: 503 }
      );
    }

    const catalog = productRows.map((row) =>
      toPublicStoreProduct(row as unknown as Record<string, unknown>)
    );
    const calc = calculateOrderTotals(rawItems, catalog);
    if (!calc.ok) {
      return NextResponse.json({ ok: false, error: calc.error }, { status: 400 });
    }

    const { data: inserted, error: insertErr } = await db
      .from("store_orders")
      .insert({
        order_number: "",
        customer_name: customerName,
        customer_phone: phoneCheck.phone,
        customer_city: customerCity,
        customer_address: customerAddress.slice(0, 300),
        items: calc.items,
        subtotal_sar: calc.subtotalSar,
        shipping_sar: calc.shippingSar,
        total_sar: calc.totalSar,
        fulfillment_state: "new",
        notes,
      })
      .select("id,order_number,subtotal_sar,shipping_sar,total_sar")
      .single();

    if (insertErr || !inserted) {
      return NextResponse.json(
        { ok: false, error: "تعذر حفظ الطلب حالياً. يرجى المحاولة مجدداً." },
        { status: 503 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        orderId: inserted.id,
        orderNumber: inserted.order_number,
        subtotalSar: Number(inserted.subtotal_sar),
        shippingSar: Number(inserted.shipping_sar),
        totalSar: Number(inserted.total_sar),
        itemCount: calc.itemCount,
      },
      { status: 201, headers: { "cache-control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "حدث خطأ غير متوقع أثناء إنشاء الطلب." },
      { status: 500 }
    );
  }
}
