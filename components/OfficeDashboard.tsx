"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Archive, RefreshCw } from "lucide-react";
import { splitCanceledProjects, NO_ACTIVE_PROJECTS_TEXT } from "@/lib/ui/canceledProjects";
import type { OfficeDashboard as Dashboard, Tone } from "@/lib/company/officeDashboard";
import styles from "./OfficeDashboard.module.css";

const POLL_MS = 60_000;
const num = new Intl.NumberFormat("ar-SA-u-nu-latn");
const dateFmt = new Intl.DateTimeFormat("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", day: "numeric", month: "short" });
const timeFmt = new Intl.DateTimeFormat("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", hour: "2-digit", minute: "2-digit" });
const money = (v: number | null) => (v == null ? "" : `${num.format(v)} ر.س`);
const DASH = "—";

/** "منذ ٣ أيام" from a date or ISO time; an em dash when there is no time. */
function since(iso: string | null): string {
  if (!iso) return DASH;
  const t = Date.parse(iso.length === 10 ? `${iso}T00:00:00+03:00` : iso);
  if (!Number.isFinite(t)) return DASH;
  const h = Math.floor((Date.now() - t) / 3_600_000);
  if (h < 1) return "منذ أقل من ساعة";
  if (h < 48) return `منذ ${num.format(h)} ساعة`;
  return `منذ ${num.format(Math.floor(h / 24))} يوماً`;
}
function when(iso: string | null): string {
  if (!iso) return DASH;
  const t = Date.parse(iso.length === 10 ? `${iso}T12:00:00+03:00` : iso);
  if (!Number.isFinite(t)) return DASH;
  return iso.length === 10 ? dateFmt.format(t) : `${dateFmt.format(t)} ${timeFmt.format(t)}`;
}
const toneClass = (tone: Tone) => styles[`tone_${tone}`];

function Delta({ value, unit }: { value: number | null; unit: string }) {
  if (value == null) return null;
  const sign = value > 0 ? "▲" : value < 0 ? "▼" : "＝";
  return <span className={styles.delta} title="مقارنة بلقطة الأسبوع الماضي">{sign} {value === 0 ? "بلا تغيير" : `${num.format(Math.abs(value))}${unit}`} عن الأسبوع الماضي</span>;
}

