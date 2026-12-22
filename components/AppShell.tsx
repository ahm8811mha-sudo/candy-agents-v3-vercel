"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Archive,
  ArrowUpLeft,
  Building2,
  FileCheck2,
  LayoutDashboard,
  Menu,
  ScrollText,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import OrvantaLogo from "./OrvantaLogo";
import CommandPalette from "./CommandPalette";
import SessionControl from "./SessionControl";
import ThemeToggle from "./ThemeToggle";

/** Six primary operational screens. */
const primary = [
  { href: "/", label: "مكتبي", icon: LayoutDashboard },
  { href: "/office", label: "المكتب الحي", icon: Building2 },
  { href: "/decisions", label: "ملف القرارات", icon: FileCheck2 },
  { href: "/commands", label: "الأوامر", icon: ScrollText },
  { href: "/meetings", label: "الاجتماعات", icon: Users },
  { href: "/archive", label: "الأرشيف", icon: Archive },
];

const rooms = [
  ["/office/executive", "الإدارة التنفيذية"],
  ["/office/finance", "قطاع المالية"],
  ["/office/operations", "قطاع العمليات والإمداد"],
  ["/office/revenue", "قطاع الإيرادات"],
  ["/office/compliance", "قطاع الامتثال"],
  ["/office/governance", "المخاطر والحوكمة"],
] as const;

/** All company tools — displayed directly, never buried. */
const secondary = [
  ["/inbox", "ملفات القرار التفصيلية"],
  ["/ideas", "الأفكار والدراسات"],
  ["/projects", "المشاريع والتنفيذ"],
  ["/policies", "سياسات الشركة"],
  ["/iphone.html", "تطبيق آيفون"],
  ["/decisions-followup", "متابعة القرارات"],
  ["/departments", "أدوات الأقسام"],
  ["/company", "هيكل الشركة"],
  ["/office/store", "إدارة المتجر والهوامش"],
  ["/sales", "المتجر والمبيعات"],
  ["/operations", "سجل العمليات"],
  ["/status", "حالة النظام"],
] as const;

const pageNames = [
  ["/spend", "ملف طلب صرف"],
  ["/departments/executive", "المكتب التنفيذي"],
  ["/departments/finance", "المالية والمحاسبة"],
  ["/departments/sales", "المبيعات وعلاقات العملاء"],
  ["/departments/marketing", "النمو والتسويق"],
  ["/departments/operations", "إدارة العمليات"],
  ["/departments/procurement", "المشتريات والمخزون"],
  ["/departments/government-relations", "العلاقات الحكومية"],
  ["/departments/supply-chain", "سلسلة الإمداد"],
  ...rooms,
  ...secondary,
  ["/employee-runtime", "تشغيل الموظفين"],
  ["/company-brain", "العقل المؤسسي"],
  ["/correspondence-center", "المخاطبات"],
  ["/bi-center", "ذكاء الأعمال"],
  ["/enterprise-os", "نظام المؤسسة"],
  ["/office", "المكتب الحي"],
  ["/control-room", "مركز القيادة"],
  ["/dashboard", "لوحة الرئيس التنفيذي"],
  ["/recovery-center", "غرفة الأزمات"],
] as const;

