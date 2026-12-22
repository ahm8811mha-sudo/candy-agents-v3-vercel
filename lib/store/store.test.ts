import { describe, expect, it } from "vitest";
import {
  PRIVATE_PRODUCT_FIELDS,
  calculateOrderTotals,
  computeProductFinancials,
  normalizeSaudiPhone,
  normalizeSyncCatalogPayload,
  toAdminStoreProduct,
  toPublicStoreProduct,
  type PublicStoreProduct,
} from "./store";

const RAW_DB_PRODUCT = {
  id: "11111111-1111-1111-1111-111111111111",
  sku: "ORV-RAM-001",
  category_slug: "ramadan",
  name_ar: "فانوس رمضاني فاخر بإضاءة دافئة",
  short_description_ar: "تصميم معدني ذهبي مناسب للضيافة",
  description_ar: "فانوس رمضاني فاخر يعمل بالبطارية مع إضاءة LED دافئة",
  image_url: "/store-images/ramadan-lantern.jpg",
  gallery_urls: ["/store-images/ramadan-lantern.jpg"],
  selling_price_sar: "129.00",
  compare_at_price_sar: "169.00",
  cost_price_sar: "35.00",
  ddp_shipping_sar: "22.00",
  vat_sar: "16.83",
  payment_fee_sar: "4.20",
  estimated_cpa_sar: "15.00",
  return_reserve_sar: "3.00",
  net_profit_sar: "32.97",
  profit_margin_pct: "25.56",
  supplier_name: "CJ Dropshipping Shenzhen",
  supplier_url: "https://example.com/supplier/ramadan-lantern",
  delivery_days_min: 7,
  delivery_days_max: 12,
  availability: "in_stock",
  is_active: true,
  sort_order: 1,
  created_at: "2026-12-22T17:00:00Z",
  updated_at: "2026-12-22T17:00:00Z",
};

