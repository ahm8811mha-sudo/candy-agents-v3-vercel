"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  Gift,
  Headphones,
  Minus,
  PackageCheck,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import {
  DEFAULT_STORE_CATEGORIES,
  round2,
  type PublicStoreProduct,
  type StoreCategory,
} from "@/lib/store/store";
import "./storefront.css";

const STORE_NAME = "موسم";
const STORE_TAGLINE = "مختارات الموسم";
const CART_STORAGE_KEY = "orvanta_store_cart_v1";

const CATEGORY_LABELS: Record<string, string> = {
  ramadan: "تجهيزات رمضان",
  "winter-coffee": "الشتاء والكشتات",
  "home-car": "البيت والسيارة",
};

type SortKey = "featured" | "price_asc" | "price_desc" | "bundles";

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

function isBundle(p: PublicStoreProduct): boolean {
  return /^B\d/i.test(p.sku) || p.nameAr.trim().startsWith("باقة");
}

function categoryLabel(slug: string, categories: StoreCategory[]): string {
  return CATEGORY_LABELS[slug] || categories.find((c) => c.slug === slug)?.nameAr || "";
}

function formatPrice(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function discountPct(p: PublicStoreProduct): number | null {
  if (!p.compareAtPriceSar || p.compareAtPriceSar <= p.sellingPriceSar) return null;
  return Math.round(((p.compareAtPriceSar - p.sellingPriceSar) / p.compareAtPriceSar) * 100);
}

function Price({ value, className = "" }: { value: number; className?: string }) {
  return (
    <span className={"inline-flex items-baseline gap-1 " + className}>
      <span className="mz-num font-extrabold">{formatPrice(value)}</span>
      <span className="text-[0.72em] font-bold text-[#6f6a62]">ر.س</span>
    </span>
  );
}

function ProductImage({
  src,
  alt,
  className = "",
  eager = false,
}: {
  src: string;
  alt: string;
  className?: string;
  eager?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#f3efe8] text-[#b57b3a]">
        <ShoppingBag className="h-8 w-8 opacity-60" aria-hidden />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      onError={() => setFailed(true)}
      className={"h-full w-full object-cover " + className}
    />
  );
}

function StoreMark() {
  return (
    <span
      aria-hidden
      className="flex h-9 w-9 items-center justify-center rounded-full bg-[#161513] text-[#f4e3c8] sm:h-10 sm:w-10"
    >
      <svg viewBox="0 0 32 32" className="h-5 w-5" fill="none">
        <path d="M16 4c5.5 3.2 8.5 7.6 8.5 12.2 0 5.1-3.8 9.3-8.5 11.8-4.7-2.5-8.5-6.7-8.5-11.8C7.5 11.6 10.5 7.2 16 4Z" stroke="currentColor" strokeWidth="1.6" />
        <path d="M16 9.5v14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M16 15.5c-2.2-.4-3.6-1.8-4.2-3.6M16 19c2.2-.4 3.6-1.8 4.2-3.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function QtyStepper({
  value,
  onDec,
  onInc,
  size = "md",
}: {
  value: number;
  onDec: () => void;
  onInc: () => void;
  size?: "sm" | "md";
}) {
  const btn =
    size === "sm"
      ? "h-8 w-8"
      : "h-11 w-11";
  return (
    <div className="inline-flex items-center rounded-full border border-[#eae6df] bg-white">
      <button
        type="button"
        onClick={onDec}
        aria-label="إنقاص الكمية"
        className={btn + " flex items-center justify-center rounded-full text-[#161513] active:bg-[#f3efe8]"}
      >
        <Minus className="h-4 w-4" aria-hidden />
      </button>
      <span className={"mz-num min-w-7 text-center font-extrabold " + (size === "sm" ? "text-sm" : "text-base")}>
        {value}
      </span>
      <button
        type="button"
        onClick={onInc}
        aria-label="زيادة الكمية"
        disabled={value >= 20}
        className={btn + " flex items-center justify-center rounded-full text-[#161513] active:bg-[#f3efe8] disabled:opacity-40"}
      >
        <Plus className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

function useLockBody(locked: boolean) {
  useEffect(() => {
    if (!locked) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [locked]);
}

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
  const [searchOpen, setSearchOpen] = useState(false);
  const [sort, setSort] = useState<SortKey>("featured");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartReady, setCartReady] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [checkoutStep, setCheckoutStep] = useState(false);
  const [activeProduct, setActiveProduct] = useState<PublicStoreProduct | null>(null);
  const [detailQty, setDetailQty] = useState(1);
  const [detailImage, setDetailImage] = useState(0);
  const [justAddedId, setJustAddedId] = useState<string | null>(null);

  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerCity, setCustomerCity] = useState("الرياض");
  const [customerAddress, setCustomerAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<OrderConfirmation | null>(null);

  const searchRef = useRef<HTMLInputElement | null>(null);

  // Force a bright light theme on the storefront regardless of corporate theme preference.
  useEffect(() => {
    const el = document.documentElement;
    const prevTheme = el.getAttribute("data-theme");
    const hadDark = el.classList.contains("dark");
    const prevScheme = el.style.colorScheme;
    const apply = () => {
      if (el.getAttribute("data-theme") !== "light") el.setAttribute("data-theme", "light");
      if (el.classList.contains("dark")) el.classList.remove("dark");
      el.style.colorScheme = "light";
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(el, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => {
      observer.disconnect();
      if (prevTheme) el.setAttribute("data-theme", prevTheme);
      if (hadDark) el.classList.add("dark");
      el.style.colorScheme = prevScheme;
    };
  }, []);

  // Hydrate fresh catalog client-side
  useEffect(() => {
    let active = true;
    fetch("/api/store/products", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.ok) return;
        if (Array.isArray(data.categories) && data.categories.length > 0) setCategories(data.categories);
        if (Array.isArray(data.products)) setProducts(data.products);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Restore saved cart (once catalog is available)
  useEffect(() => {
    if (cartReady || products.length === 0) return;
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      const parsed = saved ? (JSON.parse(saved) as Array<{ id: string; qty: number }>) : [];
      if (Array.isArray(parsed)) {
        const byId = new Map(products.map((p) => [p.id, p]));
        const restored: CartItem[] = [];
        for (const item of parsed) {
          const prod = byId.get(item.id);
          if (prod && item.qty >= 1 && prod.availability !== "out_of_stock") {
            restored.push({ product: prod, quantity: Math.min(20, Math.trunc(item.qty)) });
          }
        }
        if (restored.length > 0) setCart(restored);
      }
    } catch {
      // ignore storage errors
    }
    setCartReady(true);
  }, [products, cartReady]);

  useEffect(() => {
    if (!cartReady) return;
    try {
      localStorage.setItem(
        CART_STORAGE_KEY,
        JSON.stringify(cart.map((c) => ({ id: c.product.id, qty: c.quantity })))
      );
    } catch {
      // ignore storage errors
    }
  }, [cart, cartReady]);

  useEffect(() => {
    if (!activeProduct) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveProduct(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeProduct]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  useLockBody(Boolean(activeProduct) || drawerOpen);

  const bundles = useMemo(() => products.filter(isBundle), [products]);

  const countsByCategory = useMemo(() => {
    const counts: Record<string, number> = { all: products.length };
    for (const c of categories) counts[c.slug] = 0;
    for (const p of products) counts[p.categorySlug] = (counts[p.categorySlug] || 0) + 1;
    return counts;
  }, [categories, products]);

  const visibleProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = products.filter((p) => {
      if (selectedCategory !== "all" && p.categorySlug !== selectedCategory) return false;
      if (sort === "bundles" && !isBundle(p)) return false;
      if (!q) return true;
      return (
        p.nameAr.toLowerCase().includes(q) ||
        p.shortDescriptionAr.toLowerCase().includes(q) ||
        p.descriptionAr.toLowerCase().includes(q)
      );
    });
    if (sort === "price_asc") list = [...list].sort((a, b) => a.sellingPriceSar - b.sellingPriceSar);
    else if (sort === "price_desc") list = [...list].sort((a, b) => b.sellingPriceSar - a.sellingPriceSar);
    else list = [...list].sort((a, b) => a.sortOrder - b.sortOrder);
    return list;
  }, [products, selectedCategory, search, sort]);

  const totalItems = useMemo(() => cart.reduce((acc, i) => acc + i.quantity, 0), [cart]);
  const subtotalSar = useMemo(
    () => round2(cart.reduce((acc, i) => acc + i.product.sellingPriceSar * i.quantity, 0)),
    [cart]
  );

  const flashAdded = useCallback((id: string) => {
    setJustAddedId(id);
    window.setTimeout(() => setJustAddedId((cur) => (cur === id ? null : cur)), 1400);
  }, []);

  const addToCart = useCallback(
    (product: PublicStoreProduct, qty = 1) => {
      if (product.availability === "out_of_stock") return;
      setConfirmation(null);
      setCart((prev) => {
        const idx = prev.findIndex((i) => i.product.id === product.id);
        if (idx === -1) return [...prev, { product, quantity: Math.min(20, qty) }];
        return prev.map((i, k) => (k === idx ? { ...i, quantity: Math.min(20, i.quantity + qty) } : i));
      });
      flashAdded(product.id);
    },
    [flashAdded]
  );

  function updateQty(productId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((i) => (i.product.id === productId ? { ...i, quantity: Math.min(20, i.quantity + delta) } : i))
        .filter((i) => i.quantity > 0)
    );
  }

  function removeItem(productId: string) {
    setCart((prev) => prev.filter((i) => i.product.id !== productId));
  }

  function openDetail(p: PublicStoreProduct) {
    setActiveProduct(p);
    setDetailQty(1);
    setDetailImage(0);
  }

  function openCart() {
    setDrawerOpen(true);
    if (cart.length === 0) setCheckoutStep(false);
  }

  function scrollTo(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function chooseCategory(slug: string) {
    setSelectedCategory(slug);
    setSort((s) => (s === "bundles" ? "featured" : s));
    window.setTimeout(() => scrollTo("catalog"), 30);
  }

  function toggleSearch() {
    setSearchOpen((o) => {
      const next = !o;
      if (next) window.setTimeout(() => searchRef.current?.focus(), 50);
      return next;
    });
  }

  async function handleCheckout(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (cart.length === 0 || submitting) return;
    setCheckoutError(null);
    if (customerName.trim().length < 2) {
      setCheckoutError("يرجى إدخال الاسم الكامل.");
      return;
    }
    if (!/^(?:\+?966|00966|0)?5\d{8}$/.test(customerPhone.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[\s-]/g, ""))) {
      setCheckoutError("يرجى إدخال رقم جوال سعودي صحيح (05XXXXXXXX).");
      return;
    }
    if (customerCity.trim().length < 2) {
      setCheckoutError("يرجى إدخال المدينة.");
      return;
    }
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
          items: cart.map((c) => ({ productId: c.product.id, sku: c.product.sku, quantity: c.quantity })),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setCheckoutError(data?.error || "تعذر إتمام الطلب، يرجى التحقق من البيانات.");
        return;
      }
      setConfirmation({
        orderNumber: String(data.orderNumber || ""),
        totalSar: Number(data.totalSar ?? subtotalSar),
        itemCount: Number(data.itemCount || totalItems),
        customerName: customerName.trim(),
      });
      setCart([]);
      setCustomerAddress("");
      setNotes("");
      setCheckoutStep(false);
    } catch {
      setCheckoutError("تعذر الاتصال بالخادم. يرجى المحاولة مجدداً.");
    } finally {
      setSubmitting(false);
    }
  }

  const heroImages = useMemo(() => {
    const pick = (sku: string) => products.find((p) => p.sku === sku)?.imageUrl;
    return {
      main: pick("ramadan-04") || "/store-images/ramadan-04.jpg",
      side1: pick("ramadan-01") || "/store-images/ramadan-01.jpg",
      side2: pick("winter_camping-01") || "/store-images/winter_camping-01.jpg",
    };
  }, [products]);

  const navCats = categories.filter((c) => (countsByCategory[c.slug] ?? 0) >= 0);

  return (
    <div dir="rtl" lang="ar" className="mz-store relative min-h-screen w-full overflow-x-clip">
      {/* Announcement bar */}
      <div className="bg-[#161513] text-[#f6efe4]">
        <div className="mx-auto flex max-w-7xl items-center justify-center gap-3 px-4 py-2 text-center text-[11px] font-semibold tracking-wide sm:gap-6 sm:text-xs">
          <span>توصيل سريع لجميع مناطق المملكة</span>
          <span className="text-[#b57b3a]">•</span>
          <span>باقات توفير مختارة</span>
          <span className="hidden text-[#b57b3a] sm:inline">•</span>
          <span className="hidden sm:inline">دفع آمن</span>
        </div>
      </div>

      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-[#eae6df] bg-[#faf8f5]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <a href="#top" className="flex items-center gap-2.5" aria-label={STORE_NAME}>
            <StoreMark />
            <span className="leading-none">
              <span className="mz-display block text-[26px] font-bold leading-none text-[#161513] sm:text-[30px]">
                {STORE_NAME}
              </span>
              <span className="mt-1 block text-[10px] font-semibold tracking-[0.18em] text-[#b57b3a]">
                {STORE_TAGLINE}
              </span>
            </span>
          </a>

          <nav className="hidden items-center gap-7 text-sm font-bold text-[#3b3833] lg:flex" aria-label="أقسام المتجر">
            <button type="button" onClick={() => chooseCategory("all")} className="hover:text-[#b57b3a]">
              الكل
            </button>
            {navCats.map((c) => (
              <button key={c.slug} type="button" onClick={() => chooseCategory(c.slug)} className="hover:text-[#b57b3a]">
                {categoryLabel(c.slug, categories)}
              </button>
            ))}
            <button type="button" onClick={() => scrollTo("bundles")} className="text-[#b57b3a] hover:text-[#94622a]">
              باقات التوفير
            </button>
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={toggleSearch}
              aria-label="البحث"
              aria-expanded={searchOpen}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-[#eae6df] bg-white text-[#161513] active:bg-[#f3efe8]"
            >
              {searchOpen ? <X className="h-[18px] w-[18px]" aria-hidden /> : <Search className="h-[18px] w-[18px]" aria-hidden />}
            </button>
            <button
              type="button"
              onClick={openCart}
              aria-label={"سلة التسوق، " + totalItems + " منتج"}
              className="relative flex h-10 items-center gap-2 rounded-full bg-[#161513] px-3.5 text-white active:opacity-90 sm:px-4"
            >
              <ShoppingBag className="h-[18px] w-[18px]" aria-hidden />
              <span className="hidden text-sm font-bold sm:inline">السلة</span>
              {totalItems > 0 ? (
                <span className="mz-num absolute -top-1.5 -left-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#b57b3a] px-1 text-[11px] font-extrabold text-white ring-2 ring-[#faf8f5]">
                  {totalItems}
                </span>
              ) : null}
            </button>
          </div>
        </div>

        {searchOpen ? (
          <div className="mz-anim-fade border-t border-[#eae6df] bg-[#faf8f5]">
            <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
              <label className="relative block">
                <span className="sr-only">ابحث في المنتجات</span>
                <Search className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6f6a62]" aria-hidden />
                <input
                  ref={searchRef}
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") scrollTo("catalog");
                  }}
                  placeholder="ابحث عن منتج أو باقة..."
                  className="h-12 w-full rounded-full border border-[#eae6df] pr-11 pl-4 text-base outline-none focus:border-[#b57b3a]"
                />
              </label>
            </div>
          </div>
        ) : null}

        {/* Mobile category strip */}
        <div className="border-t border-[#eae6df] lg:hidden">
          <div className="mz-noscroll flex gap-2 overflow-x-auto px-4 py-2.5">
            <NavChip active={selectedCategory === "all"} onClick={() => chooseCategory("all")}>
              الكل
            </NavChip>
            {navCats.map((c) => (
              <NavChip key={c.slug} active={selectedCategory === c.slug} onClick={() => chooseCategory(c.slug)}>
                {categoryLabel(c.slug, categories)}
              </NavChip>
            ))}
            <NavChip active={false} onClick={() => scrollTo("bundles")} accent>
              باقات التوفير
            </NavChip>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero */}
        <section className="mx-auto max-w-7xl px-4 pb-6 pt-6 sm:px-6 sm:pt-10 lg:pb-12">
          <div className="grid items-center gap-6 lg:grid-cols-[1.05fr_1fr] lg:gap-12">
            <div className="order-2 lg:order-1">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e3d3bc] bg-[#f6efe4] px-3 py-1 text-[11px] font-bold text-[#94622a]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                تشكيلة الموسم الجديدة
              </span>
              <h1 className="mz-display mt-4 text-[34px] font-bold leading-[1.25] text-[#161513] sm:text-5xl lg:text-[58px]">
                مختارات أنيقة
                <br />
                <span className="text-[#b57b3a]">لكل موسم ولكل بيت</span>
              </h1>
              <p className="mt-4 max-w-xl text-[15px] leading-7 text-[#5d5850] sm:text-lg sm:leading-8">
                تجهيزات رمضان والضيافة، مستلزمات الشتاء والكشتات والقهوة، وحلول عملية للبيت والسيارة — منتقاة بعناية وبأسعار باقات موفّرة.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => scrollTo("catalog")}
                  className="inline-flex h-12 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[#161513] px-4 text-sm font-extrabold text-white transition hover:bg-[#2a2825] sm:flex-none sm:px-8 sm:text-base"
                >
                  تصفح المختارات
                  <ArrowLeft className="h-4 w-4" aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => scrollTo("bundles")}
                  className="inline-flex h-12 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-[#161513] bg-white px-4 text-sm font-extrabold text-[#161513] transition hover:bg-[#f3efe8] sm:flex-none sm:px-8 sm:text-base"
                >
                  <Gift className="h-4 w-4 text-[#b57b3a]" aria-hidden />
                  باقات التوفير
                </button>
              </div>
            </div>

            <div className="order-1 lg:order-2">
              <div className="grid grid-cols-[1.6fr_1fr] gap-2.5 sm:gap-4">
                <div className="relative aspect-[4/5] overflow-hidden rounded-[22px] border border-[#eae6df] bg-white sm:rounded-[28px]">
                  <ProductImage src={heroImages.main} alt="فوانيس رمضان" eager className="object-contain p-2" />
                  <div className="absolute bottom-3 right-3 rounded-full bg-white/95 px-3 py-1.5 text-[11px] font-extrabold text-[#161513] shadow-sm">
                    رمضان والضيافة
                  </div>
                </div>
                <div className="grid grid-rows-2 gap-2.5 sm:gap-4">
                  <div className="relative overflow-hidden rounded-[18px] border border-[#eae6df] bg-white sm:rounded-[24px]">
                    <ProductImage src={heroImages.side1} alt="صواني ضيافة" eager className="object-contain p-1.5" />
                  </div>
                  <div className="relative overflow-hidden rounded-[18px] border border-[#eae6df] bg-[#f3efe8] sm:rounded-[24px]">
                    <ProductImage src={heroImages.side2} alt="قهوة الكشتات" eager className="object-contain p-1.5" />
                    <div className="absolute bottom-2 right-2 rounded-full bg-[#161513] px-2.5 py-1 text-[10px] font-extrabold text-white">
                      الكشتات والقهوة
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Trust strip */}
        <section aria-label="مزايا المتجر" className="border-y border-[#eae6df] bg-white">
          <div className="mx-auto grid max-w-7xl grid-cols-2 gap-px px-4 sm:px-6 md:grid-cols-4">
            {[
              { icon: <Truck className="h-5 w-5" aria-hidden />, t: "توصيل لجميع المدن", s: "لكل مناطق المملكة" },
              { icon: <PackageCheck className="h-5 w-5" aria-hidden />, t: "منتجات منتقاة", s: "مختارة بعناية" },
              { icon: <Gift className="h-5 w-5" aria-hidden />, t: "باقات توفير", s: "وفّر أكثر مع الباقات" },
              { icon: <Headphones className="h-5 w-5" aria-hidden />, t: "خدمة عملاء سريعة", s: "نتابع طلبك حتى الاستلام" },
            ].map((it) => (
              <div key={it.t} className="flex items-center gap-3 py-4 md:justify-center md:py-5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f6efe4] text-[#b57b3a]">
                  {it.icon}
                </span>
                <span className="leading-tight">
                  <span className="block text-[13px] font-extrabold text-[#161513] sm:text-sm">{it.t}</span>
                  <span className="block text-[11px] text-[#6f6a62]">{it.s}</span>
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Bundles */}
        {bundles.length > 0 ? (
          <section id="bundles" className="scroll-mt-32 py-10 sm:py-14">
            <div className="mx-auto max-w-7xl px-4 sm:px-6">
              <SectionHeading
                eyebrow="وفّر أكثر"
                title="باقات التوفير"
                sub="مجموعات مختارة بسعر أقل من شراء القطع منفردة."
              />
            </div>
            <div className="mz-noscroll mt-6 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 sm:gap-5 sm:px-6 lg:mx-auto lg:grid lg:max-w-7xl lg:grid-cols-4 lg:overflow-visible">
              {bundles.map((b) => {
                const pct = discountPct(b);
                const saving =
                  b.compareAtPriceSar && b.compareAtPriceSar > b.sellingPriceSar
                    ? round2(b.compareAtPriceSar - b.sellingPriceSar)
                    : null;
                const added = justAddedId === b.id;
                return (
                  <article
                    key={b.id}
                    className="flex w-[78vw] max-w-[320px] shrink-0 snap-start flex-col overflow-hidden rounded-[22px] border border-[#e3d3bc] bg-white shadow-[0_1px_0_rgba(22,21,19,0.02)] sm:w-[300px] lg:w-auto lg:max-w-none"
                  >
                    <button
                      type="button"
                      onClick={() => openDetail(b)}
                      className="relative block aspect-[5/4] w-full overflow-hidden bg-[#f8f5f0] text-right"
                      aria-label={"عرض تفاصيل " + b.nameAr}
                    >
                      <ProductImage src={b.imageUrl} alt={b.nameAr} className="object-contain p-3 transition duration-500 hover:scale-[1.04]" />
                      <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-[#b57b3a] px-2.5 py-1 text-[11px] font-extrabold text-white">
                        <Gift className="h-3 w-3" aria-hidden />
                        باقة
                      </span>
                      {pct ? (
                        <span className="absolute left-3 top-3 rounded-full bg-[#161513] px-2.5 py-1 text-[11px] font-extrabold text-white">
                          خصم <span className="mz-num">{pct}%</span>
                        </span>
                      ) : null}
                    </button>
                    <div className="flex flex-1 flex-col p-4">
                      <button type="button" onClick={() => openDetail(b)} className="text-right">
                        <h3 className="mz-clamp-2 min-h-[2.9em] text-[15px] font-extrabold leading-[1.45] text-[#161513]">
                          {b.nameAr}
                        </h3>
                      </button>
                      <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <Price value={b.sellingPriceSar} className="text-xl text-[#161513]" />
                        {b.compareAtPriceSar && b.compareAtPriceSar > b.sellingPriceSar ? (
                          <span className="mz-num text-sm text-[#9a948a] line-through">{formatPrice(b.compareAtPriceSar)}</span>
                        ) : null}
                        {saving ? (
                          <span className="rounded-full bg-[#f6efe4] px-2 py-0.5 text-[11px] font-bold text-[#94622a]">
                            توفّر <span className="mz-num">{formatPrice(saving)}</span> ر.س
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => addToCart(b)}
                        disabled={b.availability === "out_of_stock"}
                        className={
                          "mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-extrabold transition disabled:opacity-50 " +
                          (added ? "bg-[#2f6b45] text-white" : "bg-[#161513] text-white hover:bg-[#2a2825]")
                        }
                      >
                        {added ? <Check className="h-4 w-4" aria-hidden /> : <ShoppingBag className="h-4 w-4" aria-hidden />}
                        {added ? "تمت الإضافة" : "أضف للسلة"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Catalog */}
        <section id="catalog" className="scroll-mt-28 bg-white/60 py-10 sm:py-14">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <SectionHeading eyebrow="المتجر" title="كل المختارات" sub="تصفّح المنتجات حسب القسم أو ابحث عمّا يناسبك." />

            <div className="sticky top-[112px] z-30 -mx-4 mt-6 border-y border-[#eae6df] bg-[#faf8f5]/95 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:top-[65px]">
              <div className="mz-noscroll flex gap-2 overflow-x-auto">
                <FilterPill
                  active={selectedCategory === "all"}
                  count={countsByCategory.all}
                  onClick={() => setSelectedCategory("all")}
                >
                  الكل
                </FilterPill>
                {navCats.map((c) => (
                  <FilterPill
                    key={c.slug}
                    active={selectedCategory === c.slug}
                    count={countsByCategory[c.slug] || 0}
                    onClick={() => setSelectedCategory(c.slug)}
                  >
                    {categoryLabel(c.slug, categories)}
                  </FilterPill>
                ))}
              </div>
              <div className="mt-2.5 flex items-center gap-2">
                <label className="relative block flex-1">
                  <span className="sr-only">بحث</span>
                  <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6f6a62]" aria-hidden />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="ابحث في المنتجات..."
                    className="h-11 w-full rounded-full border border-[#eae6df] pr-10 pl-3 text-sm outline-none focus:border-[#b57b3a]"
                  />
                </label>
                <label className="relative shrink-0">
                  <span className="sr-only">الترتيب</span>
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value as SortKey)}
                    className="h-11 appearance-none rounded-full border border-[#eae6df] pr-4 pl-8 text-sm font-bold outline-none focus:border-[#b57b3a]"
                  >
                    <option value="featured">المميزة</option>
                    <option value="price_asc">الأقل سعراً</option>
                    <option value="price_desc">الأعلى سعراً</option>
                    <option value="bundles">الباقات فقط</option>
                  </select>
                  <ChevronLeft className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 -rotate-90 text-[#6f6a62]" aria-hidden />
                </label>
              </div>
            </div>

            <p className="mt-4 text-xs font-semibold text-[#6f6a62]">
              عرض <span className="mz-num">{visibleProducts.length}</span> من <span className="mz-num">{products.length}</span> منتج
            </p>

            {visibleProducts.length === 0 ? (
              <div className="mt-6 rounded-[22px] border border-dashed border-[#d9d3c8] bg-white p-10 text-center">
                <p className="text-base font-extrabold">لا توجد منتجات مطابقة</p>
                <p className="mt-1 text-sm text-[#6f6a62]">جرّب كلمة بحث أخرى أو اختر قسماً مختلفاً.</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setSelectedCategory("all");
                    setSort("featured");
                  }}
                  className="mt-4 inline-flex h-10 items-center rounded-full bg-[#161513] px-5 text-sm font-bold text-white"
                >
                  عرض كل المنتجات
                </button>
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-3 lg:grid-cols-4">
                {visibleProducts.map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    category={categoryLabel(p.categorySlug, categories)}
                    added={justAddedId === p.id}
                    onOpen={() => openDetail(p)}
                    onAdd={() => addToCart(p)}
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[#eae6df] bg-[#161513] text-[#f6efe4]">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-3">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-full border border-[#b57b3a]/60 text-[#e6c79c]">
                <svg viewBox="0 0 32 32" className="h-5 w-5" fill="none" aria-hidden>
                  <path d="M16 4c5.5 3.2 8.5 7.6 8.5 12.2 0 5.1-3.8 9.3-8.5 11.8-4.7-2.5-8.5-6.7-8.5-11.8C7.5 11.6 10.5 7.2 16 4Z" stroke="currentColor" strokeWidth="1.6" />
                  <path d="M16 9.5v14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
              </span>
              <span>
                <span className="mz-display block text-2xl font-bold leading-none">{STORE_NAME}</span>
                <span className="mt-1 block text-[10px] font-semibold tracking-[0.18em] text-[#c9a26e]">{STORE_TAGLINE}</span>
              </span>
            </div>
            <p className="mt-4 max-w-sm text-sm leading-7 text-[#cfc7bb]">
              متجر سعودي يقدّم مختارات موسمية للضيافة والبيت والكشتات، مع باقات توفير وتوصيل لجميع مناطق المملكة.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-[#e6c79c]">الأقسام</h3>
            <ul className="mt-3 space-y-2 text-sm">
              {navCats.map((c) => (
                <li key={c.slug}>
                  <button type="button" onClick={() => chooseCategory(c.slug)} className="text-[#f6efe4] hover:text-[#e6c79c]">
                    {categoryLabel(c.slug, categories)}
                  </button>
                </li>
              ))}
              <li>
                <button type="button" onClick={() => scrollTo("bundles")} className="text-[#f6efe4] hover:text-[#e6c79c]">
                  باقات التوفير
                </button>
              </li>
            </ul>
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-[#e6c79c]">خدمة العملاء</h3>
            <ul className="mt-3 space-y-2 text-sm text-[#cfc7bb]">
              <li className="flex items-center gap-2">
                <Truck className="h-4 w-4 text-[#c9a26e]" aria-hidden /> توصيل لجميع مدن ومناطق المملكة
              </li>
              <li className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#c9a26e]" aria-hidden /> طلب آمن وتأكيد برقم الطلب
              </li>
              <li className="flex items-center gap-2">
                <Headphones className="h-4 w-4 text-[#c9a26e]" aria-hidden /> سنتواصل معك على جوالك لتأكيد الطلب
              </li>
            </ul>
          </div>
        </div>
        <div className="border-t border-white/10">
          <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 text-xs text-[#a89f92] sm:px-6">
            <span>© {new Date().getFullYear()} {STORE_NAME}</span>
            <span>المملكة العربية السعودية</span>
          </div>
        </div>
      </footer>

      {/* Floating mobile cart bar */}
      {totalItems > 0 && !drawerOpen && !activeProduct ? (
        <div className="fixed inset-x-3 bottom-3 z-40 sm:inset-x-auto sm:left-6 sm:bottom-6 mz-anim-pop" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
          <button
            type="button"
            onClick={openCart}
            className="flex h-14 w-full items-center justify-between gap-4 rounded-full bg-[#161513] px-5 text-white shadow-[0_12px_30px_rgba(22,21,19,0.28)] sm:w-auto sm:min-w-[320px]"
          >
            <span className="flex items-center gap-2 text-sm font-extrabold">
              <span className="relative">
                <ShoppingBag className="h-5 w-5" aria-hidden />
                <span className="mz-num absolute -top-2 -left-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#b57b3a] px-1 text-[10px] font-extrabold">
                  {totalItems}
                </span>
              </span>
              عرض السلة
            </span>
            <Price value={subtotalSar} className="text-base text-white [&>span:last-child]:text-[#e6c79c]" />
          </button>
        </div>
      ) : null}

      {/* Product detail */}
      {activeProduct ? (
        <ProductDetail
          product={activeProduct}
          categories={categories}
          qty={detailQty}
          setQty={setDetailQty}
          imageIdx={detailImage}
          setImageIdx={setDetailImage}
          added={justAddedId === activeProduct.id}
          onClose={() => setActiveProduct(null)}
          onAdd={() => {
            addToCart(activeProduct, detailQty);
          }}
          onBuyNow={() => {
            addToCart(activeProduct, detailQty);
            setActiveProduct(null);
            setDrawerOpen(true);
          }}
        />
      ) : null}

      {/* Cart drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="سلة التسوق">
          <button
            type="button"
            aria-label="إغلاق السلة"
            onClick={() => setDrawerOpen(false)}
            className="mz-anim-fade absolute inset-0 bg-[#161513]/45"
          />
          <aside className="mz-anim-drawer absolute inset-y-0 left-0 flex w-full max-w-[440px] flex-col bg-[#faf8f5] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#eae6df] px-5 py-4">
              <h2 className="flex items-center gap-2 text-lg font-extrabold">
                <ShoppingBag className="h-5 w-5 text-[#b57b3a]" aria-hidden />
                {confirmation ? "تم استلام طلبك" : checkoutStep ? "إتمام الطلب" : "سلة التسوق"}
                {!confirmation && !checkoutStep && totalItems > 0 ? (
                  <span className="mz-num rounded-full bg-[#f6efe4] px-2 py-0.5 text-xs text-[#94622a]">{totalItems}</span>
                ) : null}
              </h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="إغلاق"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-[#eae6df] bg-white"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              {confirmation ? (
                <div className="flex flex-col items-center py-10 text-center">
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#e8f3ec] text-[#2f6b45]">
                    <CheckCircle2 className="h-9 w-9" aria-hidden />
                  </span>
                  <h3 className="mt-4 text-xl font-extrabold">شكراً لك، {confirmation.customerName}</h3>
                  <p className="mt-2 text-sm leading-7 text-[#5d5850]">
                    استلمنا طلبك وسنتواصل معك على جوالك لتأكيده وترتيب التوصيل.
                  </p>
                  {confirmation.orderNumber ? (
                    <div className="mt-5 w-full rounded-2xl border border-[#eae6df] bg-white p-4">
                      <div className="text-xs font-bold text-[#6f6a62]">رقم الطلب</div>
                      <div className="mz-num mt-1 text-lg font-extrabold">{confirmation.orderNumber}</div>
                    </div>
                  ) : null}
                  <div className="mt-3 grid w-full grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-[#eae6df] bg-white p-3">
                      <div className="text-xs font-bold text-[#6f6a62]">عدد القطع</div>
                      <div className="mz-num mt-1 font-extrabold">{confirmation.itemCount}</div>
                    </div>
                    <div className="rounded-2xl border border-[#eae6df] bg-white p-3">
                      <div className="text-xs font-bold text-[#6f6a62]">الإجمالي</div>
                      <Price value={confirmation.totalSar} className="mt-1" />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmation(null);
                      setDrawerOpen(false);
                    }}
                    className="mt-6 h-12 w-full rounded-full bg-[#161513] text-sm font-extrabold text-white"
                  >
                    متابعة التسوق
                  </button>
                </div>
              ) : cart.length === 0 ? (
                <div className="flex flex-col items-center py-14 text-center">
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#f3efe8] text-[#b57b3a]">
                    <ShoppingBag className="h-8 w-8" aria-hidden />
                  </span>
                  <p className="mt-4 text-base font-extrabold">سلتك فارغة</p>
                  <p className="mt-1 text-sm text-[#6f6a62]">أضف منتجاتك المفضلة لتظهر هنا.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      scrollTo("catalog");
                    }}
                    className="mt-5 h-11 rounded-full bg-[#161513] px-6 text-sm font-extrabold text-white"
                  >
                    تصفح المختارات
                  </button>
                </div>
              ) : !checkoutStep ? (
                <ul className="space-y-3">
                  {cart.map((item) => (
                    <li key={item.product.id} className="flex gap-3 rounded-2xl border border-[#eae6df] bg-white p-3">
                      <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-[#eae6df] bg-[#f8f5f0]">
                        <ProductImage src={item.product.imageUrl} alt={item.product.nameAr} className="object-contain" />
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col">
                        <div className="flex items-start justify-between gap-2">
                          <p className="mz-clamp-2 text-sm font-extrabold leading-snug">{item.product.nameAr}</p>
                          <button
                            type="button"
                            onClick={() => removeItem(item.product.id)}
                            aria-label="حذف من السلة"
                            className="shrink-0 p-1 text-[#9a948a] hover:text-[#a33a2a]"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden />
                          </button>
                        </div>
                        <div className="mt-auto flex items-center justify-between pt-2">
                          <QtyStepper
                            size="sm"
                            value={item.quantity}
                            onDec={() => updateQty(item.product.id, -1)}
                            onInc={() => updateQty(item.product.id, 1)}
                          />
                          <Price value={round2(item.product.sellingPriceSar * item.quantity)} className="text-sm" />
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <form id="mz-checkout" noValidate onSubmit={handleCheckout} className="space-y-3.5">
                  <button
                    type="button"
                    onClick={() => setCheckoutStep(false)}
                    className="inline-flex items-center gap-1 text-sm font-bold text-[#6f6a62]"
                  >
                    <ChevronLeft className="h-4 w-4 rotate-180" aria-hidden /> الرجوع للسلة
                  </button>
                  <Field label="الاسم الكامل" required>
                    <input
                      required
                      minLength={2}
                      maxLength={120}
                      autoComplete="name"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="مثال: محمد العتيبي"
                      className="h-12 w-full rounded-xl border border-[#eae6df] px-4 text-base outline-none focus:border-[#b57b3a]"
                    />
                  </Field>
                  <Field label="رقم الجوال" required>
                    <input
                      required
                      type="tel"
                      inputMode="tel"
                      dir="ltr"
                      autoComplete="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="05XXXXXXXX"
                      className="h-12 w-full rounded-xl border border-[#eae6df] px-4 text-right text-base outline-none focus:border-[#b57b3a]"
                    />
                  </Field>
                  <Field label="المدينة" required>
                    <input
                      required
                      minLength={2}
                      maxLength={80}
                      autoComplete="address-level2"
                      value={customerCity}
                      onChange={(e) => setCustomerCity(e.target.value)}
                      placeholder="الرياض"
                      className="h-12 w-full rounded-xl border border-[#eae6df] px-4 text-base outline-none focus:border-[#b57b3a]"
                    />
                  </Field>
                  <Field label="العنوان">
                    <input
                      maxLength={300}
                      autoComplete="street-address"
                      value={customerAddress}
                      onChange={(e) => setCustomerAddress(e.target.value)}
                      placeholder="الحي، الشارع، رقم المنزل"
                      className="h-12 w-full rounded-xl border border-[#eae6df] px-4 text-base outline-none focus:border-[#b57b3a]"
                    />
                  </Field>
                  <Field label="ملاحظات (اختياري)">
                    <textarea
                      rows={2}
                      maxLength={500}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="أي تفاصيل تساعدنا في التوصيل..."
                      className="w-full rounded-xl border border-[#eae6df] p-3 text-base outline-none focus:border-[#b57b3a]"
                    />
                  </Field>
                  {checkoutError ? (
                    <div role="alert" className="rounded-xl border border-[#e9c4bc] bg-[#fbefec] px-3 py-2 text-sm font-bold text-[#a33a2a]">
                      {checkoutError}
                    </div>
                  ) : null}
                </form>
              )}
            </div>

            {!confirmation && cart.length > 0 ? (
              <div className="border-t border-[#eae6df] bg-white px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-bold text-[#6f6a62]">المجموع الفرعي</span>
                  <Price value={subtotalSar} className="text-lg" />
                </div>
                <div className="mt-1 flex items-center justify-between text-xs text-[#6f6a62]">
                  <span>التوصيل</span>
                  <span>يُؤكد معك عند التواصل</span>
                </div>
                {checkoutStep ? (
                  <button
                    type="submit"
                    form="mz-checkout"
                    disabled={submitting}
                    className="mt-3 flex h-13 w-full items-center justify-center gap-2 rounded-full bg-[#161513] py-3.5 text-base font-extrabold text-white disabled:opacity-60"
                  >
                    {submitting ? "جاري تسجيل الطلب..." : "تأكيد الطلب"}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCheckoutStep(true)}
                    className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-[#161513] py-3.5 text-base font-extrabold text-white"
                  >
                    إتمام الطلب
                    <ArrowLeft className="h-4 w-4" aria-hidden />
                  </button>
                )}
              </div>
            ) : null}
          </aside>
        </div>
      ) : null}
    </div>
  );
}

function NavChip({
  active,
  onClick,
  accent = false,
  children,
}: {
  active: boolean;
  onClick: () => void;
  accent?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        "h-8 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-xs font-bold transition " +
        (active
          ? "border-[#161513] bg-[#161513] text-white"
          : accent
            ? "border-[#e3d3bc] bg-[#f6efe4] text-[#94622a]"
            : "border-[#eae6df] bg-white text-[#3b3833]")
      }
    >
      {children}
    </button>
  );
}

function FilterPill({
  active,
  count,
  onClick,
  children,
}: {
  active: boolean;
  count: number;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={
        "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-4 text-[13px] font-bold transition " +
        (active ? "border-[#161513] bg-[#161513] text-white" : "border-[#eae6df] bg-white text-[#3b3833]")
      }
    >
      {children}
      <span
        className={
          "mz-num rounded-full px-1.5 text-[11px] " + (active ? "bg-white/15 text-white" : "bg-[#f3efe8] text-[#6f6a62]")
        }
      >
        {count}
      </span>
    </button>
  );
}

function SectionHeading({ eyebrow, title, sub }: { eyebrow: string; title: string; sub: string }) {
  return (
    <div>
      <span className="text-[11px] font-extrabold tracking-[0.2em] text-[#b57b3a]">{eyebrow}</span>
      <h2 className="mz-display mt-1 text-[28px] font-bold leading-tight text-[#161513] sm:text-4xl">{title}</h2>
      <p className="mt-1.5 text-sm text-[#6f6a62]">{sub}</p>
    </div>
  );
}

function Field({ label, required = false, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-extrabold text-[#3b3833]">
        {label}
        {required ? <span className="text-[#b57b3a]"> *</span> : null}
      </span>
      {children}
    </label>
  );
}

function ProductCard({
  product: p,
  category,
  added,
  onOpen,
  onAdd,
}: {
  product: PublicStoreProduct;
  category: string;
  added: boolean;
  onOpen: () => void;
  onAdd: () => void;
}) {
  const bundle = isBundle(p);
  const pct = discountPct(p);
  const out = p.availability === "out_of_stock";
  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-[#eae6df] bg-white transition hover:shadow-[0_10px_30px_rgba(22,21,19,0.07)] sm:rounded-[20px]">
      <button
        type="button"
        onClick={onOpen}
        className="relative block aspect-[4/5] w-full overflow-hidden bg-[#f8f5f0]"
        aria-label={"عرض تفاصيل " + p.nameAr}
      >
        <ProductImage
          src={p.imageUrl}
          alt={p.nameAr}
          className="object-contain p-2 transition duration-500 group-hover:scale-[1.05] sm:p-3"
        />
        {bundle ? (
          <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-[#b57b3a] px-2 py-0.5 text-[10px] font-extrabold text-white sm:text-[11px]">
            <Gift className="h-3 w-3" aria-hidden /> باقة
          </span>
        ) : null}
        {pct ? (
          <span className="absolute left-2 top-2 rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-extrabold text-[#161513] shadow-sm sm:text-[11px]">
            <span className="mz-num">-{pct}%</span>
          </span>
        ) : null}
        {out ? (
          <span className="absolute inset-x-0 bottom-0 bg-[#161513]/80 py-1 text-center text-[11px] font-bold text-white">
            نفدت الكمية
          </span>
        ) : null}
      </button>
      <div className="flex flex-1 flex-col p-3 sm:p-4">
        <span className="truncate text-[10px] font-bold text-[#b57b3a] sm:text-[11px]">{category}</span>
        <button type="button" onClick={onOpen} className="mt-1 text-right">
          <h3 className="mz-clamp-2 min-h-[2.8em] text-[13px] font-extrabold leading-[1.4] text-[#161513] sm:text-[15px]">
            {p.nameAr}
          </h3>
        </button>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
          <Price value={p.sellingPriceSar} className="text-base sm:text-lg" />
          {p.compareAtPriceSar && p.compareAtPriceSar > p.sellingPriceSar ? (
            <span className="mz-num text-[11px] text-[#9a948a] line-through sm:text-xs">{formatPrice(p.compareAtPriceSar)}</span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onAdd}
          disabled={out}
          className={
            "mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-full text-[12px] font-extrabold transition disabled:opacity-50 sm:h-11 sm:text-sm " +
            (added ? "bg-[#2f6b45] text-white" : "bg-[#161513] text-white hover:bg-[#2a2825]")
          }
        >
          {added ? <Check className="h-4 w-4" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
          {out ? "غير متوفر" : added ? "تمت الإضافة" : "أضف للسلة"}
        </button>
      </div>
    </article>
  );
}

function ProductDetail({
  product: p,
  categories,
  qty,
  setQty,
  imageIdx,
  setImageIdx,
  added,
  onClose,
  onAdd,
  onBuyNow,
}: {
  product: PublicStoreProduct;
  categories: StoreCategory[];
  qty: number;
  setQty: (n: number) => void;
  imageIdx: number;
  setImageIdx: (n: number) => void;
  added: boolean;
  onClose: () => void;
  onAdd: () => void;
  onBuyNow: () => void;
}) {
  const images = [p.imageUrl, ...p.galleryUrls.filter((g) => g && g !== p.imageUrl)];
  const current = images[Math.min(imageIdx, images.length - 1)] || p.imageUrl;
  const pct = discountPct(p);
  const out = p.availability === "out_of_stock";
  const bundle = isBundle(p);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={p.nameAr}>
      <button type="button" aria-label="إغلاق" onClick={onClose} className="mz-anim-fade absolute inset-0 bg-[#161513]/50" />
      <div className="mz-anim-sheet relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[26px] bg-white shadow-2xl sm:max-w-4xl sm:rounded-[26px]">
        <div className="flex justify-center pt-2.5 sm:hidden">
          <span className="h-1.5 w-11 rounded-full bg-[#d9d3c8]" />
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="إغلاق"
          className="absolute left-3 top-3 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-[#eae6df] bg-white/95 text-[#161513] shadow-sm"
        >
          <X className="h-5 w-5" aria-hidden />
        </button>
        <div className="flex-1 overflow-y-auto">
          <div className="grid sm:grid-cols-2">
            <div className="bg-[#f8f5f0] p-4 sm:p-6">
              <div className="relative mx-auto aspect-square w-full max-w-[420px] overflow-hidden rounded-2xl border border-[#eae6df] bg-white">
                <ProductImage src={current} alt={p.nameAr} eager className="object-contain p-3" />
                {bundle ? (
                  <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-[#b57b3a] px-2.5 py-1 text-[11px] font-extrabold text-white">
                    <Gift className="h-3 w-3" aria-hidden /> باقة توفير
                  </span>
                ) : null}
              </div>
              {images.length > 1 ? (
                <div className="mt-3 flex justify-center gap-2">
                  {images.map((src, i) => (
                    <button
                      key={src + i}
                      type="button"
                      onClick={() => setImageIdx(i)}
                      aria-label={"صورة " + (i + 1)}
                      className={
                        "h-14 w-14 overflow-hidden rounded-xl border-2 bg-white " +
                        (i === imageIdx ? "border-[#b57b3a]" : "border-[#eae6df]")
                      }
                    >
                      <ProductImage src={src} alt="" className="object-contain" />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="p-5 sm:p-8">
              <span className="text-[11px] font-extrabold text-[#b57b3a]">{categoryLabel(p.categorySlug, categories)}</span>
              <h2 className="mt-1.5 text-xl font-extrabold leading-snug text-[#161513] sm:text-2xl">{p.nameAr}</h2>
              <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <Price value={p.sellingPriceSar} className="text-2xl" />
                {p.compareAtPriceSar && p.compareAtPriceSar > p.sellingPriceSar ? (
                  <span className="mz-num text-sm text-[#9a948a] line-through">{formatPrice(p.compareAtPriceSar)}</span>
                ) : null}
                {pct ? (
                  <span className="rounded-full bg-[#f6efe4] px-2 py-0.5 text-xs font-extrabold text-[#94622a]">
                    وفّر <span className="mz-num">{pct}%</span>
                  </span>
                ) : null}
              </div>
              <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-bold">
                <span className={"rounded-full px-2.5 py-1 " + (out ? "bg-[#fbefec] text-[#a33a2a]" : "bg-[#e8f3ec] text-[#2f6b45]")}>
                  {out ? "نفدت الكمية" : p.availability === "low_stock" ? "كمية محدودة" : "متوفر"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#f3efe8] px-2.5 py-1 text-[#3b3833]">
                  <Truck className="h-3 w-3" aria-hidden />
                  التوصيل خلال <span className="mz-num">{p.deliveryDaysMin}–{p.deliveryDaysMax}</span> يوم
                </span>
              </div>
              <p className="mt-4 whitespace-pre-line text-sm leading-7 text-[#4d4943]">
                {p.descriptionAr || p.shortDescriptionAr}
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2.5 border-t border-[#eae6df] bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
          <QtyStepper value={qty} onDec={() => setQty(Math.max(1, qty - 1))} onInc={() => setQty(Math.min(20, qty + 1))} />
          <button
            type="button"
            onClick={onAdd}
            disabled={out}
            className={
              "flex h-12 flex-1 items-center justify-center gap-2 rounded-full text-sm font-extrabold transition disabled:opacity-50 " +
              (added ? "bg-[#2f6b45] text-white" : "bg-[#161513] text-white")
            }
          >
            {added ? <Check className="h-4 w-4" aria-hidden /> : <ShoppingBag className="h-4 w-4" aria-hidden />}
            {added ? "تمت الإضافة" : "أضف للسلة"}
          </button>
          <button
            type="button"
            onClick={onBuyNow}
            disabled={out}
            className="hidden h-12 items-center justify-center rounded-full border border-[#161513] px-5 text-sm font-extrabold sm:flex disabled:opacity-50"
          >
            اشترِ الآن
          </button>
        </div>
      </div>
    </div>
  );
}