export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const authPage = pathname.startsWith("/login");
  const [open, setOpen] = useState(false);
  const [pendingDecisions, setPendingDecisions] = useState<number | null>(null);
  const panel = useRef<HTMLElement>(null);
  const menu = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Lightweight live pending decision count for the Owner Decision Bar
  useEffect(() => {
    if (authPage) return;
    let active = true;
    fetch("/api/company/workspace", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json?.ok) return;
        const count = typeof json?.counts?.decisions === "number" ? json.counts.decisions : null;
        setPendingDecisions(count);
      })
      .catch(() => {
        // non-blocking
      });
    return () => {
      active = false;
    };
  }, [authPage, pathname]);

  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = "hidden";
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLAnchorElement>("a")?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        menu.current?.focus();
      }
      if (event.key === "Tab" && panel.current) {
        const nodes = Array.from(panel.current.querySelectorAll<HTMLElement>("a,button")).filter(
          (node) => node.offsetParent !== null
        );
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);

  if (authPage) return <>{children}</>;

  const current = primary.find(
    ({ href }) => pathname === href || (href !== "/" && pathname.startsWith(`${href}/`))
  );
  const title =
    pageNames.find(([href]) => pathname === href || pathname.startsWith(`${href}/`))?.[1] ||
    current?.label ||
    "أدوات الشركة";

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#dde5ef] text-slate-900 transition-colors duration-300 dark:bg-[#070a10] dark:text-slate-100">
      <a className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:right-3 focus:z-50 focus:rounded-full focus:bg-slate-950 focus:px-4 focus:py-2 focus:text-xs focus:font-bold focus:text-white" href="#main-content">
        تجاوز إلى المحتوى
      </a>

      {/* Ambient Architectural Studio Backdrop (Spatial Light / VisionOS Dark) */}
      <div className="pointer-events-none fixed inset-0 -z-10">
        <img
          src="/images/spatial/studio-bg-light.jpg"
          alt=""
          aria-hidden="true"
          className="h-full w-full scale-105 object-cover object-center dark:hidden"
        />
        <img
          src="/images/spatial/studio-bg-dark.jpg"
          alt=""
          aria-hidden="true"
          className="hidden h-full w-full scale-105 object-cover object-center dark:block"
        />
        <div className="absolute inset-0 bg-white/30 backdrop-blur-[2px] dark:bg-black/50" />
      </div>

      {/* Mobile Drawer Backdrop */}
      {open ? (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-slate-950/55 backdrop-blur-sm lg:hidden"
          aria-label="إغلاق قائمة التنقل"
          onClick={() => setOpen(false)}
        />
      ) : null}

      {/* Floating Spatial Glass Workspace Frame */}
      <div className="mx-auto max-w-[1480px] px-3 py-3 pb-24 sm:px-5 sm:py-5 lg:pb-8">
        <div className="glass-light dark:vision-window flex min-h-[calc(100vh-40px)] overflow-hidden rounded-[28px] sm:rounded-[34px]">
          {/* RTL Dark Architectural Sidebar */}
          <aside
            ref={panel}
            aria-label="التنقل الرئيسي"
            className={
              "fixed inset-y-0 right-0 z-50 flex w-[272px] shrink-0 flex-col bg-[#0f131a] text-slate-300 transition-transform duration-200 lg:static lg:z-auto lg:w-[258px] lg:translate-x-0 dark:bg-black/45 dark:border-l dark:border-white/10 " +
              (open ? "translate-x-0 shadow-2xl" : "translate-x-full")
            }
          >
            {/* Brand Header */}
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-5">
              <Link
                href="/"
                onClick={() => setOpen(false)}
                aria-label="أورفانتا، مساحة العمل"
                className="flex items-center gap-3"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white/95 p-1.5 shadow-md">
                  <OrvantaLogo size={28} showWordmark={false} priority />
                </div>
                <div className="leading-tight">
                  <strong className="block text-sm font-extrabold text-white">أورفانتا</strong>
                  <small className="block text-[11px] text-slate-400">مكتب إدارة الأعمال</small>
                </div>
              </Link>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="إغلاق القائمة"
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-white/10 text-slate-200 lg:hidden cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Scrollable Nav Body */}
            <div className="flex-1 overflow-y-auto px-3.5 py-4 space-y-5">
              {/* 6 Primary Screens */}
              <nav aria-label="سير العمل" className="space-y-1">
                <div className="px-2.5 pb-1 text-[10px] font-bold tracking-wider text-slate-500">
                  الشاشات الرئيسية
                </div>
                {primary.map(({ href, label, icon: Icon }, index) => {
                  const active = current?.href === href;
                  return (
                    <Link
                      key={href}
                      href={href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setOpen(false)}
                      className={
                        "flex items-center justify-between rounded-2xl px-3 py-2.5 text-xs font-bold transition-all " +
                        (active
                          ? "bg-blue-600 text-white shadow-lg shadow-blue-600/30 dark:bg-sky-500/25 dark:text-sky-200 dark:border dark:border-sky-400/35 dark:shadow-none"
                          : "text-slate-300 hover:bg-white/[0.08] hover:text-white")
                      }
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon size={16} aria-hidden />
                        <span>{label}</span>
                      </span>
                      <span className="flex items-center gap-1.5">
                        {href === "/decisions" && pendingDecisions != null && pendingDecisions > 0 ? (
                          <span className="font-num rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-950">
                            {pendingDecisions}
                          </span>
                        ) : (
                          <small className="font-num text-[10px] opacity-55">
                            {String(index + 1).padStart(2, "0")}
                          </small>
                        )}
                      </span>
                    </Link>
                  );
                })}
              </nav>

              {/* 6 Department Rooms */}
              <nav aria-label="غرف الأقسام" className="space-y-0.5 border-t border-white/10 pt-4">
                <div className="px-2.5 pb-1.5 text-[10px] font-bold tracking-wider text-slate-500">
                  غرف الأقسام (6)
                </div>
                {rooms.map(([href, label]) => {
                  const active = pathname === href;
                  return (
                    <Link
                      key={href}
                      href={href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setOpen(false)}
                      className={
                        "flex items-center justify-between rounded-xl px-3 py-1.5 text-xs font-medium transition " +
                        (active
                          ? "bg-white/15 font-bold text-white"
                          : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100")
                      }
                    >
                      <span>{label}</span>
                      <ArrowUpLeft size={12} className="opacity-60" />
                    </Link>
                  );
                })}
              </nav>

              {/* Company Tools — Always Visible */}
              <nav aria-label="أدوات الشركة" className="space-y-0.5 border-t border-white/10 pt-4">
                <div className="px-2.5 pb-1.5 text-[10px] font-bold tracking-wider text-slate-500">
                  أدوات الشركة ({secondary.length})
                </div>
                {secondary.map(([href, label]) => {
                  const active = pathname === href || pathname.startsWith(`${href}/`);
                  return (
                    <Link
                      key={href}
                      href={href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setOpen(false)}
                      className={
                        "flex items-center justify-between rounded-xl px-3 py-1.5 text-xs font-medium transition " +
                        (active
                          ? "bg-white/15 font-bold text-white"
                          : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100")
                      }
                    >
                      <span>{label}</span>
                      <ArrowUpLeft size={12} className="opacity-50" />
                    </Link>
                  );
                })}
              </nav>
            </div>

            {/* Governance Footer Note */}
            <div className="border-t border-white/10 px-4 py-3.5 text-[11px] text-slate-400">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                <ShieldCheck size={13} />
                <span>القرار موثّق والتنفيذ قابل للتحقق</span>
              </div>
              <Link
                href="/status"
                onClick={() => setOpen(false)}
                className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300 hover:text-white"
              >
                <span>جاهزية النظام</span>
                <ArrowUpLeft size={12} />
              </Link>
            </div>
          </aside>

          {/* Main Content Column */}
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Floating Spatial Glass Topbar + Owner Decision Bar */}
            <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/75 bg-white/65 px-4 py-3 backdrop-blur-xl sm:px-6 dark:border-white/10 dark:bg-slate-950/40">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  ref={menu}
                  type="button"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-300/80 bg-white/80 text-slate-800 lg:hidden dark:border-white/15 dark:bg-white/10 dark:text-white cursor-pointer"
                  aria-label="فتح القائمة"
                  aria-expanded={open}
                  onClick={() => setOpen(!open)}
                >
                  <Menu size={18} />
                </button>
                <Link
                  href="/"
                  className="hidden text-xs font-bold text-slate-500 hover:text-slate-950 sm:inline dark:text-slate-400 dark:hover:text-white"
                >
                  أورفانتا <span className="mx-1 opacity-40">/</span>
                </Link>
                <span className="truncate text-sm font-extrabold text-slate-950 dark:text-white" title={title}>
                  {title}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Live Owner Decision Bar Pill */}
                <Link
                  href="/decisions"
                  className="inline-flex h-9 items-center gap-2 rounded-full border border-blue-500/25 bg-blue-500/10 px-3.5 text-xs font-bold text-blue-700 transition hover:bg-blue-500/15 dark:border-cyan-400/30 dark:bg-cyan-400/15 dark:text-cyan-200 dark:hover:bg-cyan-400/20"
                >
                  <span className="h-2 w-2 rounded-full bg-blue-600 dark:bg-cyan-400" />
                  <span>
                    {pendingDecisions === null
                      ? "طابور القرار"
                      : pendingDecisions === 0
                        ? "لا قرارات معلّقة"
                        : `${pendingDecisions} بانتظار قرارك`}
                  </span>
                </Link>

                <CommandPalette />
                <ThemeToggle />
                <SessionControl />
              </div>
            </header>

            {/* Page Content Canvas */}
            <div id="main-content" className="spatial-office-content flex-1 p-4 sm:p-6 lg:p-7" tabIndex={-1}>
              {children}
            </div>
          </div>
        </div>
      </div>

      {/* Floating Glass Mobile Bottom Navigation */}
      <nav
        style={{bottom:"calc(.75rem + env(safe-area-inset-bottom))"}} className="glass-light dark:vision-pill fixed inset-x-3 bottom-3 z-30 flex items-center justify-around rounded-full px-2 py-2 lg:hidden"
        aria-label="تنقل سريع"
      >
        {primary.map(({ href, label, icon: Icon }) => {
          const active = current?.href === href;
          return (
            <Link
              key={href}
              href={href}
              aria-label={label}
              aria-current={active ? "page" : undefined}
              className={
                "flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-full py-1 text-[10px] font-bold transition " +
                (active
                  ? "bg-slate-950 text-white dark:bg-white dark:text-slate-950"
                  : "text-slate-600 dark:text-slate-300")
              }
            >
              <Icon size={16} />
              <span className="max-w-full truncate">{href === "/decisions" ? "القرارات" : href === "/office" ? "المكتب" : label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