describe("Orvanta Store domain & security projection", () => {
  it("strictly projects ONLY public fields and leaks ZERO private financial/supplier keys", () => {
    const pub = toPublicStoreProduct(RAW_DB_PRODUCT);
    const json = JSON.stringify(pub);

    expect(pub.id).toBe(RAW_DB_PRODUCT.id);
    expect(pub.sku).toBe("ORV-RAM-001");
    expect(pub.sellingPriceSar).toBe(129);
    expect(pub.compareAtPriceSar).toBe(169);
    expect(pub.deliveryDaysMin).toBe(7);
    expect(pub.deliveryDaysMax).toBe(12);

    for (const privateKey of PRIVATE_PRODUCT_FIELDS) {
      expect(Object.prototype.hasOwnProperty.call(pub, privateKey)).toBe(false);
      expect(json).not.toContain(privateKey);
    }
    expect(json).not.toContain("CJ Dropshipping");
    expect(json).not.toContain("example.com/supplier");
  });

  it("includes full financial & supplier economics in admin projection", () => {
    const admin = toAdminStoreProduct(RAW_DB_PRODUCT);
    expect(admin.costPriceSar).toBe(35);
    expect(admin.ddpShippingSar).toBe(22);
    expect(admin.netProfitSar).toBe(32.97);
    expect(admin.profitMarginPct).toBe(25.56);
    expect(admin.supplierName).toBe("CJ Dropshipping Shenzhen");
    expect(admin.supplierUrl).toBe("https://example.com/supplier/ramadan-lantern");
  });

  it("computes net profit SAR and profit margin % accurately", () => {
    const res = computeProductFinancials({
      sellingPriceSar: 150,
      costPriceSar: 40,
      ddpShippingSar: 25,
      vatSar: 19.57,
      paymentFeeSar: 4.5,
      estimatedCpaSar: 18,
      returnReserveSar: 2.93,
    });
    expect(res.netProfitSar).toBe(40);
    expect(res.profitMarginPct).toBe(26.67);
  });

  it("normalizes and validates Saudi mobile numbers including Arabic digits", () => {
    expect(normalizeSaudiPhone("0551234567")).toEqual({ ok: true, phone: "0551234567" });
    expect(normalizeSaudiPhone("+966 55 123 4567")).toEqual({ ok: true, phone: "0551234567" });
    expect(normalizeSaudiPhone("551234567")).toEqual({ ok: true, phone: "0551234567" });
    expect(normalizeSaudiPhone("٠٥٥١٢٣٤٥٦٧")).toEqual({ ok: true, phone: "0551234567" });
    expect(normalizeSaudiPhone("0111234567").ok).toBe(false);
    expect(normalizeSaudiPhone("12345").ok).toBe(false);
  });

  it("calculates order totals from live catalog prices and rejects out-of-stock/invalid items", () => {
    const catalog: PublicStoreProduct[] = [
      toPublicStoreProduct(RAW_DB_PRODUCT),
      toPublicStoreProduct({
        ...RAW_DB_PRODUCT,
        id: "22222222-2222-2222-2222-222222222222",
        sku: "ORV-COF-001",
        name_ar: "آلة إسبريسو محمولة للكشتات",
        selling_price_sar: 199,
        availability: "out_of_stock",
      }),
    ];

    const ok = calculateOrderTotals(
      [
        { productId: RAW_DB_PRODUCT.id, quantity: 2 },
        { sku: "ORV-RAM-001", quantity: 1 },
      ],
      catalog
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.itemCount).toBe(3);
      expect(ok.subtotalSar).toBe(387);
      expect(ok.shippingSar).toBe(0);
      expect(ok.totalSar).toBe(387);
      expect(ok.items).toHaveLength(1);
    }

    const soldOut = calculateOrderTotals([{ sku: "ORV-COF-001", quantity: 1 }], catalog);
    expect(soldOut.ok).toBe(false);

    const unknown = calculateOrderTotals([{ sku: "DOES-NOT-EXIST", quantity: 1 }], catalog);
    expect(unknown.ok).toBe(false);

    const badQty = calculateOrderTotals([{ sku: "ORV-RAM-001", quantity: 0 }], catalog);
    expect(badQty.ok).toBe(false);
  });

  it("validates and merges products.json + pricing.json in bridge sync_catalog payload", () => {
    const merged = normalizeSyncCatalogPayload({
      action: "sync_catalog",
      products: [
        {
          sku: "ORV-HC-001",
          category: "home-car",
          name_ar: "مكنسة سيارة لاسلكية قوية",
          short_description_ar: "شفط قوي مع شحن USB-C",
          image_url: "/store-images/car-vac.jpg",
          supplier_name: "AliExpress Choice",
        },
      ],
      pricing: [
        {
          sku: "ORV-HC-001",
          selling_price_sar: 149,
          cost_price_sar: 42,
          ddp_shipping_sar: 24,
          vat_sar: 19.43,
          payment_fee_sar: 4.5,
          estimated_cpa_sar: 15,
          return_reserve_sar: 4.07,
        },
      ],
    });

    expect(merged.ok).toBe(true);
    if (merged.ok) {
      expect(merged.products).toHaveLength(1);
      expect(merged.products[0].selling_price_sar).toBe(149);
      expect(merged.products[0].net_profit_sar).toBe(40);
      expect(merged.products[0].profit_margin_pct).toBe(26.85);
    }

    const missingPrice = normalizeSyncCatalogPayload({
      action: "sync_catalog",
      products: [{ sku: "ORV-NO-PRICE", category_slug: "ramadan", name_ar: "منتج" }],
    });
    expect(missingPrice.ok).toBe(false);

    const dupSku = normalizeSyncCatalogPayload({
      action: "sync_catalog",
      products: [
        { sku: "DUP-1", category_slug: "ramadan", name_ar: "أ", selling_price_sar: 50 },
        { sku: "DUP-1", category_slug: "ramadan", name_ar: "ب", selling_price_sar: 60 },
      ],
    });
    expect(dupSku.ok).toBe(false);
  });
});