export default function OfficeDashboard({openPlan}:{openPlan?:()=>void}) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  // Cancelled projects are a read-only archive behind their own icon; the main list shows the rest.
  const [showCanceled, setShowCanceled] = useState(false);
  const { current: currentProjects, canceled: canceledProjects } = useMemo(() => splitCanceledProjects(data?.projects ?? []), [data]);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/company/office/dashboard", { cache: "no-store" });
      if (res.status===401 || res.status===403) {setData(null);throw new Error("انتهت الجلسة. سجّل الدخول مجدداً.");}
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "تعذر قراءة لوحة العمليات.");
      setData(json as Dashboard);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر قراءة لوحة العمليات.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState==="visible") void load(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  return <section className={styles.board} dir="rtl" aria-labelledby="ops-title">
    <header className={styles.head}>
      <div>
        <h1 id="ops-title" className={styles.title}>لوحة العمليات</h1>
        <p className={styles.sub}>من سجلات الشركة الفعلية. لا رقم بلا مصدر{data ? ` · آخر تحديث ${timeFmt.format(new Date(data.asOf))} بتوقيت الرياض` : ""}.</p>
      </div>
      {data?.company?.startDate ? <p className={styles.sub} data-testid="company-start">بداية الشركة: {when(data.company.startDate)} · المشاريع والأفكار السابقة ملغاة بقرار المالك وتبقى أرشيفاً للقراءة فقط.</p> : null}
      <button type="button" className={styles.btn} onClick={() => void load()} disabled={loading}><RefreshCw size={14} aria-hidden /> تحديث</button>
    </header>
    <ul className={styles.legend} aria-label="دليل الألوان">
      <li><i className={styles.dot + " " + styles.tone_ok} aria-hidden />على المسار أو منجز</li>
      <li><i className={styles.dot + " " + styles.tone_wait} aria-hidden />ينتظر أو موقوف بقرار</li>
      <li><i className={styles.dot + " " + styles.tone_late} aria-hidden />متأخر أو معطل</li>
    </ul>
    {error ? <p className={styles.alert} role="alert">{error}</p> : null}
    {!data && !error ? <p className={styles.muted}>جارٍ التحميل…</p> : null}
    {data ? <>
      {/* 1. KPI strip */}
      <div className={styles.kpis} role="list" aria-label="المؤشرات الرئيسية">
        {data.kpis.map((k) => <a key={k.key} href={k.href} role="listitem" className={`${styles.kpi} ${toneClass(k.tone)}`} title={k.hint} data-kpi={k.key}>
          <span className={styles.kpiLabel}>{k.label}</span>
          <strong className={styles.kpiValue}>{k.value == null ? DASH : `${num.format(k.value)}${k.unit}`}</strong>
          <Delta value={k.delta} unit={k.unit} />
        </a>)}
      </div>
      {!data.history.baselineDate ? <p className={styles.note}>المقارنة الأسبوعية تظهر بعد تراكم سبعة أيام من اللقطات اليومية.</p> : <p className={styles.note}>المقارنة مع لقطة {when(data.history.baselineDate)}.</p>}

      <nav className={styles.shortcuts} aria-label="أقسام لوحة العمليات">
        <a href="#office-action">يحتاج إجراء منك</a>
        <a href="#office-stuck">طابور المتعثر</a>
        <a href="#office-projects">المشاريع وخطواتها</a>
        <Link href="/office?view=plan" onNavigate={event=>{if(openPlan){event.preventDefault();openPlan();}}}>غرف المكتب الحي</Link>
        <Link href="/office/store" data-testid="office-store-admin-link">إدارة المتجر والهوامش</Link>
        <a href="https://dw0hc9-ru.myshopify.com" target="_blank" rel="noopener noreferrer" data-testid="office-storefront-link">واجهة المتجر للعملاء (شوبيفاي)</a>
        <a href="https://admin.shopify.com/store/dw0hc9-ru" target="_blank" rel="noopener noreferrer" data-testid="office-shopify-admin-link">لوحة تحكم شوبيفاي</a>
      </nav>
      <div className={styles.queues}>
      {/* 2. Needs action */}
      <section id="office-action" className={styles.panel} aria-labelledby="ops-action">
        <header className={styles.panelHead}><h2 id="ops-action">يحتاج إجراء منك</h2><span className={styles.count}>{num.format(data.needsAction.length)}</span></header>
        {data.needsAction.length ? <ul className={styles.list}>{data.needsAction.map((a) => <li key={`${a.kind}-${a.id}`} className={`${styles.row} ${styles.tone_wait}`}>
          <div className={styles.rowMain}><strong>{a.title}</strong><span className={styles.muted}>{a.detail}{a.amountSAR != null ? ` · ${money(a.amountSAR)}` : ""} · {since(a.since)}</span></div>
          <div className={styles.rowLinks}><Link className={styles.cta} href={a.href}>{a.hrefLabel}</Link>{a.secondaryHref ? <Link className={styles.link} href={a.secondaryHref}>{a.secondaryLabel}</Link> : null}</div>
        </li>)}</ul> : <p className={styles.empty}>لا شيء ينتظرك الآن. <Link className={styles.link} href="/decisions">ملف القرارات</Link></p>}
      </section>

      {/* 4. Stuck queue */}
      <section id="office-stuck" className={styles.panel} aria-labelledby="ops-stuck">
        <header className={styles.panelHead}><h2 id="ops-stuck">طابور المتعثر</h2><span className={styles.count}>{num.format(data.stuck.length)}</span></header>
        {data.stuck.length ? <ul className={styles.list}>{data.stuck.map((s) => <li key={`${s.kind}-${s.id}`} className={`${styles.row} ${toneClass(s.tone)}`} data-reason={s.reason}>
          <div className={styles.rowMain}>
            <span className={`${styles.badge} ${toneClass(s.tone)}`}>{s.reasonLabel}</span>
            <strong>{s.title}</strong>
            <span className={styles.muted}>{s.projectNumber != null ? `مشروع #${s.projectNumber} · ` : ""}المسؤول: {s.ownerName} · {since(s.since)}</span>
            {s.note ? <span className={styles.holdNote}>«{s.note}»</span> : null}
            <span className={styles.muted}>{s.escalation}{s.deadline ? ` · الموعد: ${when(s.deadline)}` : ""}</span>
          </div>
          <div className={styles.rowLinks}><Link className={styles.link} href={s.href}>{s.hrefLabel}</Link></div>
        </li>)}</ul> : <p className={styles.empty}>لا شيء متعثر.</p>}
      </section>

      </div>

      {/* 5. Drill-down */}
      <section id="office-projects" className={styles.panel} aria-labelledby="ops-projects">
        <header className={styles.panelHead}>
          <h2 id="ops-projects">المشاريع وخطواتها</h2>
          <div className={styles.headActions}>
            {canceledProjects.length > 0 ? <button type="button" className={styles.archiveBtn} aria-expanded={showCanceled} aria-controls="office-canceled-projects" aria-label={`المشاريع الملغية (${num.format(canceledProjects.length)}) — أرشيف للقراءة فقط`} title="المشاريع الملغية (أرشيف للقراءة فقط)" data-testid="office-canceled-toggle" onClick={() => setShowCanceled((v) => !v)}>
              <Archive size={15} aria-hidden /><span className={styles.archiveCount}>{num.format(canceledProjects.length)}</span>
            </button> : null}
            <Link className={styles.link} href="/projects">كل المشاريع</Link>
          </div>
        </header>
        {currentProjects.length ? <ul className={styles.list} data-testid="office-current-projects">{currentProjects.map((p) => <li key={p.id} className={`${styles.project} ${toneClass(p.tone)}`}>
          <details>
            <summary>
              <span className={styles.projTop}><strong>{p.number != null ? `#${p.number} ` : ""}{p.name}</strong><span className={styles.badge + " " + (p.active ? styles.tone_ok : styles.tone_none)}>{p.statusLabel}</span></span>
              <span className={styles.bar} aria-label={`التقدم ${p.progress}%`}><i style={{ width: `${Math.max(0, Math.min(100, p.progress))}%` }} /></span>
              <span className={styles.muted}>{p.archived ? `${p.archiveNote || "ملغى بأمر المالك"} · أرشيف للقراءة فقط · الميزانية المعتمدة 0 ر.س` : null}{p.archived ? null : `${num.format(p.progress)}% · ${num.format(p.counts.done)}/${num.format(p.counts.total)} منجزة`}{p.archived ? null : p.counts.overdue ? ` · ${num.format(p.counts.overdue)} متأخرة` : ""}{p.counts.stuck ? ` · ${num.format(p.counts.stuck)} موقوفة` : ""}</span>
            </summary>
            <ul className={styles.steps}>{p.steps.map((s) => <li key={s.id} className={toneClass(s.tone)}>
              <i className={`${styles.dot} ${toneClass(s.tone)}`} aria-hidden />
              <span className={styles.stepMain}><span>{s.title}</span><span className={styles.muted}>{s.statusLabel} · {s.ownerName}{s.dueDate ? ` · الموعد ${when(s.dueDate)}` : ""}</span>{s.holdNote ? <span className={styles.holdNote}>«{s.holdNote}»</span> : null}</span>
              <Link className={styles.link} href={s.href}>{s.hrefLabel}</Link>
            </li>)}</ul>
            {p.spend.length ? <ul className={styles.steps}>{p.spend.map((s) => <li key={s.id} className={s.stuck ? styles.tone_late : styles.tone_wait}><i className={`${styles.dot} ${s.stuck ? styles.tone_late : styles.tone_wait}`} aria-hidden /><span className={styles.stepMain}><span>طلب صرف: {s.subject}</span><span className={styles.muted}>{money(s.amountSAR)} · عند {s.holderName}</span></span><Link className={styles.link} href={s.href}>ملف الصرف</Link></li>)}</ul> : null}
            <p className={styles.projLinks}><Link className={styles.cta} href={p.href}>افتح المشروع</Link><Link className={styles.link} href="/decisions">قرارات المشاريع</Link></p>
          </details>
        </li>)}</ul> : <p className={styles.empty}>{NO_ACTIVE_PROJECTS_TEXT}</p>}
        {showCanceled && canceledProjects.length > 0 ? <div id="office-canceled-projects" className={styles.archivePanel} data-testid="office-canceled-projects">
          <p className={styles.archiveTitle}><Archive size={14} aria-hidden /> المشاريع الملغية ({num.format(canceledProjects.length)}) · أرشيف للقراءة فقط</p>
          <ul className={styles.list}>{canceledProjects.map((p) => <li key={p.id} className={`${styles.project} ${toneClass(p.tone)}`}>
          <details>
            <summary>
              <span className={styles.projTop}><strong>{p.number != null ? `#${p.number} ` : ""}{p.name}</strong><span className={styles.badge + " " + (p.active ? styles.tone_ok : styles.tone_none)}>{p.statusLabel}</span></span>
              <span className={styles.bar} aria-label={`التقدم ${p.progress}%`}><i style={{ width: `${Math.max(0, Math.min(100, p.progress))}%` }} /></span>
              <span className={styles.muted}>{p.archived ? `${p.archiveNote || "ملغى بأمر المالك"} · أرشيف للقراءة فقط · الميزانية المعتمدة 0 ر.س` : null}{p.archived ? null : `${num.format(p.progress)}% · ${num.format(p.counts.done)}/${num.format(p.counts.total)} منجزة`}{p.archived ? null : p.counts.overdue ? ` · ${num.format(p.counts.overdue)} متأخرة` : ""}{p.counts.stuck ? ` · ${num.format(p.counts.stuck)} موقوفة` : ""}</span>
            </summary>
            <ul className={styles.steps}>{p.steps.map((s) => <li key={s.id} className={toneClass(s.tone)}>
              <i className={`${styles.dot} ${toneClass(s.tone)}`} aria-hidden />
              <span className={styles.stepMain}><span>{s.title}</span><span className={styles.muted}>{s.statusLabel} · {s.ownerName}{s.dueDate ? ` · الموعد ${when(s.dueDate)}` : ""}</span>{s.holdNote ? <span className={styles.holdNote}>«{s.holdNote}»</span> : null}</span>
              <Link className={styles.link} href={s.href}>{s.hrefLabel}</Link>
            </li>)}</ul>
            {p.spend.length ? <ul className={styles.steps}>{p.spend.map((s) => <li key={s.id} className={s.stuck ? styles.tone_late : styles.tone_wait}><i className={`${styles.dot} ${s.stuck ? styles.tone_late : styles.tone_wait}`} aria-hidden /><span className={styles.stepMain}><span>طلب صرف: {s.subject}</span><span className={styles.muted}>{money(s.amountSAR)} · عند {s.holderName}</span></span><Link className={styles.link} href={s.href}>ملف الصرف</Link></li>)}</ul> : null}
            <p className={styles.projLinks}><Link className={styles.cta} href={p.href}>افتح المشروع</Link><Link className={styles.link} href="/decisions">قرارات المشاريع</Link></p>
          </details>
        </li>)}</ul>
        </div> : null}
      </section>
    </> : null}
  </section>;
}
