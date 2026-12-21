"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpLeft,
  Building2,
  CheckCircle2,
  CircleAlert,
  FileCheck2,
  FolderKanban,
  Plus,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Users,
} from "lucide-react";
import DecisionDeskPanel from "./DecisionDeskPanel";
import ChairmanCommandComposer from "./ChairmanCommandComposer";
import CounterDrilldown from "./CounterDrilldown";
import type { CounterItem } from "@/lib/company/counterItems";

type Workspace = {
  asOf: string;
  counts: { decisions: number; returned?: number; projects: number; blocked: number; proof: number };
  stages: { study: number; decision: number; approved: number; execution: number };
  approvals: Array<{
    id: string;
    title: string;
    amount: number | null;
    requested_role: string;
    type: string;
    duplicateCount?: number;
  }>;
  projects: Array<{ id: string; name: string; project_number: number | null; budget: number | null }>;
  blockers: Array<{ id: string; title: string; status: string; project_id: string | null }>;
  items?: Partial<
    Record<
      "decisions" | "returned" | "blocked" | "projects" | "proof" | "study" | "decision" | "approved" | "execution",
      CounterItem[]
    >
  >;
};

type PolicyHealth = { approved: number; total: number } | null;

const number = new Intl.NumberFormat("ar-SA-u-nu-latn");
const money = (value: number | null) =>
  value == null ? "لم يحدد مبلغ" : `${number.format(value)} ر.س`;

const shortcuts = [
  { href: "/office", label: "المكتب الحي", icon: Building2 },
  { href: "/decisions", label: "ملف القرارات", icon: FileCheck2 },
  { href: "/projects", label: "المشاريع والتنفيذ", icon: FolderKanban },
  { href: "/meetings", label: "الاجتماعات", icon: Users },
  { href: "#chairman-command", label: "إصدار أمر", icon: ScrollText },
] as const;

const APPROVAL_CHAIN = [
  { step: "01", role: "القسم", tier: "T0", desc: "رفع الطلب والمبرر" },
  { step: "02", role: "المالية (عبدالرحمن)", tier: "T2", desc: "التدقيق والميزانية" },
  { step: "03", role: "الحوكمة (حارس)", tier: "T2", desc: "المخاطر والسياسات" },
  { step: "04", role: "الرئيس التنفيذي (سلطان)", tier: "T2", desc: "المراجعة والتوصية" },
  { step: "05", role: "المالك (أحمد)", tier: "T3", desc: "القرار والاعتماد النهائي" },
] as const;

const DEPARTMENT_ROOMS = [
  { href: "/office/executive", name: "الإدارة التنفيذية", lead: "سلطان · ديوان · راصد · It · لمى" },
  { href: "/office/finance", name: "قطاع المالية", lead: "عبدالرحمن · أمين" },
  { href: "/office/operations", name: "العمليات والإمداد", lead: "فهد · خالد" },
  { href: "/office/revenue", name: "قطاع الإيرادات", lead: "سارة · نورة" },
  { href: "/office/compliance", name: "قطاع الامتثال", lead: "ماجد · ريم" },
  { href: "/office/governance", name: "المخاطر والحوكمة", lead: "حارس (مستقل)" },
] as const;

function RingGauge({ value, max, label, accent = "blue" }: { value: number; max: number; label: string; accent?: "blue" | "emerald" }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  const r = 28;
  const c = 2 * Math.PI * r;
  const dash = c - (pct / 100) * c;
  return (
    <div className="flex items-center gap-3.5">
      <div className="relative flex h-[72px] w-[72px] shrink-0 items-center justify-center">
        <svg className="-rotate-90 h-[72px] w-[72px]" viewBox="0 0 72 72" aria-hidden="true">
          <circle cx="36" cy="36" r={r} fill="none" stroke="currentColor" strokeWidth="6" className="text-slate-200/80 dark:text-white/10" />
          <circle
            cx="36"
            cy="36"
            r={r}
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={dash}
            className={accent === "emerald" ? "stroke-emerald-500 dark:stroke-emerald-400" : "stroke-blue-600 dark:stroke-cyan-400"}
          />
        </svg>
        <span className="font-num absolute text-xs font-extrabold text-slate-950 dark:text-white">
          {pct}%
        </span>
      </div>
      <div>
        <div className="font-num text-lg font-extrabold text-slate-950 dark:text-white">
          {number.format(value)} / {number.format(max)}
        </div>
        <div className="text-xs text-slate-600 dark:text-slate-400">{label}</div>
      </div>
    </div>
  );
}

