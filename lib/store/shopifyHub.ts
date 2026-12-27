/**
 * Office Shopify hub: the single control point in /office/store that keeps
 * the office catalog (store_products), the Shopify store (dw0hc9-ru) and the
 * store's P&L in one place.
 *
 * Rules:
 * - Never fabricate numbers. Sales come only from Shopify orders stored in
 *   store_shopify_orders (webhook or manual pull). No orders => 0.
 * - Never expose tokens. Connection health reports booleans and the domain only.
 * - Degrades cleanly when the hub migration has not been applied yet.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isShopifyConfigured, isShopifyWebhookConfigured, isShopifyWriteConfigured } from "@/lib/shopify";
import { computeProductFinancials, round2 } from "@/lib/store/store";

export const OFFICIAL_SHOPIFY_DOMAIN = "dw0hc9-ru.myshopify.com";
export const OFFICIAL_SHOPIFY_HANDLE = "dw0hc9-ru";
const API_VERSION = "2024-10";
const SITE_ORIGIN = "https://candy-agents-v3-vercel.vercel.app";

/** Estimated gateway + platform fee used for the store P&L until real payout fees are available. */
export const FEE_RATE = 0.02;

export type SyncStatus = "synced" | "pending" | "error" | "not_linked";

export type HubProduct = {
  id: string;
  sku: string;
  categorySlug: string;
  nameAr: string;
  descriptionAr: string;
  imageUrl: string;
  sellingPriceSar: number;
  costPriceSar: number;
  ddpShippingSar: number;
  paymentFeeSar: number;
  netProfitSar: number;
  profitMarginPct: number;
  isActive: boolean;
  shopifyProductId: string | null;
  shopifySyncStatus: SyncStatus;
  shopifySyncedAt: string | null;
  shopifySyncError: string;
};

export type HubOrderLine = {
  sku: string;
  title: string;
  quantity: number;
  unitPriceSar: number;
  shopifyProductId: string;
};

export type HubOrder = {
  shopifyOrderId: string;
  orderName: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  financialStatus: string;
  fulfillmentStatus: string;
  cancelled: boolean;
  subtotalSar: number;
  shippingChargedSar: number;
  totalSar: number;
  refundedSar: number;
  lineItems: HubOrderLine[];
  source: string;
  createdAt: string;
};

export type SyncLogEntry = {
  id: string;
  kind: string;
  status: string;
  messageAr: string;
  createdAt: string;
};

type Row = Record<string, unknown>;

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function str(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}

export function configuredDomain(): string | null {
  const raw = process.env.SHOPIFY_STORE_DOMAIN?.trim();
  if (!raw) return null;
  const clean = raw.replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  return clean.includes(".") ? clean : clean + ".myshopify.com";
}

export function shopifyConnectionHealth() {
  const domain = configuredDomain();
  return {
    storeDomainConfigured: Boolean(domain),
    accessTokenConfigured: Boolean(process.env.SHOPIFY_ACCESS_TOKEN?.trim()),
    writeEnabled: isShopifyWriteConfigured(),
    webhookSecretConfigured: isShopifyWebhookConfigured(),
    configured: isShopifyConfigured(),
    domain,
    officialDomain: OFFICIAL_SHOPIFY_DOMAIN,
    domainMatchesOfficial: domain ? domain === OFFICIAL_SHOPIFY_DOMAIN : null,
  };
}

function missingRelation(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message || "";
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    /does not exist|schema cache|could not find/i.test(msg)
  );
}

export function toHubProduct(row: Row): HubProduct {
  const id = str(row.shopify_product_id) || null;
  const rawStatus = str(row.shopify_sync_status);
  const status: SyncStatus = id
    ? rawStatus === "error"
      ? "error"
      : "synced"
    : rawStatus === "error"
      ? "error"
      : "pending";
  return {
    id: str(row.id),
    sku: str(row.sku),
    categorySlug: str(row.category_slug),
    nameAr: str(row.name_ar),
    descriptionAr: str(row.description_ar),
    imageUrl: str(row.image_url),
    sellingPriceSar: round2(num(row.selling_price_sar)),
    costPriceSar: round2(num(row.cost_price_sar)),
    ddpShippingSar: round2(num(row.ddp_shipping_sar)),
    paymentFeeSar: round2(num(row.payment_fee_sar)),
    netProfitSar: round2(num(row.net_profit_sar)),
    profitMarginPct: round2(num(row.profit_margin_pct)),
    isActive: row.is_active === undefined ? true : Boolean(row.is_active),
    shopifyProductId: id,
    shopifySyncStatus: status,
    shopifySyncedAt: row.shopify_synced_at ? str(row.shopify_synced_at) : null,
    shopifySyncError: str(row.shopify_sync_error),
  };
}

