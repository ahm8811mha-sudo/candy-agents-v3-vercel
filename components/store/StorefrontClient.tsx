"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Coffee,
  Minus,
  Moon,
  Package,
  Plus,
  Search,
  ShoppingBag,
  Sparkles,
  Trash2,
  Truck,
  Wrench,
  X,
} from "lucide-react";
import ThemeToggle from "@/components/ThemeToggle";
import {
  AVAILABILITY_LABELS,
  CATEGORY_SHORT_LABELS,
  DEFAULT_STORE_CATEGORIES,
  round2,
  type PublicStoreProduct,
  type StoreCategory,
} from "@/lib/store/store";

interface CartItem {
  product: PublicStoreProduct;
  quantity: number;
}

interface OrderConfirmation {
  orderNumber: string;
  totalSar: number;
  itemCount: number;
  customerName: string;
}

function CategoryIcon({ icon, className = "h-4 w-4" }: { icon: string; className?: string }) {
  if (icon === "moon") return <Moon className={className} aria-hidden />;
  if (icon === "coffee") return <Coffee className={className} aria-hidden />;
  if (icon === "wrench") return <Wrench className={className} aria-hidden />;
  return <Package className={className} aria-hidden />;
}

function BrandMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 120 120" fill="none" aria-hidden="true">
      <g transform="translate(-3.5 3.5)">
        <path
          d="M27.47 92.53 A46 46 0 0 0 92.53 27.47 L75.56 44.44 A22 22 0 0 1 44.44 75.56 Z"
          fill="currentColor"
          opacity="0.45"
        />
        <g transform="translate(7 -7)">
          <path
            d="M92.53 27.47 A46 46 0 0 0 27.47 92.53 L44.44 75.56 A22 22 0 0 1 75.56 44.44 Z"
            fill="currentColor"
          />
        </g>
      </g>
    </svg>
  );
}

function ProductImage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-100 via-blue-50/60 to-slate-200/80 text-slate-400 dark:from-slate-900 dark:via-slate-800/80 dark:to-slate-950 dark:text-slate-500">
        <ShoppingBag className="h-10 w-10 opacity-60" aria-hidden />
        <span className="text-xs font-semibold">أورفانتا ستور</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
    />
  );
}

const CART_STORAGE_KEY = "orvanta_store_cart_v1";

