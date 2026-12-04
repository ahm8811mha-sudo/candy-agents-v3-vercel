import type { ReactNode } from "react";
import styles from "./Minutes.module.css";

export const num = new Intl.NumberFormat("ar-SA-u-nu-latn");
const dayFmt = new Intl.DateTimeFormat("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", weekday: "short", day: "numeric", month: "long", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const dayText = (value?: string | null) => { if (!value) return ""; const d = new Date(value.length === 10 ? `${value}T12:00:00+03:00` : value); return Number.isNaN(d.getTime()) ? "" : dayFmt.format(d); };
export const timeText = (value?: string | null) => { if (!value) return ""; const d = new Date(value); return Number.isNaN(d.getTime()) ? "" : `${timeFmt.format(d)} (الرياض)`; };

export const policyStatus = (status: string, awaiting: boolean) =>
  status === "APPROVED" ? { label: "معتمدة", tone: styles.tone_ok } : status === "REVIEWED" ? { label: awaiting ? "مدققة · بانتظار اعتمادك" : "مدققة", tone: styles.tone_wait } : { label: "مسودة", tone: styles.tone_none };

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part.startsWith("`") && part.endsWith("`") ? <code key={i}>{part.slice(1, -1)}</code> : part);
}

/** Small, safe markdown subset for policy text: headings, bullets, numbered lines, bold. No raw HTML is ever rendered. */
export function PolicyText({ text }: { text: string }) {
  const blocks: ReactNode[] = []; let items: string[] = []; let ordered = false;
  const flush = () => { if (items.length) { const Tag = ordered ? "ol" : "ul"; blocks.push(<Tag key={`l${blocks.length}`}>{items.map((t, i) => <li key={i}>{inline(t)}</li>)}</Tag>); items = []; } };
  for (const line of text.split("\n")) {
    const t = line.trim();
    const heading = t.match(/^#{1,4}\s+(.*)$/); const bullet = t.match(/^[-*]\s+(.*)$/); const number = t.match(/^\d+[.)]\s+(.*)$/);
    if (heading) { flush(); blocks.push(<h3 key={blocks.length}>{inline(heading[1])}</h3>); }
    else if (bullet || number) { const isOrdered = Boolean(number); if (items.length && isOrdered !== ordered) flush(); ordered = isOrdered; items.push((bullet || number)![1]); }
    else if (t) { flush(); blocks.push(<p key={blocks.length}>{inline(t)}</p>); }
    else flush();
  }
  flush();
  return <div className={styles.doc}>{blocks}</div>;
}
