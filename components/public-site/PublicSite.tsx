"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { ArrowLeft, ArrowUpLeft, Globe, Mail, MapPin, Menu, ShieldCheck, ShoppingBag, Sparkles, X } from "lucide-react";
import ThemeToggle from "@/components/ThemeToggle";
import { EMAIL, PAGES, content, type Lang, type PageId } from "./content";

function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}
const readHash = () => window.location.hash;
const serverHash = () => "";

function pageFromHash(hash: string): PageId {
  const name = hash.replace(/^#/, "") as PageId;
  return PAGES.includes(name) ? name : "home";
}

const PRODUCTS = Array.from({ length: 8 }, (_, n) => ({ n, cat: n % 3 === 2 ? 2 : 1 }));
type Tab = "partner" | "product" | "store";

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

/**
 * The public Orvanta company site — Unified Spatial Light + VisionOS Dark
 * architecture with live theme toggle, AR/EN switcher, and all five hash views
 * (#about, #activities, #store, #contact) on the anonymous "/" document.
 */
export default function PublicSite() {
  const page = pageFromHash(useSyncExternalStore(subscribeHash, readHash, serverHash));
  const [lang, setLang] = useState<Lang>("ar");
  const [menuOpen, setMenuOpen] = useState(false);
  const [cat, setCat] = useState(0);
  const [cart, setCart] = useState(0);
  const [added, setAdded] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("partner");
  const [mailNote, setMailNote] = useState(false);

  const c = content(lang);
  const ar = lang === "ar";

  useEffect(() => {
    document.title = c.titles[page] + " | ORVANTA";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [page, c.titles]);

  function go(next: PageId) {
    setMenuOpen(false);
    if (typeof window !== "undefined") {
      window.location.hash = next === "home" ? "" : next;
    }
  }

  function addSample(n: number) {
    setCart((x) => x + 1);
    setAdded(n);
    window.setTimeout(() => setAdded((cur) => (cur === n ? null : cur)), 1400);
  }

  function submitContact(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const lines = [
      c.contact.tabs[tab],
      c.contact.name[0] + ": " + String(fd.get("name") || ""),
      c.contact.phone[0] + ": " + String(fd.get("phone") || ""),
      c.contact.extra[tab][0] + ": " + String(fd.get("extra") || ""),
      "",
      String(fd.get("message") || ""),
    ];
    setMailNote(true);
    window.location.href =
      "mailto:" +
      EMAIL +
      "?subject=" +
      encodeURIComponent(c.contact.subject) +
      "&body=" +
      encodeURIComponent(lines.join("\n"));
  }

  return (
    <div
      dir={ar ? "rtl" : "ltr"}
      lang={lang}
      className="min-h-screen w-full overflow-x-hidden bg-[#eef3f9] text-slate-900 transition-colors duration-300 dark:bg-[#070a10] dark:text-slate-100"
    >
      {/* Floating Spatial Glass Navbar */}
      <header className="sticky top-0 z-40 mx-auto max-w-[1380px] px-4 pt-4 sm:px-8">
        <div className="glass-light dark:vision-pill flex items-center justify-between gap-3 rounded-full px-4 py-2.5 sm:px-6">
          {/* Brand */}
          <button
            type="button"
            onClick={() => go("home")}
            aria-label={c.homeLabel}
            className="flex items-center gap-3 text-start cursor-pointer"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-950 text-white shadow-md dark:bg-white dark:text-slate-950">
              <BrandMark className="h-5 w-5" />
            </div>
            <div className="leading-tight">
              <div className="text-base font-extrabold tracking-tight text-slate-950 dark:text-white">
                {ar ? "أورفانتا" : "Orvanta"}
              </div>
              <div className="font-num text-[10px] font-semibold tracking-[0.18em] text-slate-500 dark:text-slate-400">
                ORVANTA
              </div>
            </div>
          </button>

          {/* Desktop Navigation */}
          <nav className="hidden items-center gap-1 md:flex" aria-label={ar ? "التنقل الرئيسي" : "Main navigation"}>
            {PAGES.map((p) => {
              const active = page === p;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => go(p)}
                  aria-current={active ? "page" : undefined}
                  className={
                    "rounded-full px-4 py-1.5 text-sm font-semibold transition-all cursor-pointer " +
                    (active
                      ? "bg-slate-950 text-white shadow-sm dark:bg-white dark:text-slate-950"
                      : "text-slate-700 hover:bg-slate-900/5 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white")
                  }
                >
                  {c.nav[p]}
                </button>
              );
            })}
          </nav>

          {/* Actions: Theme Toggle, Language, Cart, Office Login */}
          <div className="flex items-center gap-2">
            <ThemeToggle lang={lang} />
            <button
              type="button"
              onClick={() => setLang(ar ? "en" : "ar")}
              aria-label={c.langLabel}
              className="font-num inline-flex h-9 items-center gap-1.5 rounded-full border border-slate-300/80 bg-white/75 px-3 text-xs font-bold text-slate-700 transition hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15 cursor-pointer"
            >
              <Globe size={13} aria-hidden />
              <span>{c.langSwitch}</span>
            </button>
            {cart > 0 ? (
              <button
                type="button"
                onClick={() => go("store")}
                aria-label={c.cart}
                className="font-num hidden sm:inline-flex h-9 items-center gap-1.5 rounded-full border border-blue-500/30 bg-blue-500/10 px-3 text-xs font-bold text-blue-700 dark:border-cyan-400/30 dark:bg-cyan-400/15 dark:text-cyan-200 cursor-pointer"
              >
                <ShoppingBag size={13} aria-hidden />
                <span>{cart}</span>
              </button>
            ) : null}
            <Link
              href="/login"
              className="hidden sm:inline-flex h-9 items-center gap-2 rounded-full bg-slate-950 px-4 text-xs font-bold text-white shadow-lg shadow-slate-950/15 transition hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100"
            >
              <span>{c.office}</span>
              <ArrowLeft size={14} className={ar ? "" : "rotate-180"} aria-hidden />
            </Link>
            <button
              type="button"
              onClick={() => setMenuOpen(!menuOpen)}
              aria-label={menuOpen ? c.close : c.menu}
              aria-expanded={menuOpen}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-300/80 bg-white/80 text-slate-800 md:hidden dark:border-white/15 dark:bg-white/10 dark:text-white cursor-pointer"
            >
              {menuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {menuOpen ? (
          <div className="glass-light dark:vision-window mt-3 flex flex-col gap-1.5 rounded-[26px] p-4 md:hidden">
            {PAGES.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => go(p)}
                className={
                  "flex items-center justify-between rounded-2xl px-4 py-3 text-sm font-bold transition cursor-pointer " +
                  (page === p
                    ? "bg-slate-950 text-white dark:bg-white dark:text-slate-950"
                    : "text-slate-800 hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10")
                }
              >
                <span>{c.nav[p]}</span>
                <ArrowUpLeft size={15} />
              </button>
            ))}
            <Link
              href="/login"
              className="mt-2 flex items-center justify-center gap-2 rounded-2xl bg-blue-600 py-3 text-sm font-bold text-white dark:glow-cta-cyan"
            >
              <span>{c.office}</span>
              <ArrowLeft size={15} className={ar ? "" : "rotate-180"} />
            </Link>
          </div>
        ) : null}
      </header>

      {/* ── HOME VIEW ─────────────────────────────────────────────────────── */}
      {page === "home" ? (
        <main>
          {/* Full-Bleed Architectural Hero */}
          <section className="relative -mt-[76px] min-h-[760px] w-full overflow-hidden pt-28 pb-24">
            <img
              src="/images/spatial/hero-light.jpg"
              alt={ar ? "مقر أورفانتا" : "Orvanta headquarters"}
              className="absolute inset-0 h-full w-full object-cover object-center dark:hidden"
            />
            <img
              src="/images/spatial/hero-dark.jpg"
              alt={ar ? "مقر أورفانتا الليلي" : "Orvanta headquarters night"}
              className="absolute inset-0 hidden h-full w-full object-cover object-center dark:block"
            />

            <div className="absolute inset-0 bg-gradient-to-l from-[#eef4fb]/96 via-[#eef4fb]/74 to-[#eef4fb]/20 dark:from-[#070a10]/94 dark:via-[#070a10]/72 dark:to-[#070a10]/25" />
            <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[#eef3f9] to-transparent dark:from-[#070a10] dark:to-transparent" />

            <div className="relative z-10 mx-auto grid max-w-[1380px] grid-cols-1 items-center gap-10 px-6 pt-10 sm:px-8 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <div className="inline-flex items-center gap-2.5 rounded-full border border-white/90 bg-white/80 px-4 py-1.5 text-xs font-semibold text-slate-700 shadow-sm backdrop-blur-md dark:border-white/15 dark:bg-white/10 dark:text-slate-200">
                  <span className="h-2 w-2 rounded-full bg-blue-600 dark:bg-cyan-400" />
                  <span>{ar ? "الرياض · المملكة العربية السعودية" : "Riyadh · Saudi Arabia"}</span>
                </div>

                <h1 className="mt-7 text-4xl font-light leading-[1.18] tracking-tight text-slate-900 sm:text-6xl dark:text-slate-100">
                  {c.hero.l1}
                  <span className="mt-1 block font-extrabold text-slate-950 dark:text-white">
                    {c.hero.l2}
                  </span>
                </h1>

                <p className="mt-6 max-w-xl text-base leading-relaxed text-slate-700 sm:text-lg dark:text-slate-300">
                  {c.hero.lead}
                </p>

                <div className="mt-9 flex flex-wrap items-center gap-3.5">
                  <button
                    type="button"
                    onClick={() => go("activities")}
                    className="glow-cta-light dark:glow-cta-cyan inline-flex items-center gap-2.5 rounded-full px-7 py-3.5 text-sm font-bold text-white transition hover:brightness-105 cursor-pointer"
                  >
                    <span>{c.hero.explore}</span>
                    <ArrowLeft size={16} className={ar ? "" : "rotate-180"} aria-hidden />
                  </button>
                  <button
                    type="button"
                    onClick={() => go("contact")}
                    className="glass-light-card dark:vision-card inline-flex items-center gap-2 rounded-full px-7 py-3.5 text-sm font-bold text-slate-800 transition hover:bg-white dark:text-slate-100 dark:hover:bg-white/15 cursor-pointer"
                  >
                    <span>{c.partner}</span>
                  </button>
                  <a
                    href="https://dw0hc9-ru.myshopify.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-600/10 px-5 py-3 text-sm font-bold text-blue-700 transition hover:bg-blue-600 hover:text-white dark:border-cyan-400/30 dark:bg-cyan-400/15 dark:text-cyan-200 dark:hover:bg-cyan-400 dark:hover:text-slate-950"
                  >
                    <ShoppingBag size={15} aria-hidden />
                    <span>{ar ? "تصفح المتجر" : "Browse Store"}</span>
                    <ArrowUpLeft size={15} aria-hidden />
                  </a>
                </div>
              </div>

              {/* Floating Spatial Glass Telemetry Card */}
              <div className="lg:col-span-5">
                <div className="glass-dark-accent dark:vision-window rounded-[30px] p-6 text-white sm:p-7">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[11px] font-semibold text-sky-300">
                        {ar ? "منظومة تشغيل أورفانتا" : "ORVANTA OPERATING MODEL"}
                      </div>
                      <div className="mt-0.5 text-lg font-bold text-white">
                        {ar ? "حوكمة مؤسسية متكاملة" : "Disciplined Governance"}
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/15 px-3 py-1 text-[11px] font-bold text-emerald-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      {ar ? "نشط" : "LIVE"}
                    </span>
                  </div>

                  <div className="my-5 rounded-2xl border border-white/10 bg-white/[0.05] p-4">
                    <div className="mb-3 flex items-center justify-between text-[11px] text-slate-300">
                      <span>{ar ? "مسار التشغيل" : "Operating Flow"}</span>
                      <span className="font-num font-semibold text-sky-300">
                        {ar ? "4 مراحل" : "4 Stages"}
                      </span>
                    </div>
                    <svg className="h-14 w-full" viewBox="0 0 240 52" fill="none" aria-hidden="true">
                      <path
                        d="M220 34 C180 34, 170 14, 130 14 C90 14, 75 34, 20 22"
                        stroke="url(#ovRouteGrad)"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />
                      <defs>
                        <linearGradient id="ovRouteGrad" x1="220" y1="34" x2="20" y2="22" gradientUnits="userSpaceOnUse">
                          <stop stopColor="#38bdf8" />
                          <stop offset="1" stopColor="#34d399" />
                        </linearGradient>
                      </defs>
                      <circle cx="220" cy="34" r="5" fill="#38bdf8" />
                      <circle cx="155" cy="18" r="4" fill="#7dd3fc" />
                      <circle cx="92" cy="22" r="4" fill="#6ee7b7" />
                      <circle cx="20" cy="22" r="5" fill="#34d399" />
                    </svg>
                    <div className="mt-1 flex justify-between text-[11px] font-semibold text-slate-200">
                      {c.steps.map(([, label]) => (
                        <span key={label}>{label}</span>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">{ar ? "الأنشطة التجارية" : "Business Lines"}</span>
                      <span className="font-num font-bold text-white">{ar ? "4 مسارات" : "4 Lines"}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">{ar ? "الأقسام التشغيلية" : "Operational Rooms"}</span>
                      <span className="font-num font-bold text-white">{ar ? "6 غرف عمل" : "6 Rooms"}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">{ar ? "مجالات السياسات" : "Policy areas"}</span>
                      <span className="font-num font-bold text-emerald-300">13</span>
                    </div>
                  </div>

                  <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-4 text-[11px]">
                    <span className="font-num text-slate-400">24.7136° N · 46.6753° E</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-sky-300">
                      <ShieldCheck size={13} />
                      {ar ? "حوكمة مؤسسية" : "Governance"}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Luminous Glass Metric Strip */}
          <section className="relative z-20 mx-auto -mt-10 max-w-[1380px] px-6 sm:px-8">
            <div className="glass-light dark:vision-window grid grid-cols-2 gap-6 rounded-[28px] px-6 py-6 sm:px-10 md:grid-cols-5">
              {[
                { val: "4", label: ar ? "أنشطة تجارية متكاملة" : "Integrated lines", accent: false },
                { val: "6", label: ar ? "أقسام تشغيلية مستقلة" : "Operational rooms", accent: false },
                { val: "13", label: ar ? "مجالًا للحوكمة" : "Policy areas", accent: true },
                { val: "5", label: ar ? "محطات لسلسلة الاعتماد" : "Approval chain stages", accent: false },
                { val: "48h", label: ar ? "مهلة المراجعة الداخلية" : "Internal review window", accent: true },
              ].map((m) => (
                <div key={m.label} className="flex flex-col">
                  <div
                    className={
                      "font-num text-3xl font-extrabold " +
                      (m.accent
                        ? "text-blue-600 dark:text-cyan-300"
                        : "text-slate-950 dark:text-white")
                    }
                  >
                    {m.val}
                  </div>
                  <div className="mt-1 text-xs font-medium text-slate-600 dark:text-slate-400">
                    {m.label}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Bento 4-Activity Showcase */}
          <section className="mx-auto max-w-[1380px] px-6 py-20 sm:px-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="text-xs font-bold tracking-wider text-blue-600 dark:text-cyan-400">
                  {ar ? "أنشطة الشركة" : "BUSINESS ACTIVITIES"}
                </div>
                <h2 className="mt-2 text-3xl font-extrabold text-slate-950 sm:text-4xl dark:text-white">
                  {c.activities.l1} {c.activities.l2}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => go("activities")}
                className="inline-flex items-center gap-1.5 text-sm font-bold text-blue-600 hover:underline dark:text-cyan-300 cursor-pointer"
              >
                <span>{c.allActs}</span>
                <ArrowUpLeft size={16} />
              </button>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
              {c.acts.map((act) => (
                <article
                  key={act.n}
                  className={
                    "group flex flex-col justify-between rounded-[28px] p-7 transition-all duration-300 hover:-translate-y-0.5 " +
                    (act.dark
                      ? "glass-dark-accent dark:vision-window text-white"
                      : "glass-light-card dark:vision-card text-slate-900 dark:text-slate-100")
                  }
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span
                        className={
                          "font-num inline-flex h-9 w-9 items-center justify-center rounded-2xl text-xs font-extrabold " +
                          (act.dark
                            ? "bg-white/15 text-sky-300"
                            : "bg-blue-600/10 text-blue-700 dark:bg-cyan-400/15 dark:text-cyan-300")
                        }
                      >
                        {act.n}
                      </span>
                      <Sparkles
                        size={16}
                        className={act.dark ? "text-sky-300/80" : "text-slate-400 dark:text-slate-500"}
                      />
                    </div>
                    <h3
                      className={
                        "mt-5 text-2xl font-extrabold " +
                        (act.dark ? "text-white" : "text-slate-950 dark:text-white")
                      }
                    >
                      {act.t}
                    </h3>
                    <p
                      className={
                        "mt-3 text-sm leading-relaxed " +
                        (act.dark ? "text-slate-300" : "text-slate-600 dark:text-slate-300")
                      }
                    >
                      {act.d}
                    </p>
                    <ul className="mt-5 flex flex-wrap gap-2">
                      {act.b.map((item) => (
                        <li
                          key={item}
                          className={
                            "rounded-full px-3 py-1 text-xs font-semibold " +
                            (act.dark
                              ? "border border-white/15 bg-white/10 text-slate-100"
                              : "border border-slate-200/80 bg-white/80 text-slate-700 dark:border-white/12 dark:bg-white/[0.06] dark:text-slate-200")
                          }
                        >
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-7 flex items-center justify-between border-t border-slate-200/60 pt-4 dark:border-white/10">
                    <button
                      type="button"
                      onClick={() => go("contact")}
                      className={
                        "inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer " +
                        (act.dark ? "text-sky-300 hover:text-white" : "text-blue-600 dark:text-cyan-300")
                      }
                    >
                      <span>{c.activities.ask}</span>
                      <ArrowUpLeft size={14} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>

          {/* Full-Bleed Dark Operating Model Section */}
          <section className="mx-auto max-w-[1380px] px-6 pb-20 sm:px-8">
            <div className="relative overflow-hidden rounded-[34px] border border-white/15 bg-[#090d14] p-8 text-white shadow-2xl sm:p-12">
              <img
                src="/images/spatial/network-globe.jpg"
                alt=""
                aria-hidden="true"
                className="absolute inset-0 h-full w-full object-cover opacity-45"
              />
              <div className="absolute inset-0 bg-gradient-to-l from-[#070a10]/95 via-[#070a10]/78 to-[#070a10]/55" />

              <div className="relative z-10">
                <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-3.5 py-1 text-xs font-bold text-cyan-300">
                  <span>{c.howTitle}</span>
                </div>
                <h2 className="mt-4 max-w-2xl text-3xl font-extrabold leading-tight sm:text-4xl">
                  {ar
                    ? "من الفكرة إلى الشريك إلى النموذج ثم السوق — بانضباط كامل."
                    : "From idea to partner to prototype to market — with full discipline."}
                </h2>

                <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
                  {c.steps.map(([num, title, desc]) => (
                    <div key={num} className="vision-card rounded-[24px] p-5">
                      <div className="font-num text-xs font-bold text-cyan-300">{num}</div>
                      <h3 className="mt-2 text-lg font-extrabold text-white">{title}</h3>
                      <p className="mt-2 text-xs leading-relaxed text-slate-300">{desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* CTA Section */}
          <section className="mx-auto max-w-[1380px] px-6 pb-20 sm:px-8">
            <div className="glass-light dark:vision-window flex flex-col items-start justify-between gap-6 rounded-[30px] p-8 sm:flex-row sm:items-center sm:p-10">
              <div>
                <h2 className="text-2xl font-extrabold text-slate-950 sm:text-3xl dark:text-white">
                  {c.cta.title}
                </h2>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{c.cta.lead}</p>
              </div>
              <button
                type="button"
                onClick={() => go("contact")}
                className="glow-cta-light dark:glow-cta-cyan inline-flex shrink-0 items-center gap-2 rounded-full px-7 py-3.5 text-sm font-bold text-white cursor-pointer"
              >
                <span>{c.cta.button}</span>
                <ArrowLeft size={16} className={ar ? "" : "rotate-180"} />
              </button>
            </div>
          </section>
        </main>
      ) : null}

      {/* ── ABOUT VIEW ────────────────────────────────────────────────────── */}
      {page === "about" ? (
        <main className="mx-auto max-w-[1200px] px-6 py-16 sm:px-8">
          <div className="glass-light dark:vision-window rounded-[32px] p-8 sm:p-12">
            <div className="text-xs font-bold text-blue-600 dark:text-cyan-400">{c.nav.about}</div>
            <h1 className="mt-3 text-3xl font-extrabold leading-tight text-slate-950 sm:text-5xl dark:text-white">
              {c.about.l1}
              <span className="block text-blue-600 dark:text-cyan-300">
                {c.about.l2a}
                {c.about.l2b}
              </span>
            </h1>
            <p className="mt-6 max-w-3xl text-base leading-relaxed text-slate-700 dark:text-slate-300">
              {c.about.lead}
            </p>

            <h2 className="mt-12 text-xl font-extrabold text-slate-950 dark:text-white">
              {c.about.valuesTitle}
            </h2>
            <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-3">
              {c.about.values.map(([num, title, desc]) => (
                <div key={num} className="glass-light-card dark:vision-card rounded-[24px] p-6">
                  <div className="font-num text-xs font-bold text-blue-600 dark:text-cyan-300">{num}</div>
                  <h3 className="mt-2 text-lg font-extrabold text-slate-950 dark:text-white">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{desc}</p>
                </div>
              ))}
            </div>
          </div>
        </main>
      ) : null}

      {/* ── ACTIVITIES VIEW ───────────────────────────────────────────────── */}
      {page === "activities" ? (
        <main className="mx-auto max-w-[1280px] px-6 py-16 sm:px-8">
          <div className="mb-10">
            <div className="text-xs font-bold text-blue-600 dark:text-cyan-400">{c.nav.activities}</div>
            <h1 className="mt-2 text-3xl font-extrabold text-slate-950 sm:text-5xl dark:text-white">
              {c.activities.l1} {c.activities.l2}
            </h1>
          </div>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {c.acts.map((act) => (
              <article
                key={act.n}
                className={
                  "rounded-[28px] p-7 " +
                  (act.dark
                    ? "glass-dark-accent dark:vision-window text-white"
                    : "glass-light-card dark:vision-card text-slate-900 dark:text-slate-100")
                }
              >
                <div className="font-num text-xs font-bold text-blue-500 dark:text-cyan-300">{act.n}</div>
                <h2 className="mt-2 text-2xl font-extrabold">{act.t}</h2>
                <p className={"mt-3 text-sm leading-relaxed " + (act.dark ? "text-slate-300" : "text-slate-600 dark:text-slate-300")}>
                  {act.d}
                </p>
                <ul className="mt-5 space-y-2 text-sm">
                  {act.b.map((item) => (
                    <li key={item} className="flex items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full bg-blue-500 dark:bg-cyan-400" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => go("contact")}
                  className="mt-6 inline-flex items-center gap-1.5 text-xs font-bold text-blue-500 dark:text-cyan-300 cursor-pointer"
                >
                  <span>{c.activities.ask}</span>
                  <ArrowUpLeft size={14} />
                </button>
              </article>
            ))}
          </div>
        </main>
      ) : null}

      {/* ── STORE VIEW (DEMO SAMPLES) ─────────────────────────────────────── */}
      {page === "store" ? (
        <main className="mx-auto max-w-[1280px] px-6 py-16 sm:px-8">
          <div className="glass-light dark:vision-window rounded-[32px] p-7 sm:p-10">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="font-num text-[11px] font-bold tracking-wider text-blue-600 dark:text-cyan-400">
                  {c.store.label}
                </div>
                <h1 className="mt-2 text-3xl font-extrabold text-slate-950 dark:text-white">
                  {c.store.title}
                </h1>
                <p className="mt-2 max-w-2xl text-sm text-slate-600 dark:text-slate-300">{c.store.lead}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {c.store.cats.map((label, idx) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setCat(idx)}
                    className={
                      "rounded-full px-4 py-1.5 text-xs font-bold transition cursor-pointer " +
                      (cat === idx
                        ? "bg-slate-950 text-white dark:bg-white dark:text-slate-950"
                        : "border border-slate-300/80 bg-white/70 text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-slate-200")
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {PRODUCTS.filter((p) => cat === 0 || p.cat === cat).map((p) => (
                <div key={p.n} className="glass-light-card dark:vision-card flex flex-col justify-between rounded-[24px] p-5">
                  <div>
                    <div className="flex h-36 items-center justify-center rounded-2xl bg-gradient-to-br from-slate-200/80 to-blue-100/60 dark:from-white/[0.08] dark:to-cyan-500/10">
                      <BrandMark className="h-12 w-12 text-slate-500/70 dark:text-cyan-300/70" />
                    </div>
                    <div className="mt-4 text-[11px] font-bold text-blue-600 dark:text-cyan-300">
                      {c.store.sample}
                    </div>
                    <h3 className="mt-1 text-base font-extrabold text-slate-950 dark:text-white">
                      {c.store.product(p.n)}
                    </h3>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{c.store.price}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => addSample(p.n)}
                    className="mt-4 w-full rounded-full bg-slate-950 py-2.5 text-xs font-bold text-white transition hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100 cursor-pointer"
                  >
                    {added === p.n ? c.store.added : c.store.add}
                  </button>
                </div>
              ))}
            </div>

            <p className="mt-8 rounded-2xl border border-slate-200/80 bg-white/60 p-4 text-xs text-slate-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-400">
              {c.store.note}
            </p>
          </div>
        </main>
      ) : null}

      {/* ── CONTACT VIEW ──────────────────────────────────────────────────── */}
      {page === "contact" ? (
        <main className="mx-auto max-w-[1160px] px-6 py-16 sm:px-8">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="glass-light dark:vision-window rounded-[30px] p-7 lg:col-span-7 sm:p-9">
              <div className="text-xs font-bold text-blue-600 dark:text-cyan-400">{c.nav.contact}</div>
              <h1 className="mt-2 text-3xl font-extrabold text-slate-950 dark:text-white">{c.contact.title}</h1>

              <div className="mt-6 flex flex-wrap gap-2">
                {(["partner", "product", "store"] as Tab[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTab(t)}
                    className={
                      "rounded-full px-4 py-1.5 text-xs font-bold transition cursor-pointer " +
                      (tab === t
                        ? "bg-slate-950 text-white dark:bg-white dark:text-slate-950"
                        : "border border-slate-300/80 bg-white/70 text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-slate-200")
                    }
                  >
                    {c.contact.tabs[t]}
                  </button>
                ))}
              </div>

              <form onSubmit={submitContact} className="mt-6 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    {c.contact.name[0]}
                  </label>
                  <input
                    name="name"
                    required
                    placeholder={c.contact.name[1]}
                    className="w-full rounded-2xl border border-slate-300/80 bg-white/80 px-4 py-3 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:border-cyan-400"
                  />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                      {c.contact.phone[0]}
                    </label>
                    <input
                      name="phone"
                      placeholder={c.contact.phone[1]}
                      dir="ltr"
                      className="w-full rounded-2xl border border-slate-300/80 bg-white/80 px-4 py-3 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                      {c.contact.extra[tab][0]}
                    </label>
                    <input
                      name="extra"
                      placeholder={c.contact.extra[tab][1]}
                      className="w-full rounded-2xl border border-slate-300/80 bg-white/80 px-4 py-3 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:border-cyan-400"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    {c.contact.message[0]}
                  </label>
                  <textarea
                    name="message"
                    rows={4}
                    required
                    placeholder={c.contact.message[1]}
                    className="w-full rounded-2xl border border-slate-300/80 bg-white/80 px-4 py-3 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:border-cyan-400"
                  />
                </div>
                <button
                  type="submit"
                  className="glow-cta-light dark:glow-cta-cyan inline-flex items-center gap-2 rounded-full px-7 py-3 text-sm font-bold text-white cursor-pointer"
                >
                  <Mail size={16} />
                  <span>{c.contact.send}</span>
                </button>
                {mailNote ? (
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {c.contact.sendNote} <span dir="ltr">{EMAIL}</span>
                  </p>
                ) : null}
              </form>
            </div>

            <aside className="glass-dark-accent dark:vision-window flex flex-col justify-between rounded-[30px] p-7 text-white lg:col-span-5">
              <div>
                <h2 className="text-xl font-extrabold">{ar ? "بيانات التواصل" : "Direct Contact"}</h2>
                <div className="mt-6 space-y-5 text-sm">
                  <div className="flex items-start gap-3">
                    <MapPin size={18} className="mt-0.5 text-sky-300" />
                    <div>
                      <div className="text-xs text-slate-400">{c.contact.location[0]}</div>
                      <div className="font-semibold text-white">{c.contact.location[1]}</div>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <Mail size={18} className="mt-0.5 text-sky-300" />
                    <div>
                      <div className="text-xs text-slate-400">{c.contact.email}</div>
                      <a href={"mailto:" + EMAIL} dir="ltr" className="font-num font-semibold text-sky-300 hover:underline">
                        {EMAIL}
                      </a>
                    </div>
                  </div>
                </div>
              </div>
              <div className="mt-8 border-t border-white/10 pt-5 text-xs text-slate-400">
                {c.footer.legal}
              </div>
            </aside>
          </div>
        </main>
      ) : null}

      {/* Sleek Spatial Glass Footer */}
      <footer className="border-t border-slate-200/80 bg-white/55 backdrop-blur-xl dark:border-white/10 dark:bg-[#090d14]/80">
        <div className="mx-auto max-w-[1380px] px-6 py-12 sm:px-8">
          <div className="flex flex-col justify-between gap-8 md:flex-row md:items-center">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-950 text-white dark:bg-white dark:text-slate-950">
                <BrandMark className="h-5 w-5" />
              </div>
              <div>
                <div className="text-base font-extrabold text-slate-950 dark:text-white">
                  {ar ? "أورفانتا" : "Orvanta"}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">{c.footer.tagline}</div>
              </div>
            </div>

            <nav className="flex flex-wrap items-center gap-5 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <Link href="/privacy" className="hover:text-slate-950 dark:hover:text-white">
                {ar ? "الخصوصية" : "Privacy"}
              </Link>
              <Link href="/terms" className="hover:text-slate-950 dark:hover:text-white">
                {ar ? "الشروط" : "Terms"}
              </Link>
              <Link href="/login" className="hover:text-slate-950 dark:hover:text-white">
                {c.office}
              </Link>
              <a href={"mailto:" + EMAIL} dir="ltr" className="font-num hover:text-slate-950 dark:hover:text-white">
                {EMAIL}
              </a>
            </nav>
          </div>

          <div className="mt-8 flex flex-col justify-between gap-3 border-t border-slate-200/70 pt-6 text-xs text-slate-500 sm:flex-row dark:border-white/10 dark:text-slate-400">
            <span>{c.footer.legal}</span>
            <span>
              {ar
                ? "أورفانتا نظام تشغيل أعمال داخلي تديره أورفانتا."
                : "Orvanta is an internal business operating system operated by Orvanta."}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
