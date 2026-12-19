"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import styles from "./Minutes.module.css";
import { dayText, num, policyStatus } from "./MinutesFormat";

type Row = { schedule?: { state: string; due: string | null; trigger: string | null }; id: string; department: string; departmentName: string; exists: boolean; title?: string; status?: string; version?: number; approvedVersion?: number | null; awaitingChairman?: boolean; authorName?: string; updatedAt?: string };

/** One policy per department, with its status. Sorted so what waits on the chairman is first. */
export default function PoliciesBoard() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [onlyAction, setOnlyAction] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const load = () => fetch("/api/company/policies", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (!live) return; if (j.ok) { setRows(j.policies); setError(""); } else setError(j.error || "تعذر قراءة السياسات."); }).catch(() => live && setError("تعذر قراءة السياسات."));
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => { live = false; window.clearInterval(timer); };
  }, []);
  const attention = (r: Row) => Boolean(r.awaitingChairman || !r.approvedVersion || ["changed","due","unknown"].includes(r.schedule?.state || ""));
  const rank = (r: Row) => (r.awaitingChairman ? 0 : r.status === "APPROVED" ? 3 : r.exists ? 1 : 4);
  const sorted = rows ? rows.filter(r => !onlyAction || attention(r)).sort((a, b) => rank(a) - rank(b)) : null;
  const count = (f: (r: Row) => boolean) => (rows ? num.format(rows.filter(f).length) : "…");
  return <section className={styles.board} dir="rtl" aria-labelledby="policies-title">
    <header className={styles.head}>
      <h1 id="policies-title" className={styles.title}>سياسات الشركة</h1>
      <p className={styles.sub}>سياسة لكل إدارة: مسودة، ثم مدققة، ثم معتمدة. الاعتماد النهائي لك وحدك من هذه الصفحة. <Link className={styles.link} href="/meetings">محاضر الاجتماعات</Link></p>
    </header>
    <ul className={styles.chips} aria-label="ملخص">
      <li>بانتظار اعتمادك: {count((r) => Boolean(r.awaitingChairman))}</li><li>نافذة: {count((r) => Boolean(r.approvedVersion))}</li><li>قيد الإعداد: {count((r) => r.exists && r.status !== "APPROVED" && !r.awaitingChairman)}</li><li>لم تبدأ: {count((r) => !r.exists)}</li>
    </ul>
    <section className={styles.panel} aria-label="متابعة السياسات">
      <h2>جدول المراجعة</h2>
      <p className={styles.sub}>يُحسب الموعد من آخر اعتماد بتوقيت الرياض. أي تغيير جوهري قد يستدعي مراجعة مبكرة. تظل النسخة النافذة سارية أثناء إعداد التعديل.</p>
      <label><input type="checkbox" checked={onlyAction} onChange={e => setOnlyAction(e.target.checked)} /> عرض ما يحتاج متابعة فقط ({count(attention)})</label>
      {onlyAction && !error && sorted?.length === 0 && <p role="status" className={styles.sub}>لا توجد مراجعات مستحقة أو تغييرات تحتاج مطابقة.</p>}
    </section>
    {error ? <p className={styles.alert} role="alert">{error}</p> : null}
    {!sorted && !error ? <p className={styles.sub}>جارٍ التحميل…</p> : null}
    {sorted ? <ul className={styles.list}>{sorted.map((r) => {
      const s = r.exists ? policyStatus(r.status || "DRAFT", Boolean(r.awaitingChairman)) : { label: "لم تبدأ", tone: styles.tone_none };
      const inner = <>
        <span className={styles.badge}>{s.label}</span>
        {r.schedule?.state === "changed" && <strong>تغيّر الإصدار المعتمد. راجع مطابقة النظام للسياسة الجديدة.</strong>}
        {r.schedule?.state === "unknown" && <strong>تاريخ الاعتماد غير متاح</strong>}
        <span className={styles.cardTitle}>{r.departmentName}{r.title ? `: ${r.title}` : ""}</span>
        {r.schedule?.trigger && <span>{r.schedule.due ? (r.schedule.state === "due" ? "مراجعة مستحقة " : "المراجعة القادمة ") + r.schedule.due + " أو عند " : "تُراجع عند "}{r.schedule.trigger}</span>}
        <span className={styles.muted}>{r.exists ? `الإصدار ${num.format(r.version || 1)}${r.approvedVersion ? ` · المعتمد ${num.format(r.approvedVersion)}` : ""} · أعدّها ${r.authorName} · ${dayText(r.updatedAt)}` : "لم تُرفع مسودة لهذه الإدارة بعد."}</span>
      </>;
      return <li key={r.department}>{r.exists ? <Link href={`/policies/${encodeURIComponent(r.id)}`} className={`${styles.card} ${s.tone}`}>{inner}</Link> : <div className={`${styles.card} ${s.tone}`}>{inner}</div>}</li>;
    })}</ul> : null}
  </section>;
}
