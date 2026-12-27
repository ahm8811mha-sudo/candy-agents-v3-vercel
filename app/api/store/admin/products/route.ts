import { NextRequest, NextResponse } from "next/server";
import { requireCompanyContext } from "@/lib/company-os/context";
import { getSupabaseAdmin } from "@/lib/supabase";
import { computeProductFinancials, round2 } from "@/lib/store/store";
import { isShopifyWriteConfigured } from "@/lib/shopify";
import { loadHubProducts, logSync, pushProducts, toHubProduct } from "@/lib/store/shopifyHub";

export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

function text(v: unknown, max = 2000): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}
function money(v: unknown): number | null {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? round2(n) : null;
}

function financialColumns(selling: number, cost: number, shipping: number) {
  const f = computeProductFinancials({
    sellingPriceSar: selling,
    costPriceSar: cost,
    ddpShippingSar: shipping,
    paymentFeeSar: round2(selling * 0.02),
  });
  return {
    selling_price_sar: f.sellingPriceSar,
    cost_price_sar: f.costPriceSar,
    ddp_shipping_sar: f.ddpShippingSar,
    payment_fee_sar: f.paymentFeeSar,
    net_profit_sar: f.netProfitSar,
    profit_margin_pct: f.profitMarginPct,
  };
}

async function syncOne(db: NonNullable<ReturnType<typeof getSupabaseAdmin>>, id: string) {
  if (!isShopifyWriteConfigured()) {
    return { pushed: false, message: "محفوظ بالمكتب — بانتظار مفتاح API شوبيفاي" };
  }
  const { products, schemaReady } = await loadHubProducts(db);
  const target = products.find((p) => p.id === id);
  if (!target) return { pushed: false, message: "المنتج غير موجود." };
  const summary = await pushProducts(db, [target], schemaReady);
  if (summary.synced === 1) return { pushed: true, message: "متزامن مع شوبيفاي" };
  return {
    pushed: false,
    message: summary.reason || summary.errors[0]?.error || "تعذرت المزامنة مع شوبيفاي.",
  };
}

/** Owner-only: add a product in the office catalog and push it to Shopify when the API is configured. */
export async function POST(req: NextRequest) {
  const auth = await requireCompanyContext(req, "OWNER");
  if (!auth.ok) return auth.response;
  const db = getSupabaseAdmin();
  if (!db) return NextResponse.json({ ok: false, error: "قاعدة البيانات غير متاحة حالياً." }, { status: 503 });

  const body = (await req.json().catch(() => ({}))) as Row;
  const nameAr = text(body.nameAr, 200);
  const categorySlug = text(body.categorySlug, 60);
  const descriptionAr = text(body.descriptionAr, 4000);
  const imageUrl = text(body.imageUrl, 1000);
  const selling = money(body.sellingPriceSar);
  const cost = money(body.costPriceSar) ?? 0;
  const shipping = money(body.shippingPriceSar ?? body.ddpShippingSar) ?? 0;
  const isActive = body.status === "draft" ? false : body.isActive === false ? false : true;

  if (nameAr.length < 2) return NextResponse.json({ ok: false, error: "اكتب اسم المنتج بالعربي." }, { status: 400 });
  if (!categorySlug) return NextResponse.json({ ok: false, error: "اختر القسم." }, { status: 400 });
  if (selling === null || selling <= 0) return NextResponse.json({ ok: false, error: "سعر البيع غير صالح." }, { status: 400 });
  if (imageUrl && !/^(https?:\/\/|\/)/i.test(imageUrl)) {
    return NextResponse.json({ ok: false, error: "رابط الصورة يجب أن يبدأ بـ https:// أو /." }, { status: 400 });
  }

  const { data: cat } = await db.from("store_categories").select("slug").eq("slug", categorySlug).maybeSingle();
  if (!cat) return NextResponse.json({ ok: false, error: "القسم غير موجود." }, { status: 400 });

  let sku = text(body.sku, 60).replace(/[^A-Za-z0-9_-]/g, "-");
  if (!sku) sku = categorySlug + "-" + Date.now().toString(36);

  const { data: inserted, error } = await db
    .from("store_products")
    .insert({
      sku,
      category_slug: categorySlug,
      name_ar: nameAr,
      short_description_ar: descriptionAr.slice(0, 200),
      description_ar: descriptionAr,
      image_url: imageUrl,
      ...financialColumns(selling, cost, shipping),
      is_active: isActive,
      sort_order: 999,
    })
    .select("*")
    .single();

  if (error || !inserted) {
    const dup = error?.code === "23505";
    return NextResponse.json(
      { ok: false, error: dup ? "رمز المنتج (SKU) مستخدم مسبقاً." : "تعذر حفظ المنتج." },
      { status: dup ? 409 : 503 }
    );
  }

  const id = String((inserted as Row).id);
  const sync = await syncOne(db, id);
  await logSync(db, "product_create", sync.pushed ? "ok" : "warn", "إضافة منتج: " + nameAr + " — " + sync.message, { sku });
  const { data: fresh } = await db.from("store_products").select("*").eq("id", id).single();
  return NextResponse.json({ ok: true, product: toHubProduct((fresh || inserted) as Row), sync }, { status: 201 });
}