export function toHubOrder(row: Row): HubOrder {
  const lines = Array.isArray(row.line_items) ? (row.line_items as Row[]) : [];
  return {
    shopifyOrderId: str(row.shopify_order_id),
    orderName: str(row.order_name),
    customerName: str(row.customer_name),
    customerEmail: str(row.customer_email),
    customerPhone: str(row.customer_phone),
    financialStatus: str(row.financial_status),
    fulfillmentStatus: str(row.fulfillment_status),
    cancelled: Boolean(row.cancelled),
    subtotalSar: round2(num(row.subtotal_sar)),
    shippingChargedSar: round2(num(row.shipping_charged_sar)),
    totalSar: round2(num(row.total_sar)),
    refundedSar: round2(num(row.refunded_sar)),
    lineItems: lines.map((l) => ({
      sku: str(l.sku),
      title: str(l.title),
      quantity: Math.max(0, Math.trunc(num(l.quantity))),
      unitPriceSar: round2(num(l.unitPriceSar)),
      shopifyProductId: str(l.shopifyProductId),
    })),
    source: str(row.source),
    createdAt: str(row.shopify_created_at) || str(row.synced_at),
  };
}

// ---------------------------------------------------------------------------
// Shopify Admin REST helpers (server only)
// ---------------------------------------------------------------------------

async function adminFetch<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const domain = configuredDomain();
  const token = process.env.SHOPIFY_ACCESS_TOKEN?.trim();
  if (!domain || !token) throw new Error("SHOPIFY_NOT_CONFIGURED");
  const res = await fetch("https://" + domain + "/admin/api/" + API_VERSION + "/" + path, {
    method: init?.method || "GET",
    headers: { "X-Shopify-Access-Token": token, "Content-Type": "application/json" },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error("Shopify " + res.status + (text ? ": " + text.slice(0, 160) : ""));
  }
  return (await res.json()) as T;
}

type ShopifyRestProduct = {
  id: number;
  title: string;
  handle: string;
  status: string;
  variants?: Array<{ id: number; sku?: string | null; price?: string }>;
};

export async function listShopifyProducts(): Promise<ShopifyRestProduct[]> {
  const res = await adminFetch<{ products: ShopifyRestProduct[] }>("products.json?limit=250");
  return res.products || [];
}

function absoluteImage(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith("/")) return SITE_ORIGIN + u;
  return null;
}

function productPayload(p: HubProduct, variantId?: number) {
  const image = absoluteImage(p.imageUrl);
  const variant: Record<string, unknown> = {
    price: p.sellingPriceSar.toFixed(2),
    sku: p.sku,
    inventory_management: null,
  };
  if (variantId) variant.id = variantId;
  const payload: Record<string, unknown> = {
    title: p.nameAr,
    body_html: p.descriptionAr ? "<p>" + escapeHtml(p.descriptionAr) + "</p>" : "",
    status: p.isActive ? "active" : "draft",
    variants: [variant],
  };
  if (image) payload.images = [{ src: image }];
  return payload;
}

