"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ExternalLink,
  Package,
  Plus,
  RefreshCw,
  ShoppingBag,
  Wallet,
  Link2,
  MessageSquare,
} from "lucide-react";
import { CATEGORY_SHORT_LABELS, FULFILLMENT_STATE_LABELS, type StoreCategory, type StoreOrder } from "@/lib/store/store";

type SyncStatus = "synced" | "pending" | "error" | "not_linked";

interface HubProduct {
  id: string;
  sku: string;
  categorySlug: string;
  nameAr: string;
  descriptionAr: string;
  imageUrl: string;
  sellingPriceSar: number;
  costPriceSar: number;
  ddpShippingSar: number;
  netProfitSar: number;
  profitMarginPct: number;
  isActive: boolean;
  shopifyProductId: string | null;
  shopifySyncStatus: SyncStatus;
  shopifySyncedAt: string | null;
  shopifySyncError: string;
}

interface HubOrder {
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
  createdAt: string;
}

interface MarginRow {
  id: string;
  sku: string;
  nameAr: string;
  isActive: boolean;
  sellingPriceSar: number;
  costPriceSar: number;
  shippingSar: number;
  feesSar: number;
  unitNetProfitSar: number;
  unitMarginPct: number;
}

interface HubResponse {
  ok: boolean;
  error?: string;
  schemaReady: boolean;
  ordersTableReady: boolean;
  connection: {
    storeDomainConfigured: boolean;
    accessTokenConfigured: boolean;
    writeEnabled: boolean;
    webhookSecretConfigured: boolean;
    configured: boolean;
    domain: string | null;
    officialDomain: string;
    domainMatchesOfficial: boolean | null;
  };
  categories: StoreCategory[];
  products: HubProduct[];
  shopifyOrders: HubOrder[];
  officeOrders: StoreOrder[];
  pnl: {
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
  margins: MarginRow[];
  log: Array<{ id: string; kind: string; status: string; messageAr: string; createdAt: string }>;
}

const ADMIN = "https://admin.shopify.com/store/dw0hc9-ru";
const ADMIN_LINKS = [
  { label: "الطلبات", href: ADMIN + "/orders" },
  { label: "المنتجات", href: ADMIN + "/products" },
  { label: "العملاء", href: ADMIN + "/customers" },
  { label: "التحليلات", href: ADMIN + "/analytics" },
  { label: "التطبيقات (إعداد تطبيق API خاص)", href: ADMIN + "/settings/apps" },
  { label: "الباقة", href: ADMIN + "/settings/plan" },
];

function formatRiyadh(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("ar-SA", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }).format(d);
}

function sar(n: number): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ر.س";
}

const inputCls =
  "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-white/15 dark:bg-white/5 dark:text-white";

