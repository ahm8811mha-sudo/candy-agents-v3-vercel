"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import styles from "./Minutes.module.css";
import { isOpenableUrl } from "@/lib/company/attachments";
import { PolicyText, dayText, num, policyStatus, timeText } from "./MinutesFormat";

type Entry = { id: string; agentId: string; body: string; agendaItem: number | null; attachments: Array<{ label: string; url: string }>; createdAt: string };
type Detail = {
  meeting: { id: string; title: string; meetingDate: string; status: "OPEN" | "CLOSED"; location: string | null; agenda: string[]; attendees: string[]; summary: string | null; minutes: string | null; attachments: Array<{ id?: string; label: string; url: string }>; createdBy: string; closedAt: string | null };
  contributions: Entry[]; decisions: Entry[]; names: Record<string, string>;
  policies: Array<{ id: string; departmentName: string; title: string; status: string; version: number; awaitingChairman: boolean }>;
};

/** One meeting's minutes. While the meeting is open the page refreshes itself, so Ahmad can watch it happen. */
export default function MeetingDetail({ id }: { id: string }) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const open = data?.meeting.status === "OPEN";
  useEffect(() => {
    let live = true;
    const load = () => fetch(`/api/company/meetings/${encodeURIComponent(id)}`, { cache: "no-store" }).then((r) => r.json()).then((j) => { if (!live) return; if (j.ok) { setData(j); setError(""); } else setError(j.error || "تعذر قراءة الاجتماع."); }).catch(() => live && setError("تعذر قراءة الاجتماع."));
    void load();
    if (data && !open) return () => { live = false; };
    const timer = window.setInterval(() => void load(), 10_000);
    return () => { live = false; window.clearInterval(timer); };
  }, [id, open, data === null]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = (key: string) => data?.names[key] || key;
  const m = data?.meeting;
  return <article className={styles.board} dir="rtl" aria-labelledby="meeting-title">
    <Link className={styles.crumb} href="/meetings">← كل الاجتماعات</Link>
    {error ? <p className={styles.alert} role="alert">{error}</p> : null}
    {!data && !error ? <p className={styles.sub}>جارٍ التحميل…</p> : null}
    {data && m ? <>
      <header className={styles.head}>
        <span className={`${styles.badge} ${m.status === "OPEN" ? styles.tone_wait : styles.tone_ok}`}>{m.status === "OPEN" ? "جارٍ الآن" : "مغلق"}</span>
        <h1 id="meeting-title" className={styles.title}>{m.title}</h1>
        <p className={styles.sub}>{dayText(m.meetingDate)}{m.location ? ` · ${m.location}` : ""} · رئاسة {name(m.createdBy)}{m.closedAt ? ` · أُغلق ${timeText(m.closedAt)}` : ""}</p>
        {open ? <p className={styles.live} role="status">يتحدّث تلقائياً أثناء الاجتماع.</p> : null}
      </header>
      <section className={styles.panel} aria-labelledby="m-att"><h2 id="m-att">الحضور <span className={styles.count}>{num.format(m.attendees.length)}</span></h2>
        {m.attendees.length ? <ul className={styles.chips}>{m.attendees.map((a) => <li key={a}>{name(a)}</li>)}</ul> : <p className={styles.empty}>لم يُسجَّل حضور بعد.</p>}</section>
      {m.agenda.length ? <section className={styles.panel} aria-labelledby="m-agenda"><h2 id="m-agenda">جدول الأعمال</h2><ol className={styles.agenda}>{m.agenda.map((a, i) => <li key={i}>{a}</li>)}</ol></section> : null}
      <section className={styles.panel} aria-labelledby="m-contrib"><h2 id="m-contrib">مداخلات الموظفين <span className={styles.count}>{num.format(data.contributions.length)}</span></h2>
        {data.contributions.length ? data.contributions.map((e) => <div key={e.id} className={styles.entry}>
          <div className={styles.entryHead}><strong>{name(e.agentId)}</strong><span className={styles.muted}>{e.agendaItem ? `البند ${num.format(e.agendaItem)} · ` : ""}{timeText(e.createdAt)}</span></div>
          <p className={styles.body}>{e.body}</p>
          {e.attachments.length ? <ul className={styles.chips}>{e.attachments.map((a, i) => <li key={`${a.url}-${i}`}>{isOpenableUrl(a.url) ? <Link className={styles.link} href={a.url}>{a.label}</Link> : <>{a.label} — <span className={styles.muted}>ملف غير مرفوع بعد</span></>}</li>)}</ul> : null}
        </div>) : <p className={styles.empty}>{open ? "لم يتكلم أحد بعد." : "لا مداخلات."}</p>}
      </section>
      <section className={styles.panel} aria-labelledby="m-dec"><h2 id="m-dec">القرارات <span className={styles.count}>{num.format(data.decisions.length)}</span></h2>
        {data.decisions.length ? data.decisions.map((e) => <div key={e.id} className={`${styles.entry} ${styles.decision}`}><p className={styles.body}>{e.body}</p><span className={styles.muted}>{name(e.agentId)} · {timeText(e.createdAt)}</span></div>) : <p className={styles.empty}>لا قرارات مسجلة بعد.</p>}
      </section>
      {m.summary || m.minutes ? <section className={styles.panel} aria-labelledby="m-min"><h2 id="m-min">المحضر</h2>{m.summary ? <p className={styles.body}>{m.summary}</p> : null}{m.minutes ? <PolicyText text={m.minutes} /> : null}</section> : null}
      {data.policies.length ? <section className={styles.panel} aria-labelledby="m-pol"><h2 id="m-pol">سياسات خرجت من هذا الاجتماع <span className={styles.count}>{num.format(data.policies.length)}</span></h2>
        <ul className={styles.list}>{data.policies.map((p) => { const s = policyStatus(p.status, p.awaitingChairman); return <li key={p.id}><Link href={`/policies/${encodeURIComponent(p.id)}`} className={`${styles.card} ${s.tone}`}><span className={styles.badge}>{s.label}</span><span className={styles.cardTitle}>{p.departmentName}: {p.title}</span><span className={styles.muted}>الإصدار {num.format(p.version)}</span></Link></li>; })}</ul></section> : null}
      {m.attachments.length ? <section className={styles.panel} aria-labelledby="m-files"><h2 id="m-files">المرفقات</h2>
        <ul className={styles.list}>{m.attachments.map((a, i) => <li key={`${a.id || a.url}-${i}`} className={styles.entry}>{isOpenableUrl(a.url) ? <Link className={styles.link} href={a.url}>{a.label}</Link> : <><strong>{a.label}</strong><span className={styles.muted}>ملف غير مرفوع بعد</span></>}</li>)}</ul></section> : null}
    </> : null}
  </article>;
}