/** Office SKUs use underscores (winter_camping-01) while Shopify handles use hyphens (winter-camping-01). */
function normKey(v: string): string {
  return v.trim().toLowerCase().replace(/_/g, "-");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Create or update one office product on Shopify. Returns the Shopify product id. */
export async function pushProductToShopify(
  p: HubProduct,
  knownShopifyProducts?: ShopifyRestProduct[],
  allowCreate = true
): Promise<string | null> {
  let targetId = p.shopifyProductId;
  let list = knownShopifyProducts;
  if (!targetId) {
    list = list || (await listShopifyProducts());
    const sku = normKey(p.sku);
    const match = list.find(
      (sp) =>
        normKey(sp.handle || "") === sku ||
        (sp.variants || []).some((v) => normKey(v.sku || "") === sku)
    );
    if (match) targetId = String(match.id);
  }

  if (targetId) {
    const current = await adminFetch<{ product: ShopifyRestProduct }>("products/" + targetId + ".json");
    const variantId = current.product.variants?.[0]?.id;
    const payload = productPayload(p, variantId);
    // Keep existing images on update to avoid duplicating media on every sync.
    delete payload.images;
    await adminFetch("products/" + targetId + ".json", {
      method: "PUT",
      body: { product: { id: Number(targetId), ...payload } },
    });
    return targetId;
  }

  // Bulk sync never creates unmatched products, so retired catalog rows
  // (e.g. old Ramadan items Ahmad asked to keep off Shopify) are not re-published.
  if (!allowCreate) return null;

  const created = await adminFetch<{ product: ShopifyRestProduct }>("products.json", {
    method: "POST",
    body: { product: { ...productPayload(p), handle: normKey(p.sku), vendor: "موسم" } },
  });
  return String(created.product.id);
}

type ShopifyRestOrder = {
  id: number;
  name?: string;
  email?: string | null;
  phone?: string | null;
  financial_status?: string | null;
  fulfillment_status?: string | null;
  cancelled_at?: string | null;
  currency?: string;
  subtotal_price?: string;
  total_discounts?: string;
  total_price?: string;
  created_at?: string;
  customer?: { first_name?: string | null; last_name?: string | null; email?: string | null; phone?: string | null } | null;
  shipping_address?: { name?: string | null; phone?: string | null } | null;
  shipping_lines?: Array<{ price?: string }>;
  refunds?: Array<{ transactions?: Array<{ amount?: string; kind?: string; status?: string }> }>;
  line_items?: Array<{ sku?: string | null; title?: string; quantity?: number; price?: string; product_id?: number | null }>;
};

export function normalizeShopifyOrder(o: ShopifyRestOrder, source: "pull" | "webhook") {
  const shipping = (o.shipping_lines || []).reduce((acc, s) => acc + num(s.price), 0);
  const refunded = (o.refunds || []).reduce(
    (acc, r) =>
      acc +
      (r.transactions || [])
        .filter((t) => (t.kind === "refund" || !t.kind) && (t.status === "success" || !t.status))
        .reduce((a, t) => a + num(t.amount), 0),
    0
  );
  const name =
    [o.customer?.first_name, o.customer?.last_name].filter(Boolean).join(" ").trim() ||
    str(o.shipping_address?.name);
  return {
    shopify_order_id: String(o.id),
    order_name: str(o.name),
    customer_name: name,
    customer_email: str(o.email || o.customer?.email),
    customer_phone: str(o.phone || o.customer?.phone || o.shipping_address?.phone),
    financial_status: str(o.financial_status),
    fulfillment_status: str(o.fulfillment_status) || "unfulfilled",
    cancelled: Boolean(o.cancelled_at),
    currency: str(o.currency) || "SAR",
    subtotal_sar: round2(num(o.subtotal_price)),
    shipping_charged_sar: round2(shipping),
    discounts_sar: round2(num(o.total_discounts)),
    total_sar: round2(num(o.total_price)),
    refunded_sar: round2(refunded),
    line_items: (o.line_items || []).map((l) => ({
      sku: str(l.sku),
      title: str(l.title),
      quantity: Math.max(0, Math.trunc(num(l.quantity))),
      unitPriceSar: round2(num(l.price)),
      shopifyProductId: l.product_id ? String(l.product_id) : "",
    })),
    source,
    shopify_created_at: o.created_at || null,
    synced_at: new Date().toISOString(),
  };
}

export async function fetchShopifyOrders(): Promise<ShopifyRestOrder[]> {
  const res = await adminFetch<{ orders: ShopifyRestOrder[] }>("orders.json?status=any&limit=250");
  return res.orders || [];
}

// ---------------------------------------------------------------------------
// Database helpers
// ---------------------------------------------------------------------------

export async function logSync(
  db: SupabaseClient,
  kind: string,
  status: "ok" | "warn" | "error",
  messageAr: string,
  details: Record<string, unknown> = {}
) {
  try {
    await db.from("store_sync_log").insert({ kind, outcome: status, message_ar: messageAr, details });
  } catch {
    // Log table optional until migration is applied.
  }
}

export async function upsertShopifyOrder(db: SupabaseClient, order: ShopifyRestOrder, source: "pull" | "webhook") {
  const row = normalizeShopifyOrder(order, source);
  const { error } = await db.from("store_shopify_orders").upsert(row, { onConflict: "shopify_order_id" });
  if (error) throw new Error(error.message);
  return row;
}

export async function loadHubProducts(db: SupabaseClient): Promise<{ products: HubProduct[]; schemaReady: boolean }> {
  const res = await db
    .from("store_products")
    .select("*")
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: false });
  if (res.error) throw new Error(res.error.message);
  const rows = (res.data || []) as Row[];
  const schemaReady = rows.length === 0 ? await probeColumn(db) : "shopify_product_id" in rows[0];
  return { products: rows.map(toHubProduct), schemaReady };
}

