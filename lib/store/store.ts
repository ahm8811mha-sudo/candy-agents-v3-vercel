export type StoreAvailability = "in_stock" | "low_stock" | "out_of_stock";
export type StoreFulfillmentState =
  | "new"
  | "confirmed"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled";

export interface StoreCategory {
  slug: string;
  nameAr: string;
  descriptionAr: string;
  icon: string;
  sortOrder: number;
  isActive: boolean;
}

export interface PublicStoreProduct {
  id: string;
  sku: string;
  categorySlug: string;
  nameAr: string;
  shortDescriptionAr: string;
  descriptionAr: string;
  imageUrl: string;
  galleryUrls: string[];
  sellingPriceSar: number;
  compareAtPriceSar: number | null;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
  availability: StoreAvailability;
  sortOrder: number;
}

export interface AdminStoreProduct extends PublicStoreProduct {
  costPriceSar: number;
  ddpShippingSar: number;
  vatSar: number;
  paymentFeeSar: number;
  estimatedCpaSar: number;
  returnReserveSar: number;
  netProfitSar: number;
  profitMarginPct: number;
  supplierName: string;
  supplierUrl: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StoreOrderItem {
  productId: string;
  sku: string;
  nameAr: string;
  imageUrl: string;
  unitPriceSar: number;
  quantity: number;
  lineTotalSar: number;
}

export interface StoreOrder {
  id: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerCity: string;
  customerAddress: string;
  items: StoreOrderItem[];
  subtotalSar: number;
  shippingSar: number;
  totalSar: number;
  fulfillmentState: StoreFulfillmentState;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export const PRIVATE_PRODUCT_FIELDS = [
  "costPriceSar",
  "cost_price_sar",
  "ddpShippingSar",
  "ddp_shipping_sar",
  "vatSar",
  "vat_sar",
  "paymentFeeSar",
  "payment_fee_sar",
  "estimatedCpaSar",
  "estimated_cpa_sar",
  "returnReserveSar",
  "return_reserve_sar",
  "netProfitSar",
  "net_profit_sar",
  "profitMarginPct",
  "profit_margin_pct",
  "supplierName",
  "supplier_name",
  "supplierUrl",
  "supplier_url",
] as const;

export const PUBLIC_PRODUCT_SELECT =
  "id,sku,category_slug,name_ar,short_description_ar,description_ar,image_url,gallery_urls,selling_price_sar,compare_at_price_sar,delivery_days_min,delivery_days_max,availability,sort_order";

export const DEFAULT_STORE_CATEGORIES: StoreCategory[] = [
  {
    slug: "ramadan",
    nameAr: "تجهيزات وديكور رمضان وأدوات التقديم",
    descriptionAr: "فوانيس وديكورات رمضانية وأدوات ضيافة وتقديم مختارة بعناية للمنزل السعودي",
    icon: "moon",
    sortOrder: 1,
    isActive: true,
  },
  {
    slug: "winter-coffee",
    nameAr: "مستلزمات الشتاء والكشتات والقهوة المحمولة",
    descriptionAr: "أدوات القهوة المختصة المحمولة ومستلزمات الكشتات والرحلات الشتوية العملية",
    icon: "coffee",
    sortOrder: 2,
    isActive: true,
  },
  {
    slug: "home-car",
    nameAr: "منتجات حل المشكلة للبيت والسيارة",
    descriptionAr: "ابتكارات ومنتجات عملية لحل المشكلات اليومية وتنظيم المنزل والسيارة",
    icon: "wrench",
    sortOrder: 3,
    isActive: true,
  },
];

export const CATEGORY_SHORT_LABELS: Record<string, string> = {
  ramadan: "تجهيزات رمضان والضيافة",
  "winter-coffee": "الشتاء والكشتات والقهوة",
  "home-car": "حلول البيت والسيارة",
};

export const AVAILABILITY_LABELS: Record<StoreAvailability, string> = {
  in_stock: "متوفر",
  low_stock: "كمية محدودة",
  out_of_stock: "نفدت الكمية",
};

export const FULFILLMENT_STATE_LABELS: Record<StoreFulfillmentState, string> = {
  new: "طلب جديد",
  confirmed: "مؤكد",
  processing: "قيد التجهيز",
  shipped: "تم الشحن",
  delivered: "تم التوصيل",
  cancelled: "ملغي",
};

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function toNum(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toNullableNum(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = toNum(value, Number.NaN);
  return Number.isFinite(parsed) ? round2(parsed) : null;
}

function toStr(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function toGallery(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.trim())
    .slice(0, 12);
}

function toAvailability(value: unknown): StoreAvailability {
  if (value === "low_stock" || value === "out_of_stock") return value;
  return "in_stock";
}

function toFulfillmentState(value: unknown): StoreFulfillmentState {
  if (
    value === "confirmed" ||
    value === "processing" ||
    value === "shipped" ||
    value === "delivered" ||
    value === "cancelled"
  ) {
    return value;
  }
  return "new";
}

export function toStoreCategory(row: Record<string, unknown>): StoreCategory {
  return {
    slug: toStr(row.slug),
    nameAr: toStr(row.name_ar ?? row.nameAr),
    descriptionAr: toStr(row.description_ar ?? row.descriptionAr),
    icon: toStr(row.icon, "package"),
    sortOrder: Math.trunc(toNum(row.sort_order ?? row.sortOrder, 0)),
    isActive: row.is_active === undefined ? Boolean(row.isActive ?? true) : Boolean(row.is_active),
  };
}

/**
 * Strictly projects ONLY public storefront fields.
 * Never copies cost, DDP shipping, VAT, fees, CPA, margin, or supplier fields.
 */
export function toPublicStoreProduct(row: Record<string, unknown>): PublicStoreProduct {
  const deliveryMin = Math.max(1, Math.trunc(toNum(row.delivery_days_min ?? row.deliveryDaysMin, 7)));
  const deliveryMax = Math.max(
    deliveryMin,
    Math.trunc(toNum(row.delivery_days_max ?? row.deliveryDaysMax, 14))
  );
  return {
    id: toStr(row.id),
    sku: toStr(row.sku),
    categorySlug: toStr(row.category_slug ?? row.categorySlug),
    nameAr: toStr(row.name_ar ?? row.nameAr),
    shortDescriptionAr: toStr(row.short_description_ar ?? row.shortDescriptionAr),
    descriptionAr: toStr(row.description_ar ?? row.descriptionAr),
    imageUrl: toStr(row.image_url ?? row.imageUrl),
    galleryUrls: toGallery(row.gallery_urls ?? row.galleryUrls),
    sellingPriceSar: round2(Math.max(0, toNum(row.selling_price_sar ?? row.sellingPriceSar, 0))),
    compareAtPriceSar: toNullableNum(row.compare_at_price_sar ?? row.compareAtPriceSar),
    deliveryDaysMin: deliveryMin,
    deliveryDaysMax: deliveryMax,
    availability: toAvailability(row.availability),
    sortOrder: Math.trunc(toNum(row.sort_order ?? row.sortOrder, 0)),
  };
}

export function toAdminStoreProduct(row: Record<string, unknown>): AdminStoreProduct {
  const pub = toPublicStoreProduct(row);
  return {
    ...pub,
    costPriceSar: round2(Math.max(0, toNum(row.cost_price_sar ?? row.costPriceSar, 0))),
    ddpShippingSar: round2(Math.max(0, toNum(row.ddp_shipping_sar ?? row.ddpShippingSar, 0))),
    vatSar: round2(Math.max(0, toNum(row.vat_sar ?? row.vatSar, 0))),
    paymentFeeSar: round2(Math.max(0, toNum(row.payment_fee_sar ?? row.paymentFeeSar, 0))),
    estimatedCpaSar: round2(Math.max(0, toNum(row.estimated_cpa_sar ?? row.estimatedCpaSar, 0))),
    returnReserveSar: round2(Math.max(0, toNum(row.return_reserve_sar ?? row.returnReserveSar, 0))),
    netProfitSar: round2(toNum(row.net_profit_sar ?? row.netProfitSar, 0)),
    profitMarginPct: round2(toNum(row.profit_margin_pct ?? row.profitMarginPct, 0)),
    supplierName: toStr(row.supplier_name ?? row.supplierName),
    supplierUrl: toStr(row.supplier_url ?? row.supplierUrl),
    isActive: row.is_active === undefined ? Boolean(row.isActive ?? true) : Boolean(row.is_active),
    createdAt: toStr(row.created_at ?? row.createdAt),
    updatedAt: toStr(row.updated_at ?? row.updatedAt),
  };
}

export function toStoreOrder(row: Record<string, unknown>): StoreOrder {
  const rawItems = Array.isArray(row.items) ? row.items : [];
  const items: StoreOrderItem[] = rawItems
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
    .map((entry) => ({
      productId: toStr(entry.productId ?? entry.product_id),
      sku: toStr(entry.sku),
      nameAr: toStr(entry.nameAr ?? entry.name_ar),
      imageUrl: toStr(entry.imageUrl ?? entry.image_url),
      unitPriceSar: round2(toNum(entry.unitPriceSar ?? entry.unit_price_sar, 0)),
      quantity: Math.max(1, Math.trunc(toNum(entry.quantity, 1))),
      lineTotalSar: round2(toNum(entry.lineTotalSar ?? entry.line_total_sar, 0)),
    }));
  return {
    id: toStr(row.id),
    orderNumber: toStr(row.order_number ?? row.orderNumber),
    customerName: toStr(row.customer_name ?? row.customerName),
    customerPhone: toStr(row.customer_phone ?? row.customerPhone),
    customerCity: toStr(row.customer_city ?? row.customerCity),
    customerAddress: toStr(row.customer_address ?? row.customerAddress),
    items,
    subtotalSar: round2(toNum(row.subtotal_sar ?? row.subtotalSar, 0)),
    shippingSar: round2(toNum(row.shipping_sar ?? row.shippingSar, 0)),
    totalSar: round2(toNum(row.total_sar ?? row.totalSar, 0)),
    fulfillmentState: toFulfillmentState(row.fulfillment_state ?? row.fulfillmentState),
    notes: toStr(row.notes),
    createdAt: toStr(row.created_at ?? row.createdAt),
    updatedAt: toStr(row.updated_at ?? row.updatedAt),
  };
}

export interface ProductFinancialInput {
  sellingPriceSar: number;
  costPriceSar?: number;
  ddpShippingSar?: number;
  vatSar?: number;
  paymentFeeSar?: number;
  estimatedCpaSar?: number;
  returnReserveSar?: number;
  netProfitSar?: number | null;
  profitMarginPct?: number | null;
}

export function computeProductFinancials(input: ProductFinancialInput) {
  const sellingPriceSar = round2(Math.max(0, input.sellingPriceSar));
  const costPriceSar = round2(Math.max(0, input.costPriceSar ?? 0));
  const ddpShippingSar = round2(Math.max(0, input.ddpShippingSar ?? 0));
  const vatSar = round2(Math.max(0, input.vatSar ?? 0));
  const paymentFeeSar = round2(Math.max(0, input.paymentFeeSar ?? 0));
  const estimatedCpaSar = round2(Math.max(0, input.estimatedCpaSar ?? 0));
  const returnReserveSar = round2(Math.max(0, input.returnReserveSar ?? 0));

  const totalCost =
    costPriceSar +
    ddpShippingSar +
    vatSar +
    paymentFeeSar +
    estimatedCpaSar +
    returnReserveSar;

  const netProfitSar =
    typeof input.netProfitSar === "number" && Number.isFinite(input.netProfitSar)
      ? round2(input.netProfitSar)
      : round2(sellingPriceSar - totalCost);

  const profitMarginPct =
    typeof input.profitMarginPct === "number" && Number.isFinite(input.profitMarginPct)
      ? round2(input.profitMarginPct)
      : sellingPriceSar > 0
        ? round2((netProfitSar / sellingPriceSar) * 100)
        : 0;

  return {
    sellingPriceSar,
    costPriceSar,
    ddpShippingSar,
    vatSar,
    paymentFeeSar,
    estimatedCpaSar,
    returnReserveSar,
    netProfitSar,
    profitMarginPct,
  };
}

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export function normalizeDigits(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(EASTERN_DIGITS.indexOf(d)));
}

/**
 * Normalizes and validates a Saudi mobile number (05XXXXXXXX).
 * Accepts 05XXXXXXXX, 5XXXXXXXX, +9665XXXXXXXX, 009665XXXXXXXX, 9665XXXXXXXX, and Arabic digits.
 */
export function normalizeSaudiPhone(raw: string): { ok: true; phone: string } | { ok: false; error: string } {
  const digits = normalizeDigits(raw).replace(/[^0-9]/g, "");
  let normalized = digits;
  if (normalized.startsWith("00966")) normalized = "0" + normalized.slice(5);
  else if (normalized.startsWith("966")) normalized = "0" + normalized.slice(3);
  else if (normalized.length === 9 && normalized.startsWith("5")) normalized = "0" + normalized;

  if (!/^05[0-9]{8}$/.test(normalized)) {
    return { ok: false, error: "يرجى إدخال رقم جوال سعودي صحيح (يبدأ بـ 05 ومكوّن من 10 أرقام)." };
  }
  return { ok: true, phone: normalized };
}

export interface CartOrderRequestItem {
  productId?: string;
  sku?: string;
  quantity: number;
}

export function calculateOrderTotals(
  requestedItems: CartOrderRequestItem[],
  catalogProducts: PublicStoreProduct[]
):
  | {
      ok: true;
      items: StoreOrderItem[];
      subtotalSar: number;
      shippingSar: number;
      totalSar: number;
      itemCount: number;
    }
  | { ok: false; error: string } {
  if (!Array.isArray(requestedItems) || requestedItems.length === 0) {
    return { ok: false, error: "السلة فارغة — أضف منتجاً واحداً على الأقل لإتمام الطلب." };
  }
  if (requestedItems.length > 30) {
    return { ok: false, error: "الحد الأقصى 30 صنفاً في الطلب الواحد." };
  }

  const byId = new Map<string, PublicStoreProduct>();
  const bySku = new Map<string, PublicStoreProduct>();
  for (const product of catalogProducts) {
    if (product.id) byId.set(product.id, product);
    if (product.sku) bySku.set(product.sku.toLowerCase(), product);
  }

  const merged = new Map<string, { product: PublicStoreProduct; quantity: number }>();

  for (const req of requestedItems) {
    const qty = Math.trunc(toNum(req.quantity, 0));
    if (qty < 1 || qty > 20) {
      return { ok: false, error: "الكمية المطلوبة لكل منتج يجب أن تكون بين 1 و 20." };
    }
    const product =
      (req.productId ? byId.get(req.productId.trim()) : undefined) ||
      (req.sku ? bySku.get(req.sku.trim().toLowerCase()) : undefined);

    if (!product) {
      return { ok: false, error: "أحد المنتجات في السلة غير متاح حالياً." };
    }
    if (product.availability === "out_of_stock") {
      return { ok: false, error: `المنتج "${product.nameAr}" غير متوفر حالياً.` };
    }

    const existing = merged.get(product.id);
    const nextQty = (existing?.quantity ?? 0) + qty;
    if (nextQty > 20) {
      return { ok: false, error: `الحد الأقصى للكمية من "${product.nameAr}" هو 20 قطعة.` };
    }
    merged.set(product.id, { product, quantity: nextQty });
  }

  const items: StoreOrderItem[] = [];
  let subtotal = 0;
  let itemCount = 0;

  for (const { product, quantity } of merged.values()) {
    const lineTotalSar = round2(product.sellingPriceSar * quantity);
    subtotal = round2(subtotal + lineTotalSar);
    itemCount += quantity;
    items.push({
      productId: product.id,
      sku: product.sku,
      nameAr: product.nameAr,
      imageUrl: product.imageUrl,
      unitPriceSar: product.sellingPriceSar,
      quantity,
      lineTotalSar,
    });
  }

  const shippingSar = 0;
  const totalSar = round2(subtotal + shippingSar);

  return {
    ok: true,
    items,
    subtotalSar: subtotal,
    shippingSar,
    totalSar,
    itemCount,
  };
}

export interface StoreCategoryUpsertRow {
  slug: string;
  name_ar: string;
  description_ar: string;
  icon: string;
  sort_order: number;
  is_active: boolean;
  updated_at: string;
}

export interface StoreProductUpsertRow {
  sku: string;
  category_slug: string;
  name_ar: string;
  short_description_ar: string;
  description_ar: string;
  image_url: string;
  gallery_urls: string[];
  selling_price_sar: number;
  compare_at_price_sar: number | null;
  cost_price_sar: number;
  ddp_shipping_sar: number;
  vat_sar: number;
  payment_fee_sar: number;
  estimated_cpa_sar: number;
  return_reserve_sar: number;
  net_profit_sar: number;
  profit_margin_pct: number;
  supplier_name: string;
  supplier_url: string;
  delivery_days_min: number;
  delivery_days_max: number;
  availability: StoreAvailability;
  is_active: boolean;
  sort_order: number;
  updated_at: string;
}

const VALID_CATEGORY_SLUGS = new Set(["ramadan", "winter-coffee", "home-car"]);

function mapCategorySlug(raw: unknown): string {
  const value = toStr(raw).toLowerCase();
  if (VALID_CATEGORY_SLUGS.has(value)) return value;
  if (value.includes("ramadan") || value.includes("رمضان")) return "ramadan";
  if (value.includes("winter") || value.includes("coffee") || value.includes("شتاء") || value.includes("قهوة") || value.includes("كشت")) {
    return "winter-coffee";
  }
  if (value.includes("home") || value.includes("car") || value.includes("بيت") || value.includes("سيار")) {
    return "home-car";
  }
  return value;
}

function buildPricingLookup(pricing: unknown): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  if (!pricing) return map;
  if (Array.isArray(pricing)) {
    for (const item of pricing) {
      if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        const sku = toStr(rec.sku ?? rec.SKU ?? rec.product_sku).toLowerCase();
        if (sku) map.set(sku, rec);
      }
    }
    return map;
  }
  if (typeof pricing === "object") {
    const obj = pricing as Record<string, unknown>;
    if (Array.isArray(obj.products)) return buildPricingLookup(obj.products);
    if (Array.isArray(obj.items)) return buildPricingLookup(obj.items);
    for (const [key, val] of Object.entries(obj)) {
      if (val && typeof val === "object" && !Array.isArray(val)) {
        map.set(key.trim().toLowerCase(), val as Record<string, unknown>);
      }
    }
  }
  return map;
}