export default function ExecutiveWorkspace() {
  const [data, setData] = useState<Workspace | null>(null);
  const [policies, setPolicies] = useState<PolicyHealth>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [wsRes, polRes] = await Promise.all([
        fetch("/api/company/workspace", { cache: "no-store" }),
        fetch("/api/company/policies", { cache: "no-store" }).catch(() => null),
      ]);
      const json = await wsRes.json();
      if (!wsRes.ok || !json.ok) throw new Error(json.error || "تعذر تحميل مساحة العمل.");
      setData(json);
      setError("");

      if (polRes && polRes.ok) {
        const polJson = await polRes.json().catch(() => null);
        const list = Array.isArray(polJson?.policies)
          ? polJson.policies
          : Array.isArray(polJson?.items)
            ? polJson.items
            : null;
        if (list) {
          const approved = list.filter((p: { status?: string }) => p.status === "APPROVED").length;
          setPolicies({ approved, total: list.length });
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر الاتصال.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const first = data?.approvals[0];
  const stageTotal = data
    ? Math.max(1, data.stages.study + data.stages.decision + data.stages.approved + data.stages.execution)
    : 1;

  return (
    <main className="space-y-6">
      {/* Header Bar */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-950 sm:text-3xl dark:text-white">
            مكتبي
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            القرارات المطلوبة، سلسلة الاعتماد، ومتابعة التشغيل الحي من سجلات الشركة الفعلية.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="glass-light-card dark:vision-card inline-flex h-10 items-center gap-2 rounded-full px-4 text-xs font-bold text-slate-800 transition hover:bg-white dark:text-slate-100 cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            <span>{loading ? "جارٍ القراءة" : "تحديث البيانات"}</span>
          </button>
          <Link
            href="/ideas?new=1"
            className="glow-cta-light dark:glow-cta-cyan inline-flex h-10 items-center gap-2 rounded-full px-5 text-xs font-bold text-white transition hover:brightness-105"
          >
            <Plus size={16} />
            <span>فتح ملف فكرة</span>
          </Link>
        </div>
      </header>

      {/* Quick Shortcuts Pill Row */}
      <nav className="flex flex-wrap items-center gap-2" aria-label="اختصارات المكتب">
        {shortcuts.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className="glass-light-card dark:vision-card inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-bold text-slate-800 transition hover:-translate-y-0.5 dark:text-slate-100"
          >
            <Icon size={15} className="text-blue-600 dark:text-cyan-400" aria-hidden />
            <span>{label}</span>
            <ArrowUpLeft size={13} className="opacity-50" aria-hidden />
          </Link>
        ))}
      </nav>

      {error ? (
        <div className="flex items-start gap-3 rounded-[22px] border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-800 dark:text-rose-200" role="alert">
          <CircleAlert size={20} className="mt-0.5 shrink-0" />
          <div>
            <strong>لا يمكن تأكيد الحالة الحالية</strong>
            <p className="mt-0.5 text-xs">{error}</p>
            {data ? <small className="block opacity-80">المعروض أدناه آخر قراءة ناجحة؛ قد لا يكون محدثاً.</small> : null}
          </div>
        </div>
      ) : null}

      {!data && loading ? (
        <div className="glass-light-card dark:vision-card rounded-[24px] p-8 text-center text-sm font-semibold text-slate-600 dark:text-slate-300" role="status">
          جارٍ قراءة سجلات الشركة…
        </div>
      ) : null}

      {/* Real-Time KPI Counter Drilldown */}
      {data ? (
        <CounterDrilldown
          label="حالة العمل"
          counters={[
            {
              key: "decisions",
              label: "قرار ينتظر المراجعة",
              items: data.items?.decisions || [],
              total: data.counts.decisions,
              hint: "طلبات أكملت سلسلة المراجعة بلا إيقاف وتنتظر قرارك.",
              empty: "لا قرار ينتظرك الآن.",
            },
            {
              key: "returned",
              label: "معاد للأقسام",
              items: data.items?.returned || [],
              total: data.counts.returned ?? 0,
              hint: "أوقفتها المالية أو الحوكمة أو سلطان وأُعيدت لصاحبها للتصحيح. لا تنتظر قرارك.",
              empty: "لا شيء معاد للأقسام.",
            },
            {
              key: "blocked",
              label: "خطوة متوقفة",
              items: data.items?.blocked || [],
              total: data.counts.blocked,
              empty: "لا خطوات متوقفة.",
            },
            {
              key: "projects",
              label: "مشروع نشط",
              items: data.items?.projects || [],
              total: data.counts.projects,
              empty: "لا مشاريع نشطة.",
            },
            {
              key: "proof",
              label: "مهمة فعلية قيد المراجعة",
              items: data.items?.proof || [],
              total: data.counts.proof,
              empty: "لا مهام فعلية تنتظر المراجعة.",
            },
          ]}
        />
      ) : null}

      {/* Always-Visible 5-Stage Approval Chain Strip */}
      <section className="glass-light-card dark:vision-card rounded-[24px] p-5" aria-label="سلسلة الاعتماد الخماسية">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-blue-600 dark:text-cyan-400" />
            <h2 className="text-sm font-extrabold text-slate-950 dark:text-white">سلسلة الاعتماد المؤسسية (5 محطات)</h2>
          </div>
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            لا يصل للمالك إلا ما اجتاز المالية والحوكمة والرئيس التنفيذي
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {APPROVAL_CHAIN.map((stage, idx) => (
            <div
              key={stage.step}
              className={
                "rounded-2xl border p-3.5 " +
                (idx === 4
                  ? "border-blue-500/30 bg-blue-600/10 dark:border-cyan-400/35 dark:bg-cyan-400/15"
                  : "border-slate-200/80 bg-white/70 dark:border-white/10 dark:bg-white/[0.04]")
              }
            >
              <div className="flex items-center justify-between">
                <span className="font-num text-[11px] font-bold text-slate-500 dark:text-slate-400">{stage.step}</span>
                <span
                  className={
                    "font-num rounded-full px-2 py-0.5 text-[10px] font-extrabold " +
                    (stage.tier === "T3"
                      ? "bg-blue-600 text-white dark:bg-cyan-400 dark:text-slate-950"
                      : stage.tier === "T2"
                        ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                        : "bg-slate-200/80 text-slate-700 dark:bg-white/10 dark:text-slate-200")
                  }
                >
                  {stage.tier}
                </span>
              </div>
              <div className="mt-2 text-xs font-extrabold text-slate-950 dark:text-white">{stage.role}</div>
              <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">{stage.desc}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Main Bento Grid */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Primary Column (7 cols): Unified Decision Desk + Priority Dossier + Blockers */}
        <div className="space-y-6 xl:col-span-7">
          <DecisionDeskPanel />

          {data ? (
            <>
              {/* Featured Priority Owner Dossier (Dark Accent in Light / Vision Window in Dark) */}
              <section
                className="glass-dark-accent dark:vision-window rounded-[28px] p-6 text-white"
                aria-labelledby="priority-title"
              >
                <div className="flex items-center justify-between text-[11px] font-bold text-sky-300">
                  <span>01 / على مكتبك</span>
                  <span>الأقدم أولاً</span>
                </div>
                <h2 id="priority-title" className="mt-3 text-xl font-extrabold text-white">
                  {first ? first.title : "مساحة للخطوة التالية."}
                  {first?.duplicateCount && first.duplicateCount > 1 ? ` (مكرر ×${first.duplicateCount})` : ""}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-300">
                  {first
                    ? "هذا الطلب لم يصدر قراره بعد. راجع سياقه وتكلفته قبل الاعتماد."
                    : "لا توجد اعتمادات معلّقة في السجل. يمكنك مراجعة التنفيذ أو استكمال دراسة فكرة."}
                </p>
                {first ? (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3">
                    <div>
                      <span className="block text-[11px] text-slate-400">المبلغ المطلوب</span>
                      <strong className="font-num text-lg font-extrabold text-white">{money(first.amount)}</strong>
                    </div>
                    <small className="text-[11px] text-amber-300">اعتماد الطلب لا يعني صرف المبلغ</small>
                  </div>
                ) : null}
                <Link
                  href={first ? `/inbox?decision=${encodeURIComponent(first.id)}` : "/ideas"}
                  className="glow-cta-light dark:glow-cta-cyan mt-5 inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-xs font-bold text-white"
                >
                  <span>{first ? "فتح ملف القرار" : "مراجعة الأفكار"}</span>
                  <ArrowLeft size={15} />
                </Link>
              </section>

              {/* Blockers Register */}
              <section className="glass-light-card dark:vision-card rounded-[24px] p-5">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-base font-extrabold text-slate-950 dark:text-white">عوائق تحتاج متابعة</h2>
                  <Link href="/projects" className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 dark:text-cyan-300">
                    <span>كل المشاريع</span>
                    <ArrowUpLeft size={14} />
                  </Link>
                </div>
                {data.blockers.length ? (
                  <div className="space-y-2.5">
                    {data.blockers.map((task, index) => (
                      <Link
                        key={task.id}
                        href={task.project_id ? `/projects?project=${task.project_id}` : "/operations"}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white/75 p-3.5 transition hover:border-blue-400/50 dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-cyan-400/40"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="font-num flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-xs font-extrabold text-amber-700 dark:text-amber-300">
                            {String(index + 1).padStart(2, "0")}
                          </span>
                          <div className="min-w-0">
                            <strong className="block truncate text-sm font-bold text-slate-950 dark:text-white">
                              {task.title}
                            </strong>
                            <small className="block text-xs text-slate-500 dark:text-slate-400">
                              {task.status === "WAITING_FUNDING"
                                ? "بانتظار اعتماد التمويل"
                                : task.status === "ON_HOLD"
                                  ? "معلّقة وتحتاج مراجعة"
                                  : "متعطلة، افتح الخطوة لمعرفة سياقها"}
                            </small>
                          </div>
                        </div>
                        <ArrowUpLeft size={16} className="shrink-0 text-slate-400" />
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-2xl border border-dashed border-slate-300/80 p-5 text-center text-xs text-slate-500 dark:border-white/15 dark:text-slate-400">
                    لا تظهر خطوات معلّقة أو متوقفة في السجل.
                  </p>
                )}
              </section>
            </>
          ) : null}
        </div>

        {/* Secondary Column (5 cols): Governance Rings + Command Composer + Pipeline + Active Projects */}
        <aside className="space-y-6 xl:col-span-5">
          {/* Governance & Policy Health Bento Card */}
          <section className="glass-light-card dark:vision-card rounded-[24px] p-5" aria-label="صحة الحوكمة والسياسات">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-slate-950 dark:text-white">صحة السياسات والحوكمة</h2>
              <Link href="/policies" className="text-xs font-bold text-blue-600 dark:text-cyan-300">
                السياسات ←
              </Link>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {policies ? (
                <RingGauge
                  value={policies.approved}
                  max={policies.total}
                  label="السياسات المعتمدة"
                  accent="emerald"
                />
              ) : (
                <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-3.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 size={18} />
                  <span>بوابة قرار المالك مفعّلة</span>
                </div>
              )}
              {data ? (
                <RingGauge
                  value={data.stages.execution}
                  max={stageTotal}
                  label="الأفكار قيد التنفيذ"
                  accent="blue"
                />
              ) : null}
            </div>
          </section>

          <div id="chairman-command">
            <ChairmanCommandComposer />
          </div>

          {data ? (
            <>
              {/* Idea-to-Execution Pipeline with Real Proportional Bars */}
              <section className="glass-light-card dark:vision-card rounded-[24px] p-5">
                <div className="text-[11px] font-bold text-blue-600 dark:text-cyan-400">02 / من الفكرة إلى العمل</div>
                <h2 className="mt-1 text-base font-extrabold text-slate-950 dark:text-white">أين وصلنا؟</h2>

                <div className="mt-4 space-y-2.5">
                  {[
                    { label: "استكمال الدراسة", val: data.stages.study, color: "bg-slate-500" },
                    { label: "جاهزة للقرار", val: data.stages.decision, color: "bg-amber-500" },
                    { label: "معتمدة للتحويل", val: data.stages.approved, color: "bg-blue-600 dark:bg-cyan-400" },
                    { label: "مرتبطة بمشروع", val: data.stages.execution, color: "bg-emerald-500" },
                  ].map((bar) => (
                    <div key={bar.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">{bar.label}</span>
                        <span className="font-num font-bold text-slate-950 dark:text-white">{number.format(bar.val)}</span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${bar.color}`}
                          style={{ width: `${Math.round((bar.val / stageTotal) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-4">
                  <CounterDrilldown
                    compact
                    label="مراحل الأفكار"
                    counters={[
                      { key: "study", label: "استكمال الدراسة", items: data.items?.study || [], total: data.stages.study, empty: "لا أفكار قيد الدراسة." },
                      { key: "decision", label: "جاهزة للقرار", items: data.items?.decision || [], total: data.stages.decision, empty: "لا أفكار جاهزة للقرار." },
                      { key: "approved", label: "معتمدة للتحويل", items: data.items?.approved || [], total: data.stages.approved, empty: "لا أفكار معتمدة تنتظر التحويل." },
                      { key: "execution", label: "مرتبطة بمشروع", items: data.items?.execution || [], total: data.stages.execution, empty: "لا أفكار مرتبطة بمشروع." },
                    ]}
                  />
                </div>
              </section>

              {/* Active Projects */}
              <section className="glass-light-card dark:vision-card rounded-[24px] p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-base font-extrabold text-slate-950 dark:text-white">مشاريع نشطة</h2>
                  <Link href="/projects" aria-label="عرض كل المشاريع" className="text-blue-600 dark:text-cyan-300">
                    <ArrowUpLeft size={18} />
                  </Link>
                </div>
                {data.projects.length ? (
                  <div className="space-y-2.5">
                    {data.projects.map((project) => (
                      <Link
                        key={project.id}
                        href={`/projects?project=${project.id}`}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white/75 p-3.5 transition hover:border-blue-400/50 dark:border-white/10 dark:bg-white/[0.04]"
                      >
                        <div>
                          <small className="font-num block text-[11px] text-slate-500 dark:text-slate-400">
                            ملف / {project.project_number || "—"}
                          </small>
                          <strong className="text-sm font-bold text-slate-950 dark:text-white">{project.name}</strong>
                        </div>
                        <span className="font-num inline-flex items-center gap-1 text-xs font-bold text-blue-600 dark:text-cyan-300">
                          {money(project.budget)} <ArrowUpLeft size={14} />
                        </span>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">لا مشاريع نشطة مسجلة.</p>
                )}
              </section>
            </>
          ) : null}
        </aside>
      </div>

      {/* 6 Department Command Cards */}
      <section aria-label="بطاقات قيادة الأقسام الستة">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-extrabold text-slate-950 dark:text-white">غرف الأقسام التشغيلية (6)</h2>
          <Link href="/office" className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 dark:text-cyan-300">
            <span>فتح المكتب الحي</span>
            <ArrowUpLeft size={14} />
          </Link>
        </div>
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {DEPARTMENT_ROOMS.map((dept) => (
            <Link
              key={dept.href}
              href={dept.href}
              className="glass-light-card dark:vision-card flex items-center justify-between rounded-[22px] p-4 transition hover:-translate-y-0.5"
            >
              <div>
                <div className="text-sm font-extrabold text-slate-950 dark:text-white">{dept.name}</div>
                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{dept.lead}</div>
              </div>
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-600/10 text-blue-600 dark:bg-cyan-400/15 dark:text-cyan-300">
                <ArrowUpLeft size={15} />
              </span>
            </Link>
          ))}
        </div>
      </section>

      {data ? (
        <footer className="flex items-center justify-between border-t border-slate-200/75 pt-4 text-xs text-slate-500 dark:border-white/10 dark:text-slate-400">
          <span>قراءة مباشرة من سجلات الشركة</span>
          <span className="font-num">
            آخر تحديث:{" "}
            {new Intl.DateTimeFormat("ar-SA-u-nu-latn", { hour: "2-digit", minute: "2-digit" }).format(
              new Date(data.asOf)
            )}
          </span>
        </footer>
      ) : null}
    </main>
  );
}