export default function OwnerStoreDashboard() {
  const [data, setData] = useState<HubResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<"products" | "finance" | "orders">("products");
  const [catFilter, setCatFilter] = useState<string>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<Record<string, Partial<HubProduct>>>({});
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    nameAr: "",
    categorySlug: "",
    descriptionAr: "",
    sellingPriceSar: "",
    costPriceSar: "",
    shippingPriceSar: "",
    imageUrl: "",
    status: "active",
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/store/admin/hub", { cache: "no-store" });
      const json = (await res.json()) as HubResponse;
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

  const conn = data?.connection;
  const liveWrite = Boolean(conn?.writeEnabled);
  const products = useMemo(
    () => (data?.products ?? []).filter((p) => catFilter === "all" || p.categorySlug === catFilter),
    [data, catFilter]
  );

  async function call(url: string, method: string, body: unknown, label: string) {
    setBusy(label);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch(url, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as Record<string, unknown>;
      if (!res.ok || json.ok === false) {
        setError(String(json.error || "تعذر تنفيذ العملية."));
        return null;
      }
      return json;
    } catch {
      setError("تعذر الاتصال بالخادم.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function addProduct(e: React.FormEvent) {
    e.preventDefault();
    const json = await call("/api/store/admin/products", "POST", form, "add");
    if (!json) return;
    const sync = json.sync as { message?: string } | undefined;
    setNotice("تمت إضافة المنتج في المكتب. " + (sync?.message || ""));
    setForm({ nameAr: "", categorySlug: "", descriptionAr: "", sellingPriceSar: "", costPriceSar: "", shippingPriceSar: "", imageUrl: "", status: "active" });
    setShowForm(false);
    await load();
  }

  async function saveEdit(p: HubProduct) {
    const patch = editing[p.id];
    if (!patch) return;
    const json = await call("/api/store/admin/products", "PATCH", { id: p.id, ...patch }, "edit-" + p.id);
    if (!json) return;
    const sync = json.sync as { message?: string } | undefined;
    setNotice("تم حفظ التعديل. " + (sync?.message || ""));
    setEditing((prev) => {
      const next = { ...prev };
      delete next[p.id];
      return next;
    });
    await load();
  }

  async function toggleActive(p: HubProduct) {
    const json = await call("/api/store/admin/products", "PATCH", { id: p.id, isActive: !p.isActive }, "toggle-" + p.id);
    if (!json) return;
    await load();
  }

  async function syncNow(action: "push" | "pull" | "both") {
    const json = await call("/api/store/admin/shopify-sync", "POST", { action }, "sync-" + action);
    if (!json) return;
    const parts: string[] = [];
    const push = json.push as { skipped?: boolean; reason?: string; synced?: number; failed?: number } | undefined;
    const pull = json.pull as { ok?: boolean; pulled?: number; error?: string } | undefined;
    if (push) parts.push(push.skipped ? "المنتجات: " + (push.reason || "مؤجلة") : "المنتجات: تمت مزامنة " + push.synced + "، فشل " + push.failed);
    if (pull) parts.push(pull.ok ? "الطلبات: تم سحب " + pull.pulled + " طلب من شوبيفاي" : "الطلبات: " + (pull.error || "لم يتم السحب"));
    setNotice(parts.join(" · "));
    await load();
  }

  function badge(p: HubProduct) {
    if (p.shopifyProductId && p.shopifySyncStatus !== "error") {
      return <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700 dark:text-emerald-300">متزامن مع شوبيفاي</span>;
    }
    if (p.shopifySyncStatus === "error") {
      return <span title={p.shopifySyncError} className="rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-extrabold text-rose-700 dark:text-rose-300">فشلت المزامنة</span>;
    }
    return (
      <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-700 dark:text-amber-300">
        {liveWrite ? "محفوظ بالمكتب — بانتظار المزامنة" : "محفوظ بالمكتب — بانتظار مفتاح API شوبيفاي"}
      </span>
    );
  }

  const pnl = data?.pnl;
  const tabBtn = (active: boolean) =>
    "rounded-full px-4 py-1.5 text-xs font-bold transition cursor-pointer " +
    (active ? "bg-slate-950 text-white dark:bg-white dark:text-slate-950" : "text-slate-600 dark:text-slate-300");

  return (
    <div dir="rtl" className="mx-auto max-w-[1320px] space-y-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-950 dark:text-white">مركز إدارة المتجر والمالية (شوبيفاي)</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            لوحة واحدة للمالك: المنتجات والمزامنة مع شوبيفاي، حسابات المتجر مفصولة ضمن مالية الشركة، والطلبات والتواصل.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/15 dark:bg-white/10 dark:text-slate-200 cursor-pointer"
          >
            <RefreshCw className={"h-3.5 w-3.5 " + (loading ? "animate-spin" : "")} />
            <span>تحديث</span>
          </button>
          <a href="https://dw0hc9-ru.myshopify.com" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-full bg-slate-950 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-950">
            <span>فتح متجر شوبيفاي</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <a href={ADMIN} target="_blank" rel="noopener noreferrer" data-testid="office-store-shopify-admin-link" className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:bg-white/10 dark:text-slate-200">
            <span>لوحة تحكم شوبيفاي</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Connection health */}
      <div
        data-testid="shopify-connection-health"
        className={
          "rounded-2xl border p-4 text-sm " +
          (conn?.configured
            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
            : "border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200")
        }
      >
        <div className="flex items-center gap-2 font-extrabold">
          <Link2 className="h-4 w-4" />
          <span>حالة الربط مع شوبيفاي ({conn?.officialDomain || "dw0hc9-ru.myshopify.com"})</span>
        </div>
        {conn ? (
          <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
            <li>نطاق المتجر SHOPIFY_STORE_DOMAIN: {conn.storeDomainConfigured ? "مضاف (" + conn.domain + ")" : "غير مضاف"}</li>
            <li>مفتاح الوصول SHOPIFY_ACCESS_TOKEN: {conn.accessTokenConfigured ? "مضاف" : "غير مضاف"}</li>
            <li>الكتابة على شوبيفاي SHOPIFY_WRITE_ENABLED: {conn.writeEnabled ? "مفعّلة" : "غير مفعّلة"}</li>
            <li>سر الـ webhook: {conn.webhookSecretConfigured ? "مضاف" : "غير مضاف"}</li>
          </ul>
        ) : (
          <p className="mt-2 text-xs">{loading ? "جاري الفحص..." : "—"}</p>
        )}
        {conn && !conn.writeEnabled ? (
          <p className="mt-2 text-xs font-bold">
            أي منتج تضيفه أو تعدّله هنا يُحفظ في المكتب فوراً، ويُرفع إلى شوبيفاي تلقائياً بعد إضافة مفتاح تطبيق شوبيفاي الخاص وتفعيل الكتابة.
          </p>
        ) : null}
        {conn?.domainMatchesOfficial === false ? (
          <p className="mt-2 text-xs font-bold text-rose-700">تنبيه: النطاق المضبوط لا يطابق متجر dw0hc9-ru الرسمي.</p>
        ) : null}
        {data && !data.schemaReady ? (
          <p className="mt-2 text-xs font-bold">ترحيل أعمدة ربط شوبيفاي لم يظهر بعد في قاعدة البيانات؛ الحفظ في المكتب يعمل، وحالة المزامنة تظهر بعد تطبيق الترحيل.</p>
        ) : null}
      </div>

      {error ? <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm font-bold text-rose-700 dark:text-rose-300">{error}</div> : null}
      {notice ? <div className="rounded-2xl border border-blue-500/30 bg-blue-500/10 p-4 text-sm font-bold text-blue-800 dark:text-cyan-200">{notice}</div> : null}

      <div className="inline-flex flex-wrap rounded-full border border-slate-200 bg-white/80 p-1 dark:border-white/10 dark:bg-white/5">
        <button type="button" onClick={() => setTab("products")} className={tabBtn(tab === "products")}>
          <span className="inline-flex items-center gap-1"><Package className="h-3.5 w-3.5" /> المنتجات والمزامنة ({data?.products.length ?? 0})</span>
        </button>
        <button type="button" onClick={() => setTab("finance")} className={tabBtn(tab === "finance")}>
          <span className="inline-flex items-center gap-1"><Wallet className="h-3.5 w-3.5" /> الربط المالي وحسابات الشركة</span>
        </button>
        <button type="button" onClick={() => setTab("orders")} className={tabBtn(tab === "orders")}>
          <span className="inline-flex items-center gap-1"><ShoppingBag className="h-3.5 w-3.5" /> الطلبات والتواصل ({(data?.shopifyOrders.length ?? 0) + (data?.officeOrders.length ?? 0)})</span>
        </button>
      </div>

      {tab === "products" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {["all", ...(data?.categories ?? []).map((c) => c.slug)].map((slug) => (
                <button
                  key={slug}
                  type="button"
                  onClick={() => setCatFilter(slug)}
                  className={
                    "rounded-full px-3 py-1 text-xs font-bold transition cursor-pointer " +
                    (catFilter === slug ? "bg-blue-600 text-white" : "border border-slate-200 bg-white/70 text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-300")
                  }
                >
                  {slug === "all" ? "الكل" : CATEGORY_SHORT_LABELS[slug] || slug}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setShowForm((v) => !v)} className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-4 py-2 text-xs font-bold text-white cursor-pointer">
                <Plus className="h-3.5 w-3.5" /> إضافة منتج جديد
              </button>
              <button
                type="button"
                onClick={() => void syncNow("push")}
                disabled={busy !== null}
                data-testid="shopify-sync-products"
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 disabled:opacity-50 dark:border-white/15 dark:bg-white/10 dark:text-slate-100 cursor-pointer"
              >
                <RefreshCw className={"h-3.5 w-3.5 " + (busy === "sync-push" ? "animate-spin" : "")} /> مزامنة مع شوبيفاي الآن
              </button>
            </div>
          </div>

          {showForm ? (
            <form onSubmit={(e) => void addProduct(e)} className="glass-light-card dark:vision-card grid gap-3 rounded-3xl p-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="add-product-form">
              <label className="text-xs font-bold sm:col-span-2">اسم المنتج بالعربي
                <input required className={inputCls} value={form.nameAr} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} />
              </label>
              <label className="text-xs font-bold">القسم
                <select required className={inputCls} value={form.categorySlug} onChange={(e) => setForm({ ...form, categorySlug: e.target.value })}>
                  <option value="">اختر القسم</option>
                  {(data?.categories ?? []).map((c) => (
                    <option key={c.slug} value={c.slug}>{CATEGORY_SHORT_LABELS[c.slug] || c.nameAr}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-bold">الحالة
                <select className={inputCls} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  <option value="active">نشط</option>
                  <option value="draft">مسودة</option>
                </select>
              </label>
              <label className="text-xs font-bold">سعر البيع (ر.س)
                <input required type="number" min="0" step="0.01" className={inputCls} value={form.sellingPriceSar} onChange={(e) => setForm({ ...form, sellingPriceSar: e.target.value })} />
              </label>
              <label className="text-xs font-bold">التكلفة (ر.س)
                <input type="number" min="0" step="0.01" className={inputCls} value={form.costPriceSar} onChange={(e) => setForm({ ...form, costPriceSar: e.target.value })} />
              </label>
              <label className="text-xs font-bold">الشحن (ر.س)
                <input type="number" min="0" step="0.01" className={inputCls} value={form.shippingPriceSar} onChange={(e) => setForm({ ...form, shippingPriceSar: e.target.value })} />
              </label>
              <label className="text-xs font-bold">رابط الصورة
                <input className={inputCls} dir="ltr" value={form.imageUrl} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} placeholder="https://..." />
              </label>
              <label className="text-xs font-bold sm:col-span-2 lg:col-span-4">الوصف
                <textarea rows={3} className={inputCls} value={form.descriptionAr} onChange={(e) => setForm({ ...form, descriptionAr: e.target.value })} />
              </label>
              <div className="sm:col-span-2 lg:col-span-4">
                <button type="submit" disabled={busy !== null} className="rounded-full bg-slate-950 px-5 py-2 text-xs font-bold text-white disabled:opacity-50 dark:bg-white dark:text-slate-950 cursor-pointer">
                  {busy === "add" ? "جاري الحفظ..." : "حفظ المنتج"}
                </button>
              </div>
            </form>
          ) : null}

          <div className="glass-light-card dark:vision-window overflow-hidden rounded-3xl">
            {products.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">{loading ? "جاري تحميل المنتجات..." : "لا توجد منتجات في هذا القسم."}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="border-b border-slate-200/80 bg-slate-50/80 text-slate-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300">
                    <tr>
                      <th className="px-4 py-3 font-bold">المنتج</th>
                      <th className="px-3 py-3 font-bold">سعر البيع</th>
                      <th className="px-3 py-3 font-bold">التكلفة</th>
                      <th className="px-3 py-3 font-bold">الشحن</th>
                      <th className="px-3 py-3 font-bold">الحالة</th>
                      <th className="px-3 py-3 font-bold">شوبيفاي</th>
                      <th className="px-3 py-3 font-bold">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-white/10">
                    {products.map((p) => {
                      const draft = editing[p.id];
                      const val = (k: "sellingPriceSar" | "costPriceSar" | "ddpShippingSar") => (draft && draft[k] !== undefined ? String(draft[k]) : String(p[k]));
                      const setVal = (k: keyof HubProduct, v: unknown) => setEditing((prev) => ({ ...prev, [p.id]: { ...(prev[p.id] || {}), [k]: v } }));
                      return (
                        <tr key={p.id} className="align-top hover:bg-slate-50/70 dark:hover:bg-white/[0.03]">
                          <td className="px-4 py-3">
                            {draft && draft.nameAr !== undefined ? (
                              <input className={inputCls} value={draft.nameAr} onChange={(e) => setVal("nameAr", e.target.value)} />
                            ) : (
                              <div className="font-extrabold text-slate-950 dark:text-white">{p.nameAr}</div>
                            )}
                            <div className="font-num mt-0.5 text-[11px] text-slate-500">{p.sku} · {CATEGORY_SHORT_LABELS[p.categorySlug] || p.categorySlug}</div>
                          </td>
                          {(["sellingPriceSar", "costPriceSar", "ddpShippingSar"] as const).map((k) => (
                            <td key={k} className="px-3 py-3">
                              {draft ? (
                                <input type="number" min="0" step="0.01" className={inputCls + " w-24"} value={val(k)} onChange={(e) => setVal(k, e.target.value)} />
                              ) : (
                                <span className="font-num font-bold">{p[k].toFixed(2)}</span>
                              )}
                            </td>
                          ))}
                          <td className="px-3 py-3">
                            <button type="button" onClick={() => void toggleActive(p)} disabled={busy !== null} className={"rounded-full px-2.5 py-0.5 font-bold cursor-pointer " + (p.isActive ? "bg-emerald-500/15 text-emerald-700" : "bg-slate-200 text-slate-600")}>
                              {p.isActive ? "نشط" : "مسودة"}
                            </button>
                          </td>
                          <td className="px-3 py-3">
                            {badge(p)}
                            {p.shopifySyncedAt ? <div className="mt-1 text-[10px] text-slate-500">{formatRiyadh(p.shopifySyncedAt)}</div> : null}
                          </td>
                          <td className="px-3 py-3">
                            {draft ? (
                              <div className="flex gap-1">
                                <button type="button" onClick={() => void saveEdit(p)} disabled={busy !== null} className="rounded-full bg-blue-600 px-3 py-1 font-bold text-white cursor-pointer">حفظ</button>
                                <button type="button" onClick={() => setEditing((prev) => { const n = { ...prev }; delete n[p.id]; return n; })} className="rounded-full border px-3 py-1 font-bold cursor-pointer">إلغاء</button>
                              </div>
                            ) : (
                              <button type="button" onClick={() => setEditing((prev) => ({ ...prev, [p.id]: {} }))} className="rounded-full border border-slate-300 px-3 py-1 font-bold cursor-pointer">تعديل</button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {tab === "finance" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              حسابات المتجر معروضة هنا كقسم مستقل داخل مالية الشركة، ولا تُخلط مع بقية الحسابات. الأرقام من طلبات شوبيفاي المسجلة فقط.
            </p>
            <button type="button" onClick={() => void syncNow("pull")} disabled={busy !== null} data-testid="shopify-pull-orders" className="inline-flex items-center gap-1.5 rounded-full bg-slate-950 px-4 py-2 text-xs font-bold text-white disabled:opacity-50 dark:bg-white dark:text-slate-950 cursor-pointer">
              <RefreshCw className={"h-3.5 w-3.5 " + (busy === "sync-pull" ? "animate-spin" : "")} /> سحب طلبات ومبيعات شوبيفاي
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ["إجمالي المبيعات", pnl?.grossSalesSar ?? 0],
              ["تكلفة البضاعة", pnl?.cogsSar ?? 0],
              ["الشحن (تكلفة)", pnl?.shippingCostSar ?? 0],
              ["رسوم شوبيفاي/البوابة (2%)", pnl?.feesSar ?? 0],
              ["الشحن المحصّل من العملاء", pnl?.shippingChargedSar ?? 0],
              ["المرتجعات", pnl?.refundsSar ?? 0],
              ["صافي ربح المتجر", pnl?.netProfitSar ?? 0],
            ].map(([label, value]) => (
              <div key={String(label)} className="glass-light-card dark:vision-card rounded-2xl p-4">
                <div className="text-xs font-bold text-slate-500 dark:text-slate-400">{label}</div>
                <div className="font-num mt-2 text-xl font-extrabold text-slate-950 dark:text-white">{sar(Number(value))}</div>
              </div>
            ))}
            <div className="glass-light-card dark:vision-card rounded-2xl p-4">
              <div className="text-xs font-bold text-slate-500 dark:text-slate-400">طلبات شوبيفاي المحتسبة</div>
              <div className="font-num mt-2 text-xl font-extrabold text-slate-950 dark:text-white">{pnl?.orderCount ?? 0}</div>
              <div className="text-[11px] text-slate-500">ملغاة: {pnl?.cancelledCount ?? 0} · هامش صافي: {(pnl?.netMarginPct ?? 0).toFixed(1)}%</div>
            </div>
          </div>
          {pnl && pnl.unmatchedLines > 0 ? (
            <p className="text-xs font-bold text-amber-700">تنبيه: {pnl.unmatchedLines} سطر طلب غير مربوط بمنتج في المكتب، فلم تُحتسب تكلفته.</p>
          ) : null}
          <p className="text-[11px] text-slate-500">الصرف الفعلي على المتجر حتى الآن: 0 ر.س. الرسوم تقديرية بنسبة 2% من المبيعات بعد المرتجعات إلى أن تتوفر رسوم الدفع الفعلية.</p>

          <div className="glass-light-card dark:vision-window overflow-hidden rounded-3xl">
            <div className="border-b border-slate-200/80 px-4 py-3 text-sm font-extrabold dark:border-white/10">هامش الربح لكل منتج (للوحدة)</div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50/80 text-slate-600 dark:bg-white/[0.04] dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-3 font-bold">المنتج</th>
                    <th className="px-3 py-3 font-bold">سعر البيع</th>
                    <th className="px-3 py-3 font-bold">التكلفة</th>
                    <th className="px-3 py-3 font-bold">الشحن</th>
                    <th className="px-3 py-3 font-bold">رسوم 2%</th>
                    <th className="px-3 py-3 font-bold">صافي الربح</th>
                    <th className="px-3 py-3 font-bold">الهامش %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-white/10">
                  {(data?.margins ?? []).map((m) => (
                    <tr key={m.id}>
                      <td className="px-4 py-3 font-bold">{m.nameAr}<div className="font-num text-[11px] font-normal text-slate-500">{m.sku}{m.isActive ? "" : " · مسودة"}</div></td>
                      <td className="font-num px-3 py-3">{m.sellingPriceSar.toFixed(2)}</td>
                      <td className="font-num px-3 py-3">{m.costPriceSar.toFixed(2)}</td>
                      <td className="font-num px-3 py-3">{m.shippingSar.toFixed(2)}</td>
                      <td className="font-num px-3 py-3">{m.feesSar.toFixed(2)}</td>
                      <td className={"font-num px-3 py-3 font-extrabold " + (m.unitNetProfitSar >= 0 ? "text-emerald-600" : "text-rose-600")}>{m.unitNetProfitSar.toFixed(2)}</td>
                      <td className="font-num px-3 py-3">{m.unitMarginPct.toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {tab === "orders" ? (
        <div className="space-y-4">
          <div className="glass-light-card dark:vision-card rounded-3xl p-4">
            <div className="text-sm font-extrabold">روابط مباشرة للوحة شوبيفاي</div>
            <div className="mt-3 flex flex-wrap gap-2">
              {ADMIN_LINKS.map((l) => (
                <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-slate-200">
                  {l.label} <ExternalLink className="h-3 w-3" />
                </a>
              ))}
            </div>
          </div>

          <div className="glass-light-card dark:vision-window rounded-3xl p-4">
            <div className="text-sm font-extrabold">طلبات شوبيفاي ({data?.shopifyOrders.length ?? 0})</div>
            {(data?.shopifyOrders.length ?? 0) === 0 ? (
              <p className="mt-3 text-sm text-slate-500">لا توجد طلبات شوبيفاي مسجلة في المكتب حتى الآن.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {data!.shopifyOrders.map((o) => (
                  <li key={o.shopifyOrderId} className="rounded-2xl border border-slate-200 p-3 text-xs dark:border-white/10">
                    <div className="flex flex-wrap justify-between gap-2 font-bold">
                      <span className="font-num">{o.orderName}</span>
                      <span className="font-num">{sar(o.totalSar)}</span>
                    </div>
                    <div className="mt-1 text-slate-600 dark:text-slate-300">
                      {o.customerName || "عميل"} {o.customerPhone ? "· " + o.customerPhone : ""} {o.customerEmail ? "· " + o.customerEmail : ""}
                    </div>
                    <div className="mt-1 text-slate-500">{o.cancelled ? "ملغي" : o.financialStatus} · {o.fulfillmentStatus} · {formatRiyadh(o.createdAt)}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="glass-light-card dark:vision-window rounded-3xl p-4">
            <div className="text-sm font-extrabold">طلبات المكتب السابقة ({data?.officeOrders.length ?? 0})</div>
            {(data?.officeOrders.length ?? 0) === 0 ? (
              <p className="mt-3 text-sm text-slate-500">لا توجد طلبات مسجلة من واجهة المتجر السابقة.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-xs">
                {data!.officeOrders.map((o) => (
                  <li key={o.id} className="flex flex-wrap justify-between gap-2 rounded-2xl border border-slate-200 p-3 dark:border-white/10">
                    <span className="font-num font-bold">{o.orderNumber}</span>
                    <span>{o.customerName} · {o.customerPhone}</span>
                    <span>{FULFILLMENT_STATE_LABELS[o.fulfillmentState]}</span>
                    <span className="font-num font-bold">{sar(o.totalSar)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="glass-light-card dark:vision-window rounded-3xl p-4">
            <div className="flex items-center gap-2 text-sm font-extrabold"><MessageSquare className="h-4 w-4" /> سجل المزامنة والتواصل</div>
            {(data?.log.length ?? 0) === 0 ? (
              <p className="mt-3 text-sm text-slate-500">لا يوجد سجل بعد.</p>
            ) : (
              <ul className="mt-3 space-y-1.5 text-xs">
                {data!.log.map((l) => (
                  <li key={l.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-1.5 dark:border-white/5">
                    <span>{l.messageAr}</span>
                    <span className="text-slate-500">{formatRiyadh(l.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