export default function StorefrontClient({
  initialCategories,
  initialProducts,
}: {
  initialCategories: StoreCategory[];
  initialProducts: PublicStoreProduct[];
}) {
  const [categories, setCategories] = useState<StoreCategory[]>(
    initialCategories.length > 0 ? initialCategories : DEFAULT_STORE_CATEGORIES
  );
  const [products, setProducts] = useState<PublicStoreProduct[]>(initialProducts);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [search, setSearch] = useState<string>("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [activeProduct, setActiveProduct] = useState<PublicStoreProduct | null>(null);
  const [justAddedId, setJustAddedId] = useState<string | null>(null);

  // Checkout state
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerCity, setCustomerCity] = useState("الرياض");
  const [customerAddress, setCustomerAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<OrderConfirmation | null>(null);

  // Hydrate fresh catalog client-side too so updates appear immediately
  useEffect(() => {
    let active = true;
    fetch("/api/store/products", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.ok) return;
        if (Array.isArray(data.categories) && data.categories.length > 0) {
          setCategories(data.categories);
        }
        if (Array.isArray(data.products)) {
          setProducts(data.products);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Restore saved cart
  useEffect(() => {
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved) as Array<{ id: string; qty: number }>;
      if (!Array.isArray(parsed) || products.length === 0) return;
      const byId = new Map(products.map((p) => [p.id, p]));
      const restored: CartItem[] = [];
      for (const item of parsed) {
        const prod = byId.get(item.id);
        if (prod && item.qty >= 1 && prod.availability !== "out_of_stock") {
          restored.push({ product: prod, quantity: Math.min(20, Math.trunc(item.qty)) });
        }
      }
      if (restored.length > 0) setCart(restored);
    } catch {
      // ignore storage errors
    }
  }, [products]);

  useEffect(() => {
    try {
      localStorage.setItem(
        CART_STORAGE_KEY,
        JSON.stringify(cart.map((c) => ({ id: c.product.id, qty: c.quantity })))
      );
    } catch {
      // ignore storage errors
    }
  }, [cart]);

  const countsByCategory = useMemo(() => {
    const counts: Record<string, number> = { all: products.length };
    for (const c of categories) counts[c.slug] = 0;
    for (const p of products) {
      counts[p.categorySlug] = (counts[p.categorySlug] || 0) + 1;
    }
    return counts;
  }, [categories, products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== "all" && p.categorySlug !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.nameAr.toLowerCase().includes(q) ||
        p.shortDescriptionAr.toLowerCase().includes(q) ||
        p.descriptionAr.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q)
      );
    });
  }, [products, selectedCategory, search]);

  const activeCategoryObj = useMemo(
    () => categories.find((c) => c.slug === selectedCategory) || null,
    [categories, selectedCategory]
  );

  const totalItems = useMemo(() => cart.reduce((acc, item) => acc + item.quantity, 0), [cart]);
  const subtotalSar = useMemo(
    () => round2(cart.reduce((acc, item) => acc + item.product.sellingPriceSar * item.quantity, 0)),
    [cart]
  );

  function addToCart(product: PublicStoreProduct) {
    if (product.availability === "out_of_stock") return;
    setConfirmation(null);
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.product.id === product.id);
      if (idx === -1) return [...prev, { product, quantity: 1 }];
      return prev.map((i, k) =>
        k === idx ? { ...i, quantity: Math.min(20, i.quantity + 1) } : i
      );
    });
    setJustAddedId(product.id);
    window.setTimeout(() => {
      setJustAddedId((cur) => (cur === product.id ? null : cur));
    }, 1300);
  }

  function updateQty(productId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((item) =>
          item.product.id === productId
            ? { ...item, quantity: Math.min(20, item.quantity + delta) }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  }

  function removeItem(productId: string) {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  }

  async function handleCheckout(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (cart.length === 0 || submitting) return;
    setCheckoutError(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/store/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName,
          customerPhone,
          customerCity,
          customerAddress,
          notes,
          items: cart.map((c) => ({
            productId: c.product.id,
            sku: c.product.sku,
            quantity: c.quantity,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setCheckoutError(data?.error || "تعذر إتمام الطلب، يرجى التحقق من البيانات.");
        return;
      }

      setConfirmation({
        orderNumber: String(data.orderNumber),
        totalSar: Number(data.totalSar),
        itemCount: Number(data.itemCount || totalItems),
        customerName: customerName.trim(),
      });
      setCart([]);
      setCustomerAddress("");
      setNotes("");
    } catch {
      setCheckoutError("تعذر الاتصال بالخادم. يرجى المحاولة مجدداً.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      dir="rtl"
      lang="ar"
      className="min-h-screen w-full overflow-x-hidden bg-[#eef3f9] text-slate-900 transition-colors duration-300 dark:bg-[#070a10] dark:text-slate-100"
    >
      {/* Floating Spatial Glass Header */}
      <header className="sticky top-0 z-40 mx-auto max-w-[1320px] px-4 pt-4 sm:px-6">
        <div className="glass-light dark:vision-pill flex flex-wrap items-center justify-between gap-3 rounded-3xl px-4 py-2.5 sm:rounded-full sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex items-center gap-2.5 text-start"
              aria-label="العودة إلى الرئيسية"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-950 text-white shadow-md dark:bg-white dark:text-slate-950">
                <BrandMark className="h-5 w-5" />
              </div>
              <div className="leading-tight">
                <div className="text-sm font-extrabold text-slate-950 sm:text-base dark:text-white">
                  متجر أورفانتا
                </div>
                <div className="font-num text-[10px] font-semibold tracking-[0.16em] text-slate-500 dark:text-slate-400">
                  ORVANTA STORE
                </div>
              </div>
            </Link>
          </div>

          {/* Search input (desktop) */}
          <div className="relative hidden flex-1 max-w-md md:block">
            <Search
              className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث عن منتج..."
              aria-label="ابحث في المتجر"
              className="h-9 w-full rounded-full border border-slate-300/70 bg-white/80 pr-10 pl-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-white/10 dark:text-white dark:placeholder:text-slate-400"
            />
          </div>

          {/* Actions */}
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link
              href="/"
              className="hidden sm:inline-flex h-9 items-center gap-1.5 rounded-full border border-slate-300/80 bg-white/75 px-3.5 text-xs font-bold text-slate-700 transition hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15"
            >
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              <span>الرئيسية</span>
            </Link>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="فتح سلة التسوق"
              className="glow-cta-light dark:glow-cta-cyan relative inline-flex h-9 items-center gap-2 rounded-full px-4 text-xs font-bold text-white transition hover:brightness-105 cursor-pointer"
            >
              <ShoppingBag className="h-4 w-4" aria-hidden />
              <span>السلة</span>
              <span className="font-num inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white/25 px-1.5 text-[11px] font-extrabold text-white">
                {totalItems}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1320px] px-4 pt-6 pb-20 sm:px-6">
        {/* Hero Banner */}
        <section className="glass-light-card dark:vision-window relative overflow-hidden rounded-[28px] p-6 sm:p-9">
          <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/20 bg-blue-500/10 px-3.5 py-1 text-xs font-bold text-blue-700 dark:border-cyan-400/25 dark:bg-cyan-400/10 dark:text-cyan-200">
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                <span>تشكيلة مختارة بعناية · توصيل لجميع مدن المملكة</span>
              </div>
              <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-slate-950 sm:text-4xl dark:text-white">
                منتجات عملية ومميزة بتوصيل مباشر إلى باب بيتك
              </h1>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
                تجهيزات رمضان والضيافة، مستلزمات الشتاء والكشتات والقهوة المحمولة، وحلول ذكية للبيت
                والسيارة بأسعار شفافة بالريال السعودي وشحن مجاني.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-700 dark:text-slate-200">
              <div className="flex items-center gap-2 rounded-2xl border border-slate-200/80 bg-white/70 px-3.5 py-2.5 dark:border-white/10 dark:bg-white/5">
                <Truck className="h-4 w-4 text-blue-600 dark:text-cyan-400" aria-hidden />
                <span>شحن مجاني للمملكة</span>
              </div>
              <div className="flex items-center gap-2 rounded-2xl border border-slate-200/80 bg-white/70 px-3.5 py-2.5 dark:border-white/10 dark:bg-white/5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
                <span>تأكيد فوري برقم طلب</span>
              </div>
            </div>
          </div>

          {/* Mobile Search */}
          <div className="relative mt-5 md:hidden">
            <Search
              className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث عن منتج..."
              aria-label="ابحث في المتجر"
              className="h-10 w-full rounded-2xl border border-slate-300/70 bg-white/85 pr-10 pl-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-white/10 dark:text-white"
            />
          </div>
        </section>

        {/* Category Tabs */}
        <section className="mt-6" aria-label="أقسام المتجر">
          <div className="flex gap-2.5 overflow-x-auto pb-2">
            <button
              type="button"
              onClick={() => setSelectedCategory("all")}
              className={
                "inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2.5 text-xs font-bold transition sm:text-sm cursor-pointer " +
                (selectedCategory === "all"
                  ? "bg-slate-950 text-white shadow-md dark:bg-white dark:text-slate-950"
                  : "glass-light-card dark:vision-card text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-white/15")
              }
            >
              <span>الكل</span>
              <span className="font-num rounded-full bg-black/10 px-2 py-0.5 text-[11px] dark:bg-white/15">
                {countsByCategory.all ?? 0}
              </span>
            </button>

            {categories.map((cat) => {
              const active = selectedCategory === cat.slug;
              const shortLabel = CATEGORY_SHORT_LABELS[cat.slug] || cat.nameAr;
              return (
                <button
                  key={cat.slug}
                  type="button"
                  onClick={() => setSelectedCategory(cat.slug)}
                  className={
                    "inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2.5 text-xs font-bold transition sm:text-sm cursor-pointer " +
                    (active
                      ? "bg-slate-950 text-white shadow-md dark:bg-white dark:text-slate-950"
                      : "glass-light-card dark:vision-card text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-white/15")
                  }
                >
                  <CategoryIcon icon={cat.icon} className="h-4 w-4" />
                  <span>{shortLabel}</span>
                  <span className="font-num rounded-full bg-black/10 px-2 py-0.5 text-[11px] dark:bg-white/15">
                    {countsByCategory[cat.slug] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          {activeCategoryObj ? (
            <div className="mt-3 rounded-2xl border border-slate-200/80 bg-white/60 px-4 py-3 text-sm dark:border-white/10 dark:bg-white/[0.04]">
              <div className="font-bold text-slate-900 dark:text-white">
                {activeCategoryObj.nameAr}
              </div>
              {activeCategoryObj.descriptionAr ? (
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  {activeCategoryObj.descriptionAr}
                </p>
              ) : null}
            </div>
          ) : null}
        </section>

        {/* Products Grid */}
        <section className="mt-6" aria-label="المنتجات">
          {filteredProducts.length === 0 ? (
            <div className="glass-light-card dark:vision-window flex flex-col items-center justify-center rounded-[28px] px-6 py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-500/10 text-blue-600 dark:bg-cyan-400/15 dark:text-cyan-300">
                <Package className="h-7 w-7" aria-hidden />
              </div>
              <h2 className="mt-4 text-lg font-extrabold text-slate-900 dark:text-white">
                {search.trim()
                  ? "لا توجد نتائج مطابقة لبحثك"
                  : "جاري إضافة منتجات هذا القسم قريباً"}
              </h2>
              <p className="mt-1.5 max-w-md text-sm text-slate-600 dark:text-slate-400">
                {search.trim()
                  ? "جرّب كلمة بحث أخرى أو تصفح جميع أقسام المتجر."
                  : "يعمل فريق المشتريات على تجهيز أفضل المنتجات المختارة لهذا القسم وسيتم عرضها هنا فور اعتمادها."}
              </p>
              {search.trim() || selectedCategory !== "all" ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setSelectedCategory("all");
                  }}
                  className="mt-5 rounded-full bg-slate-950 px-5 py-2 text-xs font-bold text-white dark:bg-white dark:text-slate-950 cursor-pointer"
                >
                  عرض جميع الأقسام
                </button>
              ) : null}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredProducts.map((product) => {
                const inCart = cart.find((c) => c.product.id === product.id);
                const hasDiscount =
                  product.compareAtPriceSar !== null &&
                  product.compareAtPriceSar > product.sellingPriceSar;
                const discountPct = hasDiscount && product.compareAtPriceSar
                  ? Math.round(
                      ((product.compareAtPriceSar - product.sellingPriceSar) /
                        product.compareAtPriceSar) *
                        100
                    )
                  : 0;
                const soldOut = product.availability === "out_of_stock";

                return (
                  <article
                    key={product.id}
                    className="glass-light-card dark:vision-card group flex flex-col overflow-hidden rounded-[24px] transition hover:-translate-y-0.5 hover:shadow-xl"
                  >
                    <button
                      type="button"
                      onClick={() => setActiveProduct(product)}
                      className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100 text-start dark:bg-slate-900 cursor-pointer"
                    >
                      <ProductImage src={product.imageUrl} alt={product.nameAr} />
                      <div className="absolute top-3 right-3 flex flex-wrap gap-1.5">
                        {hasDiscount && discountPct > 0 ? (
                          <span className="font-num rounded-full bg-rose-600 px-2.5 py-1 text-[11px] font-extrabold text-white shadow-sm">
                            -{discountPct}%
                          </span>
                        ) : null}
                        {product.availability !== "in_stock" ? (
                          <span
                            className={
                              "rounded-full px-2.5 py-1 text-[11px] font-bold shadow-sm " +
                              (soldOut
                                ? "bg-slate-900/85 text-white"
                                : "bg-amber-500 text-slate-950")
                            }
                          >
                            {AVAILABILITY_LABELS[product.availability]}
                          </span>
                        ) : null}
                      </div>
                    </button>

                    <div className="flex flex-1 flex-col p-5">
                      <div className="text-[11px] font-bold text-blue-600 dark:text-cyan-300">
                        {CATEGORY_SHORT_LABELS[product.categorySlug] || product.categorySlug}
                      </div>

                      <h2 className="mt-1.5 text-base font-extrabold leading-snug text-slate-950 dark:text-white">
                        <button
                          type="button"
                          onClick={() => setActiveProduct(product)}
                          className="text-start hover:underline cursor-pointer"
                        >
                          {product.nameAr}
                        </button>
                      </h2>

                      {product.shortDescriptionAr || product.descriptionAr ? (
                        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                          {product.shortDescriptionAr || product.descriptionAr}
                        </p>
                      ) : null}

                      <div className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        <Truck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden />
                        <span>
                          التوصيل خلال {product.deliveryDaysMin}–{product.deliveryDaysMax} أيام
                        </span>
                      </div>

                      <div className="mt-auto flex items-end justify-between gap-3 pt-4">
                        <div>
                          <div className="font-num text-xl font-extrabold text-slate-950 dark:text-white">
                            {product.sellingPriceSar.toFixed(0)}{" "}
                            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                              ر.س
                            </span>
                          </div>
                          {hasDiscount && product.compareAtPriceSar ? (
                            <div className="font-num text-xs text-slate-400 line-through">
                              {product.compareAtPriceSar.toFixed(0)} ر.س
                            </div>
                          ) : null}
                        </div>

                        {inCart ? (
                          <div className="flex items-center gap-1.5 rounded-full border border-slate-300/80 bg-white/90 p-1 dark:border-white/15 dark:bg-white/10">
                            <button
                              type="button"
                              onClick={() => updateQty(product.id, -1)}
                              aria-label="تقليل الكمية"
                              className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-white/10 dark:text-white cursor-pointer"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="font-num min-w-6 text-center text-xs font-extrabold">
                              {inCart.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateQty(product.id, 1)}
                              aria-label="زيادة الكمية"
                              className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-950 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-950 cursor-pointer"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={soldOut}
                            onClick={() => addToCart(product)}
                            className={
                              "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition cursor-pointer " +
                              (soldOut
                                ? "cursor-not-allowed bg-slate-200 text-slate-400 dark:bg-white/10 dark:text-slate-500"
                                : justAddedId === product.id
                                  ? "bg-emerald-600 text-white"
                                  : "bg-slate-950 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200")
                            }
                          >
                            <ShoppingBag className="h-3.5 w-3.5" aria-hidden />
                            <span>
                              {soldOut
                                ? "نفدت الكمية"
                                : justAddedId === product.id
                                  ? "تمت الإضافة"
                                  : "أضف للسلة"}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* Product Detail Modal */}
      {activeProduct ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={activeProduct.nameAr}
          onClick={() => setActiveProduct(null)}
        >
          <div
            className="glass-light-card dark:vision-window max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[28px] p-5 sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-blue-600 dark:text-cyan-300">
                  {CATEGORY_SHORT_LABELS[activeProduct.categorySlug] || activeProduct.categorySlug}
                </div>
                <h2 className="mt-1 text-lg font-extrabold text-slate-950 dark:text-white">
                  {activeProduct.nameAr}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveProduct(null)}
                aria-label="إغلاق"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-200/80 text-slate-700 dark:bg-white/10 dark:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 aspect-[4/3] w-full overflow-hidden rounded-2xl bg-slate-100 dark:bg-slate-900">
              <ProductImage src={activeProduct.imageUrl} alt={activeProduct.nameAr} />
            </div>

            <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              {activeProduct.descriptionAr || activeProduct.shortDescriptionAr}
            </p>

            <div className="mt-4 flex items-center justify-between rounded-2xl border border-slate-200/80 bg-white/70 p-3.5 dark:border-white/10 dark:bg-white/5">
              <div>
                <div className="font-num text-2xl font-extrabold text-slate-950 dark:text-white">
                  {activeProduct.sellingPriceSar.toFixed(0)} <span className="text-xs">ر.س</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  التوصيل خلال {activeProduct.deliveryDaysMin}–{activeProduct.deliveryDaysMax} أيام ·
                  شحن مجاني
                </div>
              </div>
              <button
                type="button"
                disabled={activeProduct.availability === "out_of_stock"}
                onClick={() => {
                  addToCart(activeProduct);
                  setActiveProduct(null);
                  setDrawerOpen(true);
                }}
                className="glow-cta-light dark:glow-cta-cyan inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>أضف للسلة</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Slide-over Cart & Checkout Drawer */}
      {drawerOpen ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="سلة التسوق وإتمام الطلب"
          onClick={() => setDrawerOpen(false)}
        >
          <aside
            className="flex h-full w-full max-w-md flex-col bg-[#f5f8fc] shadow-2xl dark:bg-[#0c111b]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/10">
              <div className="flex items-center gap-2">
                <ShoppingBag className="h-5 w-5 text-blue-600 dark:text-cyan-400" />
                <h2 className="text-base font-extrabold text-slate-950 dark:text-white">
                  سلة التسوق ({totalItems})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="إغلاق السلة"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-200/80 text-slate-700 dark:bg-white/10 dark:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {confirmation ? (
                <div className="rounded-3xl border border-emerald-500/30 bg-emerald-500/10 p-6 text-center">
                  <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600 dark:text-emerald-400" />
                  <h3 className="mt-3 text-lg font-extrabold text-slate-950 dark:text-white">
                    تم استلام طلبك بنجاح!
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300">
                    شكراً لك يا {confirmation.customerName}. رقم طلبك هو:
                  </p>
                  <div className="font-num mt-3 inline-block rounded-2xl bg-slate-950 px-5 py-2.5 text-lg font-extrabold tracking-wider text-white dark:bg-white dark:text-slate-950">
                    {confirmation.orderNumber}
                  </div>
                  <div className="mt-3 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    الإجمالي: {confirmation.totalSar.toFixed(2)} ر.س · عدد القطع:{" "}
                    {confirmation.itemCount}
                  </div>
                  <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                    سيتواصل معك فريق أورفانتا قريباً لتأكيد الطلب وترتيب التوصيل.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmation(null);
                      setDrawerOpen(false);
                    }}
                    className="mt-5 rounded-full bg-slate-950 px-5 py-2.5 text-xs font-bold text-white dark:bg-white dark:text-slate-950 cursor-pointer"
                  >
                    العودة للمتجر
                  </button>
                </div>
              ) : cart.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <ShoppingBag className="h-12 w-12 text-slate-300 dark:text-slate-600" />
                  <p className="mt-3 text-sm font-bold text-slate-700 dark:text-slate-300">
                    سلة التسوق فارغة حالياً
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    أضف المنتجات التي تناسبك ثم أتمم الطلب بخطوة واحدة.
                  </p>
                </div>
              ) : (
                <>
                  <ul className="space-y-3">
                    {cart.map(({ product, quantity }) => (
                      <li
                        key={product.id}
                        className="flex items-center gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 dark:border-white/10 dark:bg-white/[0.04]"
                      >
                        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-900">
                          <ProductImage src={product.imageUrl} alt={product.nameAr} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-extrabold text-slate-900 dark:text-white">
                            {product.nameAr}
                          </div>
                          <div className="font-num mt-0.5 text-xs font-bold text-blue-600 dark:text-cyan-300">
                            {round2(product.sellingPriceSar * quantity).toFixed(2)} ر.س
                          </div>
                          <div className="mt-2 flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => updateQty(product.id, -1)}
                              aria-label="تقليل الكمية"
                              className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-white cursor-pointer"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="font-num text-xs font-bold">{quantity}</span>
                            <button
                              type="button"
                              onClick={() => updateQty(product.id, 1)}
                              aria-label="زيادة الكمية"
                              className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-white cursor-pointer"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeItem(product.id)}
                              aria-label="حذف المنتج"
                              className="mr-auto text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>

                  {/* Totals */}
                  <div className="mt-4 rounded-2xl border border-slate-200/80 bg-white p-4 text-sm dark:border-white/10 dark:bg-white/[0.04]">
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                      <span>المجموع الفرعي</span>
                      <span className="font-num font-bold">{subtotalSar.toFixed(2)} ر.س</span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-xs text-emerald-600 dark:text-emerald-400">
                      <span>الشحن</span>
                      <span className="font-bold">مجاني</span>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between border-t border-slate-200/80 pt-2.5 text-base font-extrabold text-slate-950 dark:border-white/10 dark:text-white">
                      <span>الإجمالي</span>
                      <span className="font-num">{subtotalSar.toFixed(2)} ر.س</span>
                    </div>
                  </div>

                  {/* Checkout Form */}
                  <form onSubmit={handleCheckout} className="mt-5 space-y-3">
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                      بيانات التوصيل وإتمام الطلب
                    </h3>

                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                        الاسم الكامل *
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="مثال: محمد العتيبي"
                        className="h-10 w-full rounded-xl border border-slate-300/80 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-white/10 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                        رقم الجوال *
                      </label>
                      <input
                        type="tel"
                        required
                        dir="ltr"
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                        placeholder="05XXXXXXXX"
                        className="font-num h-10 w-full rounded-xl border border-slate-300/80 bg-white px-3 text-right text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-white/10 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                        المدينة *
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        value={customerCity}
                        onChange={(e) => setCustomerCity(e.target.value)}
                        placeholder="الرياض، جدة، الدمام..."
                        className="h-10 w-full rounded-xl border border-slate-300/80 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-white/10 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                        العنوان (الحي والشارع)
                      </label>
                      <input
                        type="text"
                        value={customerAddress}
                        onChange={(e) => setCustomerAddress(e.target.value)}
                        placeholder="الحي، الشارع، رقم المبنى"
                        className="h-10 w-full rounded-xl border border-slate-300/80 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-white/10 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                        ملاحظات إضافية (اختياري)
                      </label>
                      <textarea
                        rows={2}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="أي تفاصيل تساعدنا في التوصيل..."
                        className="w-full rounded-xl border border-slate-300/80 bg-white p-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-white/10 dark:text-white"
                      />
                    </div>

                    {checkoutError ? (
                      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-700 dark:text-rose-300">
                        {checkoutError}
                      </div>
                    ) : null}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="glow-cta-light dark:glow-cta-cyan w-full rounded-2xl py-3 text-sm font-extrabold text-white transition hover:brightness-105 disabled:opacity-60 cursor-pointer"
                    >
                      {submitting
                        ? "جاري تسجيل الطلب..."
                        : `تأكيد الطلب — ${subtotalSar.toFixed(2)} ر.س`}
                    </button>
                  </form>
                </>
              )}
            </div>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