async function probeColumn(db: SupabaseClient): Promise<boolean> {
  const res = await db.from("store_products").select("shopify_product_id").limit(1);
  return !res.error;
}

export async function loadHubOrders(db: SupabaseClient): Promise<{ orders: HubOrder[]; tableReady: boolean }> {
  const res = await db
    .from("store_shopify_orders")
    .select("*")
    .order("shopify_created_at", { ascending: false })
    .limit(500);
  if (res.error) {
    if (missingRelation(res.error)) return { orders: [], tableReady: false };
    throw new Error(res.error.message);
  }
  return { orders: ((res.data || []) as Row[]).map(toHubOrder), tableReady: true };
}

export async function loadSyncLog(db: SupabaseClient): Promise<SyncLogEntry[]> {
  const res = await db.from("store_sync_log").select("*").order("created_at", { ascending: false }).limit(50);
  if (res.error) return [];
  return ((res.data || []) as Row[]).map((r) => ({
    id: str(r.id),
    kind: str(r.kind),
    status: str(r.outcome),
    messageAr: str(r.message_ar),
    createdAt: str(r.created_at),
  }));
}

// ---------------------------------------------------------------------------
// Sync operations
// ---------------------------------------------------------------------------

export type PushSummary = {
  attempted: number;
  synced: number;
  failed: number;
  skipped: boolean;
  reason?: string;
  errors: Array<{ sku: string; error: string }>;
};

export async function pushProducts(
  db: SupabaseClient,
  products: HubProduct[],
  schemaReady: boolean,
  allowCreate = true
): Promise<PushSummary> {
  if (!isShopifyWriteConfigured()) {
    return {
      attempted: 0,
      synced: 0,
      failed: 0,
      skipped: true,
      reason: isShopifyConfigured()
        ? "الكتابة على شوبيفاي غير مفعّلة (SHOPIFY_WRITE_ENABLED)."
        : "مفتاح شوبيفاي غير مضاف في إعدادات الموقع بعد.",
      errors: [],
    };
  }
  if (!schemaReady) {
    return { attempted: 0, synced: 0, failed: 0, skipped: true, reason: "ترحيل ربط شوبيفاي لم يُطبّق بعد.", errors: [] };
  }
  const summary: PushSummary = { attempted: products.length, synced: 0, failed: 0, skipped: false, errors: [] };
  let remote: ShopifyRestProduct[] | undefined;
  try {
    remote = await listShopifyProducts();
  } catch (e) {
    return {
      ...summary,
      failed: products.length,
      errors: [{ sku: "*", error: e instanceof Error ? e.message : String(e) }],
    };
  }
  for (const p of products) {
    try {
      const shopifyId = await pushProductToShopify(p, remote, allowCreate);
      if (!shopifyId) {
        summary.attempted -= 1;
        continue;
      }
      await db
        .from("store_products")
        .update({
          shopify_product_id: shopifyId,
          shopify_sync_status: "synced",
          shopify_synced_at: new Date().toISOString(),
          shopify_sync_error: "",
        })
        .eq("id", p.id);
      summary.synced += 1;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      summary.failed += 1;
      summary.errors.push({ sku: p.sku, error: msg.slice(0, 200) });
      await db
        .from("store_products")
        .update({ shopify_sync_status: "error", shopify_sync_error: msg.slice(0, 300) })
        .eq("id", p.id);
    }
  }
  return summary;
}