/** Owner-only: edit price/cost/shipping/title/status of an existing product and reflect it on Shopify. */
export async function PATCH(req: NextRequest) {
  const auth = await requireCompanyContext(req, "OWNER");
  if (!auth.ok) return auth.response;
  const db = getSupabaseAdmin();
  if (!db) return NextResponse.json({ ok: false, error: "قاعدة البيانات غير متاحة حالياً." }, { status: 503 });

  const body = (await req.json().catch(() => ({}))) as Row;
  const id = text(body.id, 60);
  if (!id) return NextResponse.json({ ok: false, error: "معرّف المنتج مطلوب." }, { status: 400 });

  const { data: existing, error: readErr } = await db.from("store_products").select("*").eq("id", id).maybeSingle();
  if (readErr || !existing) return NextResponse.json({ ok: false, error: "المنتج غير موجود." }, { status: 404 });
  const cur = existing as Row;

  const update: Row = { updated_at: new Date().toISOString() };
  if (body.nameAr !== undefined) {
    const nameAr = text(body.nameAr, 200);
    if (nameAr.length < 2) return NextResponse.json({ ok: false, error: "اسم المنتج قصير جداً." }, { status: 400 });
    update.name_ar = nameAr;
  }
  if (body.descriptionAr !== undefined) update.description_ar = text(body.descriptionAr, 4000);
  if (body.imageUrl !== undefined) {
    const imageUrl = text(body.imageUrl, 1000);
    if (imageUrl && !/^(https?:\/\/|\/)/i.test(imageUrl)) {
      return NextResponse.json({ ok: false, error: "رابط الصورة غير صالح." }, { status: 400 });
    }
    update.image_url = imageUrl;
  }
  if (body.categorySlug !== undefined) {
    const slug = text(body.categorySlug, 60);
    const { data: cat } = await db.from("store_categories").select("slug").eq("slug", slug).maybeSingle();
    if (!cat) return NextResponse.json({ ok: false, error: "القسم غير موجود." }, { status: 400 });
    update.category_slug = slug;
  }
  if (body.isActive !== undefined) update.is_active = Boolean(body.isActive);
  if (body.status !== undefined) update.is_active = body.status !== "draft";

  const selling = body.sellingPriceSar !== undefined ? money(body.sellingPriceSar) : round2(Number(cur.selling_price_sar) || 0);
  const cost = body.costPriceSar !== undefined ? money(body.costPriceSar) : round2(Number(cur.cost_price_sar) || 0);
  const shipping =
    body.shippingPriceSar !== undefined || body.ddpShippingSar !== undefined
      ? money(body.shippingPriceSar ?? body.ddpShippingSar)
      : round2(Number(cur.ddp_shipping_sar) || 0);
  if (selling === null || cost === null || shipping === null) {
    return NextResponse.json({ ok: false, error: "قيمة مالية غير صالحة." }, { status: 400 });
  }
  if (body.sellingPriceSar !== undefined || body.costPriceSar !== undefined || body.shippingPriceSar !== undefined || body.ddpShippingSar !== undefined) {
    Object.assign(update, financialColumns(selling, cost, shipping));
  }

  const { error } = await db.from("store_products").update(update).eq("id", id);
  if (error) return NextResponse.json({ ok: false, error: "تعذر تحديث المنتج." }, { status: 503 });

  const sync = await syncOne(db, id);
  await logSync(db, "product_update", sync.pushed ? "ok" : "warn", "تعديل منتج: " + String(update.name_ar || cur.name_ar) + " — " + sync.message);
  const { data: fresh } = await db.from("store_products").select("*").eq("id", id).single();
  return NextResponse.json({ ok: true, product: toHubProduct((fresh || cur) as Row), sync });
}
