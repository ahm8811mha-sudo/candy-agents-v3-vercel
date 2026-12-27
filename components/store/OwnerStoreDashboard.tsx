"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ExternalLink,
  Package,
  Percent,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
} from "lucide-react";
import {
  AVAILABILITY_LABELS,
  CATEGORY_SHORT_LABELS,
  FULFILLMENT_STATE_LABELS,
  type AdminStoreProduct,
  type StoreCategory,
  type StoreOrder,
} from "@/lib/store/store";

interface OverviewResponse {
  ok: boolean;
  kpis: {
    totalProducts: number;
    activeProducts: number;
    avgMarginPct: number;
    totalOrders: number;
    totalOrderValueSar: number;
  };
  categories: StoreCategory[];
  products: AdminStoreProduct[];
  orders: StoreOrder[];
  error?: string;
}

function formatRiyadh(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("ar-SA", {
    timeZone: "Asia/Riyadh",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(d);
}

export default function OwnerStoreDashboard() {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"products" | "orders">("products");
  const [catFilter, setCatFilter] = useState<string>("all");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/store/admin/overview", { cache: "no-store" });
      const json = (await res.json()) as OverviewResponse;
      if (!res.ok || !json.ok) {
        setError(json.error || "تعذر تحميل بيانات المتجر.");
        return;
      }
      setData(json);
    } catch {
      setError("تعذر الاتصال بالخادم.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const products = (data?.products ?? []).filter(
    (p) => catFilter === "all" || p.categorySlug === catFilter
  );
  const orders = data?.orders ?? [];
  const kpis = data?.kpis ?? {
    totalProducts: 0,
    activeProducts: 0,
    avgMarginPct: 0,
    totalOrders: 0,
    totalOrderValueSar: 0,
  };

  return (
    <div dir="rtl" className="mx-auto max-w-[1320px] space-y-6 px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-950 dark:text-white">
            إدارة متجر أورفانتا والهوامش
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            عرض خاص بالمالك — التكلفة، الشحن DDP، صافي الربح، هامش الربح %، الموردين، وطلبات العملاء.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/15 dark:bg-white/10 dark:text-slate-200 cursor-pointer"
          >
            <RefreshCw className={"h-3.5 w-3.5 " + (loading ? "animate-spin" : "")} />
            <span>تحديث</span>
          </button>
          <a
            href="https://dw0hc9-ru.myshopify.com"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-slate-950 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-950"
          >
            <span>فتح متجر شوبيفاي</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <a
            href="https://admin.shopify.com/store/dw0hc9-ru"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="office-store-shopify-admin-link"
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
          >
            <span>لوحة تحكم شوبيفاي</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {error ? (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm font-bold text-rose-700 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="glass-light-card dark:vision-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
            <span>عدد المنتجات</span>
            <Package className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
          </div>
          <div className="font-num mt-2 text-2xl font-extrabold text-slate-950 dark:text-white">
            {kpis.totalProducts}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            نشط منها: {kpis.activeProducts}
          </div>
        </div>

        <div className="glass-light-card dark:vision-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
            <span>متوسط هامش الربح</span>
            <Percent className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="font-num mt-2 text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
            {kpis.avgMarginPct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            بعد التكلفة والـ DDP والرسوم
          </div>
        </div>

        <div className="glass-light-card dark:vision-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
            <span>عدد الطلبات</span>
            <ShoppingBag className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="font-num mt-2 text-2xl font-extrabold text-slate-950 dark:text-white">
            {kpis.totalOrders}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            طلبات المتجر المسجلة
          </div>
        </div>

        <div className="glass-light-card dark:vision-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
            <span>إجمالي الطلبات</span>
            <TrendingUp className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="font-num mt-2 text-2xl font-extrabold text-slate-950 dark:text-white">
            {kpis.totalOrderValueSar.toFixed(0)} <span className="text-xs font-bold">ر.س</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            باستثناء الطلبات الملغاة
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-slate-200 bg-white/80 p-1 dark:border-white/10 dark:bg-white/5">
          <button
            type="button"
            onClick={() => setTab("products")}
            className={
              "rounded-full px-4 py-1.5 text-xs font-bold transition cursor-pointer " +
              (tab === "products"
                ? "bg-slate-950 text-white dark:bg-white dark:text-slate-950"
                : "text-slate-600 dark:text-slate-300")
            }
          >
            المنتجات والهوامش ({data?.products.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setTab("orders")}
            className={
              "rounded-full px-4 py-1.5 text-xs font-bold transition cursor-pointer " +
              (tab === "orders"
                ? "bg-slate-950 text-white dark:bg-white dark:text-slate-950"
                : "text-slate-600 dark:text-slate-300")
            }
          >
            طلبات العملاء ({orders.length})
          </button>
        </div>

        {tab === "products" ? (
          <div className="flex flex-wrap gap-1.5">
            {["all", ...(data?.categories ?? []).map((c) => c.slug)].map((slug) => (
              <button
                key={slug}
                type="button"
                onClick={() => setCatFilter(slug)}
                className={
                  "rounded-full px-3 py-1 text-xs font-bold transition cursor-pointer " +
                  (catFilter === slug
                    ? "bg-blue-600 text-white"
                    : "border border-slate-200 bg-white/70 text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-300")
                }
              >
                {slug === "all" ? "الكل" : CATEGORY_SHORT_LABELS[slug] || slug}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* Products Table */}
      {tab === "products" ? (
        <div className="glass-light-card dark:vision-window overflow-hidden rounded-3xl">
          {products.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              {loading
                ? "جاري تحميل المنتجات..."
                : "لا توجد منتجات مضافة بعد. بمجرد جاهزية ملفات المشتريات والمالية سيتم مزامنتها هنا تلقائياً."}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="border-b border-slate-200/80 bg-slate-50/80 text-slate-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-3 font-bold">المنتج</th>
                    <th className="px-3 py-3 font-bold">التكلفة + DDP</th>
                    <th className="px-3 py-3 font-bold">ضريبة/رسوم/CPA</th>
                    <th className="px-3 py-3 font-bold">سعر البيع</th>
                    <th className="px-3 py-3 font-bold">صافي الربح</th>
                    <th className="px-3 py-3 font-bold">الهامش %</th>
                    <th className="px-3 py-3 font-bold">المورد</th>
                    <th className="px-3 py-3 font-bold">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-white/10">
                  {products.map((p) => {
                    const landed = p.costPriceSar + p.ddpShippingSar;
                    const overhead =
                      p.vatSar + p.paymentFeeSar + p.estimatedCpaSar + p.returnReserveSar;
                    return (
                      <tr
                        key={p.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                      >
                        <td className="px-4 py-3">
                          <div className="font-extrabold text-slate-950 dark:text-white">
                            {p.nameAr}
                          </div>
                          <div className="font-num mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {p.sku} · {CATEGORY_SHORT_LABELS[p.categorySlug] || p.categorySlug}
                          </div>
                        </td>
                        <td className="font-num px-3 py-3 font-semibold">
                          <div>{landed.toFixed(2)} ر.س</div>
                          <div className="text-[10px] text-slate-500">
                            ({p.costPriceSar.toFixed(1)} + {p.ddpShippingSar.toFixed(1)})
                          </div>
                        </td>
                        <td className="font-num px-3 py-3 text-slate-600 dark:text-slate-300">
                          {overhead.toFixed(2)} ر.س
                        </td>
                        <td className="font-num px-3 py-3 font-extrabold text-slate-950 dark:text-white">
                          {p.sellingPriceSar.toFixed(2)} ر.س
                        </td>
                        <td
                          className={
                            "font-num px-3 py-3 font-extrabold " +
                            (p.netProfitSar >= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400")
                          }
                        >
                          {p.netProfitSar.toFixed(2)} ر.س
                        </td>
                        <td className="font-num px-3 py-3">
                          <span
                            className={
                              "inline-flex rounded-full px-2.5 py-0.5 font-extrabold " +
                              (p.profitMarginPct >= 25
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : p.profitMarginPct >= 15
                                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                  : "bg-rose-500/15 text-rose-700 dark:text-rose-300")
                            }
                          >
                            {p.profitMarginPct.toFixed(1)}%
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          {p.supplierUrl ? (
                            <a
                              href={p.supplierUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-bold text-blue-600 hover:underline dark:text-cyan-300"
                            >
                              <span>{p.supplierName || "رابط المورد"}</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="text-slate-500">{p.supplierName || "—"}</span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <span className="rounded-full bg-slate-200/80 px-2.5 py-0.5 font-bold text-slate-700 dark:bg-white/10 dark:text-slate-200">
                            {AVAILABILITY_LABELS[p.availability]}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Orders Tab */
        <div className="space-y-3">
          {orders.length === 0 ? (
            <div className="glass-light-card dark:vision-window rounded-3xl p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              {loading ? "جاري تحميل الطلبات..." : "لا توجد طلبات مسجلة حتى الآن."}
            </div>
          ) : (
            orders.map((order) => (
              <div
                key={order.id}
                className="glass-light-card dark:vision-card rounded-2xl p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="font-num rounded-full bg-slate-950 px-3 py-1 text-xs font-extrabold text-white dark:bg-white dark:text-slate-950">
                      {order.orderNumber}
                    </span>
                    <span className="rounded-full bg-blue-500/15 px-2.5 py-1 text-xs font-bold text-blue-700 dark:text-cyan-300">
                      {FULFILLMENT_STATE_LABELS[order.fulfillmentState]}
                    </span>
                  </div>
                  <div className="font-num text-sm font-extrabold text-slate-950 dark:text-white">
                    {order.totalSar.toFixed(2)} ر.س
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2 text-xs text-slate-600 sm:grid-cols-3 dark:text-slate-300">
                  <div>
                    <strong>العميل:</strong> {order.customerName}
                  </div>
                  <div className="font-num">
                    <strong>الجوال:</strong> {order.customerPhone}
                  </div>
                  <div>
                    <strong>المدينة:</strong> {order.customerCity}
                    {order.customerAddress ? ` — ${order.customerAddress}` : ""}
                  </div>
                </div>

                {order.items.length > 0 ? (
                  <ul className="mt-3 space-y-1 rounded-xl bg-slate-100/70 p-3 text-xs dark:bg-white/[0.04]">
                    {order.items.map((item, idx) => (
                      <li key={`${order.id}-${idx}`} className="flex justify-between gap-2">
                        <span>
                          {item.nameAr} × {item.quantity}
                        </span>
                        <span className="font-num font-bold">
                          {item.lineTotalSar.toFixed(2)} ر.س
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>{formatRiyadh(order.createdAt)}</span>
                  {order.notes ? <span>ملاحظة: {order.notes}</span> : null}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