export async function pullOrders(db: SupabaseClient): Promise<{ ok: boolean; pulled: number; error?: string }> {
  if (!isShopifyConfigured()) {
    return { ok: false, pulled: 0, error: "مفتاح شوبيفاي غير مضاف في إعدادات الموقع بعد." };
  }
  try {
    const orders = await fetchShopifyOrders();
    let pulled = 0;
    for (const o of orders) {
      await upsertShopifyOrder(db, o, "pull");
      pulled += 1;
    }
    return { ok: true, pulled };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, pulled: 0, error: msg.slice(0, 200) };
  }
}

// ---------------------------------------------------------------------------
// Store P&L (separate from the rest of company accounting)
// ---------------------------------------------------------------------------

export type StorePnl = {
  orderCount: number;
  cancelledCount: number;
  grossSalesSar: number;
  shippingChargedSar: number;
  refundsSar: number;
  cogsSar: number;
  shippingCostSar: number;
  feesSar: number;
  netProfitSar: number;
  netMarginPct: number;
  unmatchedLines: number;
  feeRate: number;
};

export function computeStorePnl(orders: HubOrder[], products: HubProduct[]): StorePnl {
  const bySku = new Map(products.map((p) => [normKey(p.sku), p]));
  const byShopify = new Map(products.filter((p) => p.shopifyProductId).map((p) => [p.shopifyProductId as string, p]));
  let gross = 0;
  let shippingCharged = 0;
  let refunds = 0;
  let cogs = 0;
  let shippingCost = 0;
  let unmatched = 0;
  let counted = 0;
  let cancelled = 0;
  for (const o of orders) {
    if (o.cancelled) {
      cancelled += 1;
      continue;
    }
    counted += 1;
    gross += o.subtotalSar;
    shippingCharged += o.shippingChargedSar;
    refunds += o.refundedSar;
    for (const line of o.lineItems) {
      const p = byShopify.get(line.shopifyProductId) || bySku.get(normKey(line.sku));
      if (!p) {
        unmatched += 1;
        continue;
      }
      cogs += p.costPriceSar * line.quantity;
      shippingCost += p.ddpShippingSar * line.quantity;
    }
  }
  const revenue = gross + shippingCharged - refunds;
  const fees = revenue > 0 ? revenue * FEE_RATE : 0;
  const net = revenue - cogs - shippingCost - fees;
  return {
    orderCount: counted,
    cancelledCount: cancelled,
    grossSalesSar: round2(gross),
    shippingChargedSar: round2(shippingCharged),
    refundsSar: round2(refunds),
    cogsSar: round2(cogs),
    shippingCostSar: round2(shippingCost),
    feesSar: round2(fees),
    netProfitSar: counted ? round2(net) : 0,
    netMarginPct: revenue > 0 ? round2((net / revenue) * 100) : 0,
    unmatchedLines: unmatched,
    feeRate: FEE_RATE,
  };
}

export function productMarginTable(products: HubProduct[]) {
  return products.map((p) => {
    const f = computeProductFinancials({
      sellingPriceSar: p.sellingPriceSar,
      costPriceSar: p.costPriceSar,
      ddpShippingSar: p.ddpShippingSar,
      paymentFeeSar: round2(p.sellingPriceSar * FEE_RATE),
    });
    return {
      id: p.id,
      sku: p.sku,
      nameAr: p.nameAr,
      isActive: p.isActive,
      sellingPriceSar: p.sellingPriceSar,
      costPriceSar: p.costPriceSar,
      shippingSar: p.ddpShippingSar,
      feesSar: f.paymentFeeSar,
      unitNetProfitSar: f.netProfitSar,
      unitMarginPct: f.profitMarginPct,
    };
  });
}
