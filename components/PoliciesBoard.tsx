"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import styles from "./Minutes.module.css";
import { dayText, num, policyStatus } from "./MinutesFormat";

type Row = { id: string; department: string; departmentName: string; exists: boolean; title?: string; status?: string; version?: number; approvedVersion?: number | null; awaitingChairman?: boolean; authorName?: string; updatedAt?: string };

/** One policy per department, with its status. Sorted so what waits on the chairman is first. */
export default function PoliciesBoard() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const load = () => fetch("/api/company/policies", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (!live) return; if (j.ok) { setRows(j.policies); setError(""); } else setError(j.error || "تعذر قراءة السياسات."); }).catch(() => live && setError("تعذر قراءة السياسات."));
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => { live = false; window.clearInterval(timer); };
  }, []);
  const rank = (r: Row) => (r.awaitingChairman ? 0 : r.status === "APPROVED" ? 3 : r.exists ? 1 : 4);
  const sorted = rows ? [...rows].sort((a, b) => rank(a) - rank(b)) : null;
  const count = (f: (r: Row) => boolean) => (rows ? num.format(rows.filter(f).length) : "…");
  return <section className={styles.board} dir="rtl" aria-labelledby="policies-title">
    <header className={styles.head}>
      <h1 id="policies-title" className={styles.title}>سياسات الشركة</h1>
      <p className={styles.sub}>سياسة لكل إدارة: مسودة، ثم مدققة، ثم معتمدة. الاعتماد النهائي لك وحدك من هذه الصفحة. <Link className={styles.link} href="/meetings">محاضر الاجتماعات</Link></p>
    </header>
    <ul className={styles.chips} aria-label="ملخص">
      <li>بانتظار اعتمادك: {count((r) => Boolean(r.awaitingChairman))}</li><li>معتمدة: {count((r) => r.status === "APPROVED")}</li><li>قيد الإعداد: {count((r) => r.exists && r.status !== "APPROVED" && !r.awaitingChairman)}</li><li>لم تبدأ: {count((r) => !r.exists)}</li>
    </ul>
    {error ? <p className={styles.alert} role="alert">{error}</p> : null}
    {!sorted && !error ? <p className={styles.sub}>جارٍ التحميل…</p> : null}
    {sorted ? <ul className={styles.list}>{sorted.map((r) => {
      const s = r.exists ? policyStatus(r.status || "DRAFT", Boolean(r.awaitingChairman)) : { label: "لم تبدأ", tone: styles.tone_none };
      const inner = <>
        <span className={styles.badge}>{s.label}</span>
        <span className={styles.cardTitle}>{r.departmentName}{r.title ? `: ${r.title}` : ""}</span>
        <span className={styles.muted}>{r.exists ? `الإصدار ${num.format(r.version || 1)}${r.approvedVersion ? ` · المعتمد ${num.format(r.approvedVersion)}` : ""} · أعدّها ${r.authorName} · ${dayText(r.updatedAt)}` : "لم تُرفع مسودة لهذه الإدارة بعد."}</span>
      </>;
      return <li key={r.department}>{r.exists ? <Link href={`/policies/${encodeURIComponent(r.id)}`} className={`${styles.card} ${s.tone}`}>{inner}</Link> : <div className={`${styles.card} ${s.tone}`}>{inner}</div>}</li>;
    })}</ul> : null}
  </section>;
}
