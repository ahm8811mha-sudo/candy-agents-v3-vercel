"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import styles from "./Minutes.module.css";
import { dayText, num } from "./MinutesFormat";

type Row = { id: string; title: string; meetingDate: string; status: "OPEN" | "CLOSED"; attendees: string[]; contributions: number; decisions: number };

/** Team meetings: the list Ahmad reads. Each row opens the full minutes. */
export default function MeetingsBoard() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [available, setAvailable] = useState(true);
  useEffect(() => {
    let live = true;
    const load = () => fetch("/api/company/meetings", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (live && j.ok) { setRows(j.meetings || []); setAvailable(Boolean(j.meetingsAvailable)); } }).catch(() => undefined);
    void load();
    const timer = window.setInterval(() => void load(), 20_000);
    return () => { live = false; window.clearInterval(timer); };
  }, []);
  return <section className={styles.board} dir="rtl" aria-labelledby="team-meetings">
    <header className={styles.head}>
      <h1 id="team-meetings" className={styles.title}>محاضر اجتماعات الفريق</h1>
      <p className={styles.sub}>كل اجتماع بجدول أعماله ومداخلات كل موظف وقراراته. <Link className={styles.link} href="/policies">سياسات الشركة</Link></p>
    </header>
    <div className={styles.panel}>
      <h2>اجتماعات الفريق <span className={styles.count}>{rows ? num.format(rows.length) : "…"}</span></h2>
      {!available ? <p className={styles.empty}>سجل اجتماعات الفريق غير جاهز بعد.</p> : null}
      {rows && available && !rows.length ? <p className={styles.empty}>لا اجتماعات مسجلة بعد.</p> : null}
      {rows?.length ? <ul className={styles.list}>{rows.map((m) => <li key={m.id}>
        <Link href={`/meetings/${encodeURIComponent(m.id)}`} className={`${styles.card} ${m.status === "OPEN" ? styles.tone_wait : styles.tone_ok}`}>
          <span className={styles.badge}>{m.status === "OPEN" ? "جارٍ الآن" : "مغلق"}</span>
          <span className={styles.cardTitle}>{m.title}</span>
          <span className={styles.muted}>{dayText(m.meetingDate)} · {num.format(m.attendees.length)} حاضر · {num.format(m.contributions)} مداخلة · {num.format(m.decisions)} قرار</span>
        </Link>
      </li>)}</ul> : null}
    </div>
  </section>;
}