export function normalizeSyncCatalogPayload(
  body: Record<string, unknown>
):
  | {
      ok: true;
      categories: StoreCategoryUpsertRow[];
      products: StoreProductUpsertRow[];
    }
  | { ok: false; error: string } {
  const now = new Date().toISOString();
  const categories: StoreCategoryUpsertRow[] = [];

  if (Array.isArray(body.categories)) {
    for (let i = 0; i < body.categories.length; i += 1) {
      const raw = body.categories[i];
      if (!raw || typeof raw !== "object") continue;
      const rec = raw as Record<string, unknown>;
      const slug = toStr(rec.slug);
      const nameAr = toStr(rec.name_ar ?? rec.nameAr);
      if (!slug || !nameAr) {
        return { ok: false, error: `القسم رقم ${i + 1} يفتقد slug أو name_ar.` };
      }
      categories.push({
        slug,
        name_ar: nameAr,
        description_ar: toStr(rec.description_ar ?? rec.descriptionAr),
        icon: toStr(rec.icon, "package"),
        sort_order: Math.trunc(toNum(rec.sort_order ?? rec.sortOrder, i + 1)),
        is_active: rec.is_active === undefined ? Boolean(rec.isActive ?? true) : Boolean(rec.is_active),
        updated_at: now,
      });
    }
  }

  const rawProducts = Array.isArray(body.products) ? body.products : [];
  if (rawProducts.length === 0 && categories.length === 0) {
    return { ok: false, error: "يجب إرسال مصفوفة products أو categories غير فارغة." };
  }
  if (rawProducts.length > 200) {
    return { ok: false, error: "الحد الأقصى 200 منتج في عملية مزامنة واحدة." };
  }

  const pricingMap = buildPricingLookup(body.pricing);
  const products: StoreProductUpsertRow[] = [];
  const seenSkus = new Set<string>();

  for (let i = 0; i < rawProducts.length; i += 1) {
    const raw = rawProducts[i];
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: `المنتج رقم ${i + 1} غير صالح.` };
    }
    const rec = raw as Record<string, unknown>;
    const sku = toStr(rec.sku ?? rec.SKU ?? rec.id);
    const nameAr = toStr(rec.name_ar ?? rec.nameAr ?? rec.name ?? rec.title_ar ?? rec.title);
    const categorySlug = mapCategorySlug(rec.category_slug ?? rec.categorySlug ?? rec.category);

    if (!sku) return { ok: false, error: `المنتج رقم ${i + 1} يفتقد sku.` };
    if (!nameAr) return { ok: false, error: `المنتج ${sku} يفتقد الاسم العربي (name_ar).` };
    if (!categorySlug) return { ok: false, error: `المنتج ${sku} يفتقد القسم (category_slug).` };
    if (seenSkus.has(sku.toLowerCase())) {
      return { ok: false, error: `تكرار في رمز المنتج (sku): ${sku}.` };
    }
    seenSkus.add(sku.toLowerCase());

    const priceRec = pricingMap.get(sku.toLowerCase()) || {};
    const sellingPrice = toNum(
      priceRec.selling_price_sar ??
        priceRec.sellingPriceSar ??
        priceRec.retail_price_sar ??
        rec.selling_price_sar ??
        rec.sellingPriceSar ??
        rec.price_sar ??
        rec.price,
      Number.NaN
    );
    if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
      return { ok: false, error: `المنتج ${sku} يفتقد سعر بيع صالح (selling_price_sar).` };
    }

    const financials = computeProductFinancials({
      sellingPriceSar: sellingPrice,
      costPriceSar: toNum(
        priceRec.cost_price_sar ?? priceRec.costPriceSar ?? rec.cost_price_sar ?? rec.costPriceSar ?? rec.cost_sar,
        0
      ),
      ddpShippingSar: toNum(
        priceRec.ddp_shipping_sar ?? priceRec.ddpShippingSar ?? rec.ddp_shipping_sar ?? rec.ddpShippingSar ?? rec.shipping_sar,
        0
      ),
      vatSar: toNum(priceRec.vat_sar ?? priceRec.vatSar ?? rec.vat_sar ?? rec.vatSar, 0),
      paymentFeeSar: toNum(
        priceRec.payment_fee_sar ?? priceRec.paymentFeeSar ?? rec.payment_fee_sar ?? rec.paymentFeeSar,
        0
      ),
      estimatedCpaSar: toNum(
        priceRec.estimated_cpa_sar ?? priceRec.estimatedCpaSar ?? rec.estimated_cpa_sar ?? rec.estimatedCpaSar ?? rec.cpa_sar,
        0
      ),
      returnReserveSar: toNum(
        priceRec.return_reserve_sar ?? priceRec.returnReserveSar ?? rec.return_reserve_sar ?? rec.returnReserveSar,
        0
      ),
      netProfitSar: toNullableNum(
        priceRec.net_profit_sar ?? priceRec.netProfitSar ?? rec.net_profit_sar ?? rec.netProfitSar
      ),
      profitMarginPct: toNullableNum(
        priceRec.profit_margin_pct ?? priceRec.profitMarginPct ?? rec.profit_margin_pct ?? rec.profitMarginPct
      ),
    });

    const deliveryMin = Math.max(1, Math.trunc(toNum(rec.delivery_days_min ?? rec.deliveryDaysMin, 7)));
    const deliveryMax = Math.max(
      deliveryMin,
      Math.trunc(toNum(rec.delivery_days_max ?? rec.deliveryDaysMax, 14))
    );

    products.push({
      sku,
      category_slug: categorySlug,
      name_ar: nameAr,
      short_description_ar: toStr(
        rec.short_description_ar ?? rec.shortDescriptionAr ?? rec.subtitle_ar ?? rec.summary_ar
      ),
      description_ar: toStr(rec.description_ar ?? rec.descriptionAr ?? rec.description),
      image_url: toStr(rec.image_url ?? rec.imageUrl ?? rec.image),
      gallery_urls: toGallery(rec.gallery_urls ?? rec.galleryUrls ?? rec.gallery),
      selling_price_sar: financials.sellingPriceSar,
      compare_at_price_sar: toNullableNum(
        priceRec.compare_at_price_sar ??
          priceRec.compareAtPriceSar ??
          rec.compare_at_price_sar ??
          rec.compareAtPriceSar
      ),
      cost_price_sar: financials.costPriceSar,
      ddp_shipping_sar: financials.ddpShippingSar,
      vat_sar: financials.vatSar,
      payment_fee_sar: financials.paymentFeeSar,
      estimated_cpa_sar: financials.estimatedCpaSar,
      return_reserve_sar: financials.returnReserveSar,
      net_profit_sar: financials.netProfitSar,
      profit_margin_pct: financials.profitMarginPct,
      supplier_name: toStr(rec.supplier_name ?? rec.supplierName ?? rec.supplier),
      supplier_url: toStr(rec.supplier_url ?? rec.supplierUrl ?? rec.source_url),
      delivery_days_min: deliveryMin,
      delivery_days_max: deliveryMax,
      availability: toAvailability(rec.availability),
      is_active: rec.is_active === undefined ? Boolean(rec.isActive ?? true) : Boolean(rec.is_active),
      sort_order: Math.trunc(toNum(rec.sort_order ?? rec.sortOrder, i + 1)),
      updated_at: now,
    });
  }

  return { ok: true, categories, products };
}
