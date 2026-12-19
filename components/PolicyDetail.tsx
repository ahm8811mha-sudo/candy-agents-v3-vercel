"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import styles from "./Minutes.module.css";
import { PolicyText, dayText, num, policyStatus, timeText } from "./MinutesFormat";

type Version = { id: string; version: number; title: string; content: string; note: string | null; authorName: string; createdAt: string };
type Detail = {
  nextReviewerName?:string|null;
  checks?:Array<{version:number;name:string;at:string;note?:string}>;
  policy: { id: string; departmentName: string; title: string; status: string; version: number; approvedVersion: number | null; content: string; submittedAt: string | null; approvedBy: string | null; approvedAt: string | null; reviewedAt: string | null; chairmanNote: string | null; updatedAt: string };
  effective: Pick<Version,"title" | "content" | "version"> | null;
  versions: Version[]; authorName: string; reviewedByName: string | null; meeting: { id: string; title: string; meetingDate: string } | null; awaitingChairman: boolean; canApprove: boolean;
};

/** One policy: its text, where it came from, its versions, and (for the chairman only) approve or send back. */
export default function PolicyDetail({ id }: { id: string }) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const load = useCallback(() => fetch(`/api/company/policies/${encodeURIComponent(id)}`, { cache: "no-store" }).then((r) => r.json()).then((j) => { if (j.ok) { setData(j); setError(""); } else setError(j.error || "تعذر قراءة السياسة."); }).catch(() => setError("تعذر قراءة السياسة.")), [id]);
  useEffect(() => { void load(); }, [load]);
  async function decide(action: "approve" | "return") {
    if (!data) return;
    setBusy(true); setMessage("");
    try {
      const res = await fetch(`/api/company/policies/${encodeURIComponent(id)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, version: data.policy.version, note: note.trim() || undefined }) });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "تعذر حفظ القرار.");
      setMessage(action === "approve" ? "اعتُمدت السياسة." : "أُعيدت السياسة للتعديل مع ملاحظتك."); setNote(""); await load();
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "تعذر حفظ القرار."); }
    finally { setBusy(false); }
  }
  const p = data?.policy;
  const s = p ? policyStatus(p.status, data!.awaitingChairman) : null;
  return <article className={styles.board} dir="rtl" aria-labelledby="policy-title">
    <Link className={styles.crumb} href="/policies">← كل السياسات</Link>
    {error ? <p className={styles.alert} role="alert">{error}</p> : null}
    {!data && !error ? <p className={styles.sub}>جارٍ التحميل…</p> : null}
    {data && p && s ? <>
      <header className={styles.head}>
        <span className={`${styles.badge} ${s.tone}`}>{s.label}</span>
        <h1 id="policy-title" className={styles.title}>{p.departmentName}: {p.title}</h1>
        <p className={styles.sub}>الإصدار {num.format(p.version)}{p.approvedVersion && p.approvedVersion !== p.version ? ` · المعتمد المعمول به ${num.format(p.approvedVersion)}` : ""} · أعدّها {data.authorName}{data.reviewedByName && !data.checks?.length ? ` · دقّقها ${data.reviewedByName}` : ""}</p>
        {data.checks?.filter(r=>r.version===p.version).map(r=><p className={styles.sub} key={r.name}>دقّقها {r.name} · {timeText(r.at)} {r.note}</p>)}
        {data.nextReviewerName && <p className={styles.sub}>بانتظار تدقيق {data.nextReviewerName}</p>}
        {data.meeting ? <p className={styles.sub}>خرجت من اجتماع: <Link className={styles.link} href={`/meetings/${encodeURIComponent(data.meeting.id)}`}>{data.meeting.title}</Link> ({dayText(data.meeting.meetingDate)})</p> : null}
        {p.status === "APPROVED" ? <p className={styles.sub}>اعتمدها {p.approvedBy} · {timeText(p.approvedAt)}</p> : null}
        {p.chairmanNote ? <p className={styles.alert}>ملاحظة الرئيس: {p.chairmanNote}</p> : null}
      </header>
      {data.awaitingChairman && !data.canApprove ? <p className={styles.sub} role="status">هذه السياسة تنتظر اعتماد رئيس مجلس الإدارة من جلسته داخل الموقع.</p> : null}
      {data.canApprove ? <section className={styles.approve} aria-labelledby="approve-title">
        <h2 id="approve-title" style={{ margin: 0, fontSize: 16 }}>قرارك على هذه السياسة</h2>
        <label className={styles.muted} htmlFor="p-note">ملاحظة (مطلوبة عند الإعادة للتعديل)</label>
        <textarea id="p-note" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className={styles.actions}>
          <button type="button" className={styles.cta} disabled={busy} onClick={() => void decide("approve")}>اعتماد السياسة</button>
          <button type="button" className={styles.btn} disabled={busy || note.trim().length < 5} onClick={() => void decide("return")}>إعادة للتعديل</button>
        </div>
        {message ? <p className={styles.muted} role="status">{message}</p> : null}
      </section> : message ? <p className={styles.muted} role="status">{message}</p> : null}
      {p.approvedVersion && !data.effective ? <p className={styles.alert}>تعذّر التحقق من نص الإصدار النافذ في سجل النسخ.</p> : null}
      {data.effective && p.status !== "APPROVED" ? <section className={styles.panel}><h2>النص النافذ · الإصدار {data.effective.version}</h2><PolicyText text={data.effective.content} /></section> : null}
      <section className={styles.panel} aria-labelledby="pol-text"><h2 id="pol-text">{p.status === "APPROVED" ? "نص السياسة المعتمدة" : "النص المقترح للمراجعة"}</h2><PolicyText text={p.content} /></section>
      <section className={`${styles.panel} ${styles.versions}`} aria-labelledby="pol-versions"><h2 id="pol-versions">الإصدارات <span className={styles.count}>{num.format(data.versions.length)}</span></h2>
        {data.versions.map((v) => <details key={v.id}><summary>الإصدار {num.format(v.version)} · {v.authorName} · {timeText(v.createdAt)}{v.note ? ` · ${v.note}` : ""}</summary>{data.checks?.filter(r=>r.version===v.version).map(r=><p className={styles.sub} key={r.name}>دقّقها {r.name} · {timeText(r.at)} {r.note}</p>)}<PolicyText text={v.content} /></details>)}
      </section>
    </> : null}
  </article>;
}
