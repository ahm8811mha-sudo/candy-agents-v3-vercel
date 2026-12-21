"use client";

import { useState } from "react";
import styles from "./CommandTrackingPanel.module.css";

export type TrackingActorView = { id: string; name: string; role: string; since?: string; elapsedLabel?: string };
export type TimelineView = { at: string; actorId: string; actorName: string; actorRole: string; kind: string; label: string; note: string };
export type EmployeeNoteView = { at: string; actorId: string; actorName: string; actorRole: string; action: string; actionLabel: string; note: string; evidence: string | null };

export type CommandTrackingView = {
  referenceNumber?: string | null;
  currentHolder?: TrackingActorView;
  stageLabel?: string;
  expectedCompletionAt?: string | null;
  expectedCompletionSource?: "employee" | "due" | "closed";
  scheduleState?: "overdue" | "on_track" | "closed";
  scheduleLabel?: string;
  timeline?: TimelineView[];
  employeeNotes?: EmployeeNoteView[];
  closedAt?: string | null;
  status?: string;
};

const when = new Intl.DateTimeFormat("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export function formatRiyadh(iso?: string | null) {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? when.format(d) + " (بتوقيت الرياض)" : "—";
}

function LongText({ text, limit = 220 }: { text: string; limit?: number }) {
  const [open, setOpen] = useState(false);
  if (text.length <= limit) return <p>{text}</p>;
  return (
    <p>
      {open ? text : text.slice(0, limit).trimEnd() + "…"}{" "}
      <button type="button" className="ov-btn is-quiet" style={{ minHeight: 28, padding: "0 6px", fontSize: 12 }} onClick={() => setOpen(!open)}>{open ? "إخفاء" : "عرض المزيد"}</button>
    </p>
  );
}

export default function CommandTrackingPanel(props: CommandTrackingView) {
  const [copied, setCopied] = useState(false);
  const ref = props.referenceNumber || "";
  async function copy() {
    if (!ref) return;
    try {
      await navigator.clipboard.writeText(ref);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }
  const holder = props.currentHolder;
  const closed = props.scheduleState === "closed" || props.status === "CLOSED";
  const stateClass = closed ? styles.closed : props.scheduleState === "overdue" ? styles.overdue : styles.ontrack;
  const timeline = props.timeline || [];
  const notes = props.employeeNotes || [];
  return (
    <section className={styles.panel} aria-label={"تتبع المعاملة " + ref} data-testid="command-tracking">
      <div className={styles.head}>
        {ref ? (
          <button type="button" className={styles.ref} onClick={() => void copy()} title="اضغط لنسخ رقم المعاملة" aria-label={"رقم المعاملة " + ref + " — نسخ"}>
            <small>معاملة</small> <bdi>{ref}</bdi> <span aria-hidden>⧉</span>
          </button>
        ) : null}
        {copied ? <span className={styles.copied} role="status">تم النسخ</span> : null}
        {props.scheduleLabel ? <span className={stateClass} data-testid="schedule-state">{props.scheduleLabel}</span> : null}
      </div>
      <dl className={styles.grid} style={{ margin: 0 }}>
        <div className={styles.cell}>
          <dt>واقف عند الآن</dt>
          <dd>
            {closed ? "مغلق" : holder ? <>{holder.name}{holder.role ? <span className={styles.muted}> — {holder.role}</span> : null}</> : "—"}
            {props.stageLabel ? <span className={styles.stage}>{props.stageLabel}</span> : null}
            {!closed && holder?.elapsedLabel ? <div className={styles.muted}>منذ {holder.elapsedLabel} ({formatRiyadh(holder.since)})</div> : null}
          </dd>
        </div>
        <div className={styles.cell}>
          <dt>{closed ? "أُغلق في" : "موعد الإنجاز المتوقع"}</dt>
          <dd>
            {formatRiyadh(props.expectedCompletionAt)}
            {!closed ? <div className={styles.muted}>{props.expectedCompletionSource === "employee" ? "حدّده الموظف" : "حسب موعد الأمر المعتمد"}</div> : null}
          </dd>
        </div>
      </dl>
      <details className={styles.details}>
        <summary>مسار المعاملة — وين راح وش صار عليه ({timeline.length.toLocaleString("ar-SA-u-nu-latn")})</summary>
        {timeline.length ? (
          <ol className={styles.list}>
            {timeline.map((entry, index) => (
              <li key={entry.at + "-" + index} className={styles.item}>
                <strong>{entry.label}</strong>
                {entry.note ? <LongText text={entry.note} /> : null}
                <small>{formatRiyadh(entry.at)} · {entry.actorName}{entry.actorRole ? " — " + entry.actorRole : ""}</small>
              </li>
            ))}
          </ol>
        ) : <p className={styles.empty}>لا حركة مسجّلة بعد.</p>}
      </details>
      <details className={styles.details}>
        <summary>ملاحظات الموظفين ({notes.length.toLocaleString("ar-SA-u-nu-latn")})</summary>
        {notes.length ? (
          <ul className={styles.list}>
            {notes.map((note, index) => (
              <li key={note.at + "-" + index} className={styles.item + " " + styles.noteItem}>
                <strong>{note.actorName}{note.actorRole ? <span className={styles.muted}> — {note.actorRole}</span> : null} <span className={styles.stage}>{note.actionLabel}</span></strong>
                <LongText text={note.note} />
                {note.evidence ? <LongText text={"الدليل: " + note.evidence} /> : null}
                <small>{formatRiyadh(note.at)}</small>
              </li>
            ))}
          </ul>
        ) : <p className={styles.empty}>لا ملاحظات مسجّلة من الموظفين بعد.</p>}
      </details>
    </section>
  );
}
