"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import styles from "./Minutes.module.css";
import { PolicyText } from "./MinutesFormat";

type Data = { meetingId: string; meetingTitle: string; label: string; content: string | null };

/** A meeting attachment whose text is stored on the site. */
export default function AttachmentView({ meetingId, attachmentId }: { meetingId: string; attachmentId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    fetch(`/api/company/meetings/${encodeURIComponent(meetingId)}/attachments/${encodeURIComponent(attachmentId)}`, { cache: "no-store" })
      .then((r) => r.json()).then((j) => { if (!live) return; if (j.ok) setData(j); else setError(j.error || "تعذر قراءة المرفق."); })
      .catch(() => live && setError("تعذر قراءة المرفق."));
    return () => { live = false; };
  }, [meetingId, attachmentId]);
  return <article className={styles.board} dir="rtl" aria-labelledby="att-title">
    <Link className={styles.crumb} href={`/meetings/${encodeURIComponent(meetingId)}`}>← {data ? data.meetingTitle : "الاجتماع"}</Link>
    {error ? <p className={styles.alert} role="alert">{error}</p> : null}
    {!data && !error ? <p className={styles.sub}>جارٍ التحميل…</p> : null}
    {data ? <>
      <header className={styles.head}><h1 id="att-title" className={styles.title}>{data.label}</h1><p className={styles.sub}>مرفق اجتماع</p></header>
      <section className={styles.panel}>{data.content ? <PolicyText text={data.content} /> : <p className={styles.empty}>لم يُرفع نص هذا المرفق بعد.</p>}</section>
    </> : null}
  </article>;
}
