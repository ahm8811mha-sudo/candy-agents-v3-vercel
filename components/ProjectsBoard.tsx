"use client";

/**
 * Project management.
 *
 * Until now an approved decision produced a project row that nobody could open:
 * the dashboard counted projects and tasks as two numbers and that was the whole
 * of it. This is the missing surface — every project, its steps, who owns each
 * one, what is late, and one honest progress number.
 *
 * Honest is the operative word. A step that has to happen in the real world (a
 * registration, a payment, a signed contract) is never counted as done because
 * an agent wrote the paperwork; it counts only once the owner confirms it, with
 * the proof recorded. So the bar reads lower than a naive one would, and that is
 * the point.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FolderKanban,
  Loader2,
  RefreshCw,
  Check,
  Play,
  ShieldCheck,
  AlertTriangle,
  CalendarClock,
  Search,
  Archive,
} from "lucide-react";
import type { ChairmanCategory, HonestySummary, TaskExecutionState } from "@/lib/company/executionHonesty";
import { chairmanActionLabels, executionStateLabels } from "@/lib/company/executionHonesty";
import Link from "next/link";
import ExecutionProofForm from "./ExecutionProofForm";
import ExecutionProofView from "./ExecutionProofView";
import WorkAttachmentsPanel from "./WorkAttachmentsPanel";
import type { WorkAttachmentMeta } from "@/lib/company/workAttachments";
import { roleLabel, statusLabel } from "@/lib/i18n/arLabels";
import { LIFECYCLE_STAGE_LABELS, type ProjectLifecycleStage } from "@/lib/company/projectGates";
import { isCanceledProject, splitCanceledProjects, NO_ACTIVE_PROJECTS_TEXT } from "@/lib/ui/canceledProjects";
import canceledStyles from "./CanceledProjects.module.css";

type ProjectTask = {
  id: string;
  title: string;
  detail: string;
  status: string;
  priority: string | null;
  ownerRole: string | null;
  dueDate: string | null;
  overdue: boolean;
  progress: number;
  executionKind: "INTERNAL" | "REAL_WORLD";
  state: TaskExecutionState;
  /** How the owner's confirmation was proven; null until confirmed. */
  proof: { proofId: string | null; files: number; note: string | null } | null;
  /** The employee who owns the step and the deliverable they handed in. */
  agent?: string;
  output?: string | null;
  outputBy?: string | null;
  outputAt?: string | null;
  outputSources?: string[];
  /** Owner-execution policy (5/12): the Chairman category, and whether the step now waits on him for it. */
  requiresChairman?: ChairmanCategory | null;
  awaitingChairman?: ChairmanCategory | null;
  waitingOn?: string;
  evidence?: { by: string; doneOn: string | null; summary: string; links: string[]; files: string[]; notes?: string | null; closedStep?: boolean; reviewedBy: string | null } | null;
  acceptanceCriteria?: string[];
  dueRule?: { text: string; stage: string; workingDaysAfterReply: number; decisionNote?: string | null } | null;
  preparedMessage?: string | null;
};

const AGENT_NAMES: Record<string, string> = {
  sultan: "سلطان", abdulrahman: "عبدالرحمن", noura: "نورة", fahad: "فهد", sara: "سارة", khalid: "خالد",
  majed: "ماجد", rased: "راصد", ameen: "أمين", hares: "حارس", diwan: "ريان", it: "It", lama: "لمى",
};

type Project = {
  id: string;
  name: string;
  status: string;
  lifecycleStage?: ProjectLifecycleStage;
  projectNumber: number | null;
  createdAt: string | null;
  budgetSAR: number | null;
  budget?: { state: "APPROVED" | "NOT_APPROVED" | "PENDING" | "NONE" | "CANCELLED" | "UNBACKED"; backed?: boolean; requestedSAR: number; approvedSAR: number; label: string };
  summary: HonestySummary;
  overdueCount: number;
  /** Set when the owner cancelled the project: the archive note, shown read-only. */
  cancelNote?: string | null;
  attachments?: WorkAttachmentMeta[];
  tasks: ProjectTask[];
};

const sar = new Intl.NumberFormat("ar-SA-u-nu-latn", { style: "currency", currency: "SAR", maximumFractionDigits: 0 });

/** Steps are grouped by what the owner has to do about them, not by raw status. */
const GROUPS: Array<{ key: string; label: string; states: TaskExecutionState[] }> = [
  { key: "owner", label: "تنتظر إجراءك (صرف أو إرسال خارجي أو توقيع)", states: ["PLAN_READY"] },
  { key: "blocked", label: "متوقفة على اعتماد أو تمويل", states: ["WAITING_FUNDING", "BLOCKED", "ON_HOLD"] },
  { key: "active", label: "قيد التنفيذ لدى المسؤولين", states: ["IN_PROGRESS"] },
  { key: "done", label: "منتهية", states: ["REAL_DONE", "INTERNAL_DONE"] },
  { key: "cancelled", label: "ملغاة بأمر المالك (أرشيف للقراءة فقط)", states: ["CANCELLED"] },
];

export default function ProjectsBoard() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [configured, setConfigured] = useState(true);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // Cancelled projects are a read-only archive behind their own icon; the main list shows the rest.
  const [showCanceled, setShowCanceled] = useState(false);
  const [decisions, setDecisions] = useState<Array<{ id: string; title: string; amountSAR: number | null; status: string; approvalStatus: string; fileHref: string; project: { id: string } | null }>>([]);
  useEffect(() => {
    fetch("/api/company/decisions-file", { cache: "no-store" }).then((res) => res.json()).then((json) => { if (json?.ok) setDecisions(json.decisions || []); }).catch(() => undefined);
  }, []);
  const [busyTask, setBusyTask] = useState<string | null>(null);
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const [proofFor, setProofFor] = useState<string | null>(null);
  const [outputFor, setOutputFor] = useState<string | null>(null);
  const [taskError, setTaskError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/projects", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "تعذر تحميل المشاريع.");
      setProjects(json.projects || []);
      setConfigured(json.configured !== false);
      setMessage(json.message || "");
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تحميل المشاريع.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const { current: currentProjects, canceled: canceledProjects } = useMemo(() => splitCanceledProjects(projects), [projects]);
  const archiveView = showCanceled && canceledProjects.length > 0;

  // Deep links from the decision desk and the idea board open a project directly.
  // A link to a cancelled project opens the cancelled archive so the project is still reachable.
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("project");
    if (requested) setSelectedId(requested);
  }, []);
  useEffect(() => {
    if (!selectedId) return;
    const target = projects.find((project) => project.id === selectedId);
    if (target && isCanceledProject(target)) setShowCanceled(true);
  }, [projects, selectedId]);

  const shown = useMemo(() => {
    const pool = archiveView ? canceledProjects : currentProjects;
    const needle = query.trim();
    if (!needle) return pool;
    return pool.filter((project) => project.name.includes(needle) || project.tasks.some((task) => task.title.includes(needle)));
  }, [archiveView, canceledProjects, currentProjects, query]);

  const selected = useMemo(
    () => shown.find((project) => project.id === selectedId) || shown[0] || null,
    [shown, selectedId]
  );

  const portfolio = useMemo(() => {
    const waitingOwner = currentProjects.reduce((sum, p) => sum + p.summary.planReady, 0);
    const overdue = currentProjects.reduce((sum, p) => sum + p.overdueCount, 0);
    const waitingFunding = currentProjects.reduce((sum, p) => sum + p.summary.waitingFunding, 0);
    return { count: currentProjects.length, waitingOwner, overdue, waitingFunding };
  }, [currentProjects]);

  async function updateTask(task: ProjectTask, status: string, progressPercent: number) {
    setBusyTask(task.id);
    setTaskError("");
    try {
      const res = await fetch("/api/tasks/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: task.id, status, progressPercent }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        // The database proof gate refuses to close an unconfirmed real-world
        // step; surface it as the instruction it is, not as a failure.
        setTaskError(json.message || "تعذر تحديث الخطوة.");
        if (json.code === "OWNER_CONFIRMATION_REQUIRED") setConfirmFor(task.id);
        return;
      }
      await load();
    } catch {
      setTaskError("تعذر تحديث الخطوة.");
    } finally {
      setBusyTask(null);
    }
  }

  async function approveSend(task: ProjectTask) {
    setBusyTask(task.id);
    setTaskError("");
    try {
      const res = await fetch("/api/projects/steps/approve-send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId: task.id }) });
      const json = await res.json();
      if (!res.ok || !json.ok) { setTaskError(json.message || "تعذر اعتماد الإرسال."); return; }
      await load();
    } catch {
      setTaskError("تعذر اعتماد الإرسال.");
    } finally {
      setBusyTask(null);
    }
  }

  return (
    <main className="page-wrap">
      <header className="page-head">
        <div>
          <h1>المشاريع التنفيذية</h1>
          <p className="page-sub">
            كل مشروع نشأ عن قرار معتمد، بخطواته ومسؤوليها ومواعيدها. ينفّذ كل موظف خطواته ويغلقها بدليل، ويراجعها سلطان أو قائد المشروع بعد الإنجاز. لا ينتظرك إلا الصرف والإرسال الخارجي باسمك والتوقيع القانوني.
          </p>
        </div>
        <div className={canceledStyles.headActions}>
        {canceledProjects.length > 0 && (
          <button
            type="button"
            className={`secondary-btn btn-sm ${canceledStyles.archiveBtn} ${archiveView ? canceledStyles.archiveBtnOn : ""}`}
            aria-pressed={archiveView}
            aria-controls="projects-canceled-archive"
            aria-label={`المشاريع الملغية (${canceledProjects.length.toLocaleString("ar-SA-u-nu-latn")}) — أرشيف للقراءة فقط`}
            title="المشاريع الملغية (أرشيف للقراءة فقط)"
            data-testid="projects-canceled-toggle"
            onClick={() => { setShowCanceled((v) => !v); setSelectedId(null); }}
          >
            <Archive size={15} aria-hidden />
            <span className={canceledStyles.archiveCount}>{canceledProjects.length.toLocaleString("ar-SA-u-nu-latn")}</span>
          </button>
        )}
        <button className="secondary-btn btn-sm" onClick={() => void load()} aria-label="تحديث">
          {loading ? <Loader2 className="spin" size={14} /> : <RefreshCw size={14} />} تحديث
        </button>
        </div>
      </header>

      <div className="decide-summary">
        <div><b>{portfolio.count}</b><small>مشروع قائم</small></div>
        <div className={portfolio.waitingOwner ? "is-warn" : ""}><b>{portfolio.waitingOwner}</b><small>خطوة تنتظر إجراءك</small></div>
        <div className={portfolio.overdue ? "is-late" : ""}><b>{portfolio.overdue}</b><small>خطوة متأخرة</small></div>
        <div><b>{portfolio.waitingFunding}</b><small>بانتظار التمويل</small></div>
      </div>

      {!configured && message && <p className="notice">{message}</p>}
      {error && <p className="notice error">{error}</p>}

      {loading && (
        <div className="delivery-panel" style={{ padding: 24, textAlign: "center" }}>
          <Loader2 className="spin" size={24} style={{ color: "var(--muted)" }} />
        </div>
      )}

      {!loading && !error && projects.length === 0 && configured && (
        <div className="empty-state" style={{ minHeight: 160 }}>
          <FolderKanban size={30} />
          <strong>لا توجد مشاريع بعد</strong>
          <span>يظهر المشروع هنا فور اعتماد قرار في مركز القرار أو تحويل فكرة معتمدة إلى مشروع.</span>
        </div>
      )}

      {!loading && !error && projects.length > 0 && currentProjects.length === 0 && !archiveView && (
        <div className="empty-state" style={{ minHeight: 120 }} data-testid="projects-no-active">
          <FolderKanban size={30} />
          <strong>{NO_ACTIVE_PROJECTS_TEXT}</strong>
          <span>المشاريع الملغية محفوظة في أرشيف للقراءة فقط، وتفتحها من أيقونة الأرشيف أعلى الصفحة.</span>
        </div>
      )}

      {projects.length > 0 && (currentProjects.length > 0 || archiveView) && (
        <>
          <label className="decide-search decide-search--wide">
            <Search size={15} aria-hidden />
            <input
              className="input"
              type="search"
              value={query}
              placeholder="ابحث في المشاريع والخطوات…"
              aria-label="ابحث في المشاريع والخطوات"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>

          {archiveView && (
            <p id="projects-canceled-archive" className={canceledStyles.archiveNote} role="note" data-testid="projects-canceled-note">
              <Archive size={14} aria-hidden /> المشاريع الملغية ({canceledProjects.length.toLocaleString("ar-SA-u-nu-latn")}) · أرشيف للقراءة فقط. اضغط أيقونة الأرشيف مرة أخرى للعودة إلى المشاريع النشطة.
            </p>
          )}

          <div className="decide-desk">
            <div className="decide-queue" role="listbox" aria-label={archiveView ? "قائمة المشاريع الملغية" : "قائمة المشاريع"} data-testid={archiveView ? "projects-canceled-list" : "projects-current-list"}>
              {shown.length === 0 && (
                <p className="notice">{query.trim() ? "لا نتائج مطابقة للبحث." : archiveView ? "لا توجد مشاريع ملغية." : NO_ACTIVE_PROJECTS_TEXT}</p>
              )}
              {shown.map((project) => (
                <button
                  key={project.id}
                  role="option"
                  aria-selected={selected?.id === project.id}
                  className={`decide-row ${selected?.id === project.id ? "is-open" : ""}`}
                  onClick={() => setSelectedId(project.id)}
                >
                  <span className="decide-row__top">
                    <b>{project.name}</b>
                    <em>{project.summary.honestProgress}%</em>
                  </span>
                  <span className="project-bar" aria-hidden>
                    <span style={{ width: `${project.summary.honestProgress}%` }} />
                  </span>
                  <span className="decide-row__meta">
                    {project.summary.totalTasks} خطوة · {project.summary.planReady} تنتظر إجراءك
                  </span>
                  {project.overdueCount > 0 && (
                    <span className="decide-row__late"><AlertTriangle size={13} /> {project.overdueCount} متأخرة</span>
                  )}
                </button>
              ))}
            </div>

            <div className="decide-detail">
              {selected && (
                <article className="bento-card" style={{ gap: 16 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                    <div>
                      <span className="bento-kicker">
                        {selected.projectNumber ? `مشروع #${selected.projectNumber}` : "مشروع"} · {statusLabel(selected.status)}
                        {selected.lifecycleStage ? ` · ${LIFECYCLE_STAGE_LABELS[selected.lifecycleStage]}` : ""}
                        {selected.createdAt ? ` · أُنشئ ${new Date(selected.createdAt).toLocaleDateString("ar-SA-u-nu-latn")}` : ""}
                      </span>
                      <h2 className="decide-detail__title">{selected.name}</h2>
                    </div>
                    <Link
                      href={`/projects/${selected.id}`}
                      className="btn primary"
                      style={{ textDecoration: "none", whiteSpace: "nowrap" }}
                      data-testid="open-project-lifecycle-link"
                    >
                      فتح لوحة المشروع والاعتماد
                    </Link>
                  </div>
                  {selected.status.toUpperCase() === "CANCELLED" && (
                    <p className="notice" role="note">{selected.cancelNote || "ملغى بأمر المالك 5/12/2026 — بداية جديدة"} · أرشيف للقراءة فقط، الميزانية المعتمدة 0 ر.س.</p>
                  )}

                  <div className="project-progress">
                    <div className="project-progress__head">
                      <b>{selected.summary.honestProgress}%</b>
                      <small>
                        اكتمال فعلي: {selected.summary.internalDone} عمل داخلي منجز و{selected.summary.realWorldConfirmed} خطوة فعلية منفّذة بدليل
                        من {selected.summary.totalTasks} خطوة
                      </small>
                    </div>
                    <span className="project-bar project-bar--lg" aria-hidden>
                      <span style={{ width: `${selected.summary.honestProgress}%` }} />
                    </span>
                    {selected.summary.planReady > 0 && (
                      <p className="project-progress__note">
                        {selected.summary.planReady} خطوة جهّزها المسؤولون وتنتظر إجراءك (صرف أو إرسال خارجي أو توقيع)، فلا تُحتسب ضمن النسبة حتى تتم.
                      </p>
                    )}
                  </div>

                  {selected.budget ? <p className="notice">{selected.budget.label}</p> : null}

                  {selected.budgetSAR ? (
                    <div className="decide-detail__facts">
                      <span><small>الميزانية المعتمدة</small><b>{sar.format(selected.budget ? selected.budget.approvedSAR : selected.budgetSAR)}</b></span>
                      <span><small>الخطوات المتأخرة</small><b>{selected.overdueCount}</b></span>
                      <span><small>بانتظار التمويل</small><b>{selected.summary.waitingFunding}</b></span>
                    </div>
                  ) : null}

                  <WorkAttachmentsPanel attachments={selected.attachments || []} />

                  <section className="task-group" aria-label="قرارات المشروع">
                    <h3 className="task-group__title">قرارات المشروع</h3>
                    {decisions.filter((d) => d.project?.id === selected.id).length ? decisions.filter((d) => d.project?.id === selected.id).map((d) => (
                      <div key={d.id} className="task-row"><div className="task-row__main"><b>{d.title}</b><small className="task-row__meta">{d.approvalStatus === "APPROVED" ? "معتمد" : d.approvalStatus === "REJECTED" ? (selected.budget?.state === "NOT_APPROVED" && selected.status.toUpperCase() !== "REJECTED" ? "مرفوض — المشروع أُعيد تفعيله بلا صرف" : "مرفوض") : d.status}{d.amountSAR ? ` · ${sar.format(d.amountSAR)}` : ""}</small></div><div className="task-row__actions"><Link className="text-action" href={d.fileHref}>ملف القرار</Link></div></div>
                    )) : <p className="notice">لا قرارات صرف مرتبطة بهذا المشروع.</p>}
                  </section>

                  {taskError && <p className="notice error">{taskError}</p>}

                  {selected.tasks.length === 0 && (
                    <p className="notice">لا توجد خطوات مسجّلة لهذا المشروع بعد.</p>
                  )}

                  {GROUPS.map((group) => {
                    const groupTasks = selected.tasks.filter((task) => group.states.includes(task.state));
                    if (groupTasks.length === 0) return null;
                    return (
                      <section key={group.key} className="task-group">
                        <h3 className="task-group__title">{group.label} ({groupTasks.length})</h3>
                        {groupTasks.map((task) => (
                          <div key={task.id} className={`task-row ${task.overdue ? "is-overdue" : ""}`}>
                            <div className="task-row__main">
                              <b>{task.title}</b>
                              {task.detail && <small className="task-row__detail">{task.detail}</small>}
                              <small className="task-row__meta">
                                {executionStateLabels[task.state]}
                                {task.agent ? ` · المسؤول: ${AGENT_NAMES[task.agent] || task.agent}` : task.ownerRole ? ` · ${roleLabel(task.ownerRole)}` : ""}
                                {task.dueDate ? ` · الاستحقاق ${String(task.dueDate).slice(0, 10)}` : ""}
                                {task.executionKind === "REAL_WORLD" ? " · أثر فعلي" : ""}
                              </small>
                              {task.executionKind === "REAL_WORLD" && task.state === "IN_PROGRESS" && task.waitingOn && (
                                <small className="task-row__meta">{task.waitingOn}{task.requiresChairman ? ` · بعد التجهيز: ${chairmanActionLabels[task.requiresChairman]}` : ""}</small>
                              )}
                              {task.acceptanceCriteria && task.acceptanceCriteria.length > 0 && (
                                <ul className="task-row__sources" aria-label="معايير القبول">
                                  {task.acceptanceCriteria.map((c) => <li key={c}>{c}</li>)}
                                </ul>
                              )}
                              {task.dueRule && (
                                <small className="task-row__meta">موعد مرتبط بحدث: {task.dueRule.text}</small>
                              )}
                              {task.state === "PLAN_READY" && task.awaitingChairman === "external_send" && task.preparedMessage && (
                                <div className="decide-panel task-row__output"><small className="task-row__meta">الرسالة الجاهزة للإرسال</small><div style={{ whiteSpace: "pre-wrap", lineHeight: 1.8 }}>{task.preparedMessage}</div></div>
                              )}
                              {task.state === "PLAN_READY" && task.evidence && (
                                <small className="task-row__proof">ما أعدّه {AGENT_NAMES[task.evidence.by] || task.evidence.by}{task.evidence.doneOn ? ` (${task.evidence.doneOn})` : ""}: {task.evidence.summary}
                                  {task.evidence.links.map((link) => /^https?:\/\//.test(link) ? <a key={link} href={link} target="_blank" rel="noreferrer"> · رابط</a> : null)}
                                  {task.evidence.files.length ? ` · ملفات: ${task.evidence.files.join("، ")}` : ""}
                                </small>
                              )}
                              {task.state === "REAL_DONE" && task.evidence && (
                                <small className="task-row__proof">
                                  نفّذها {AGENT_NAMES[task.evidence.by] || task.evidence.by}{task.evidence.doneOn ? ` في ${task.evidence.doneOn}` : ""}: {task.evidence.summary}
                                  {task.evidence.reviewedBy ? ` · راجعها ${AGENT_NAMES[task.evidence.reviewedBy] || task.evidence.reviewedBy}` : " · بانتظار مراجعة سلطان أو قائد المشروع"}
                                  {task.evidence.links.map((link) => /^https?:\/\//.test(link) ? <a key={link} href={link} target="_blank" rel="noreferrer"> · رابط</a> : null)}
                                </small>
                              )}
                              {task.overdue && (
                                <small className="task-row__late"><CalendarClock size={13} /> تجاوزت موعد الاستحقاق</small>
                              )}
                              {task.output && (
                                <button className="text-action" aria-expanded={outputFor === task.id} onClick={() => setOutputFor(outputFor === task.id ? null : task.id)}>
                                  {outputFor === task.id ? "إخفاء المخرج" : `عرض المخرج${task.outputBy ? ` (${AGENT_NAMES[task.outputBy] || task.outputBy})` : ""}`}
                                </button>
                              )}
                              {task.output && outputFor === task.id && (
                                <div className="decide-panel task-row__output">
                                  <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.8 }}>{task.output}</div>
                                  {task.outputSources && task.outputSources.length > 0 && (
                                    <ul className="task-row__sources">
                                      {task.outputSources.map((source) => (
                                        <li key={source}>{/^https?:\/\//.test(source) ? <a href={source} target="_blank" rel="noreferrer">{source}</a> : source}</li>
                                      ))}
                                    </ul>
                                  )}
                                  {task.outputAt && <small className="task-row__meta">سُلِّم {task.outputAt.slice(0, 10)}</small>}
                                </div>
                              )}
                            </div>

                            <div className="task-row__actions">
                              {task.state === "IN_PROGRESS" && task.executionKind === "INTERNAL" && (
                                <>
                                  {task.progress < 50 && (
                                    <button className="ghost-btn btn-sm" disabled={busyTask === task.id} onClick={() => updateTask(task, "IN_PROGRESS", 50)}>
                                      <Play size={14} /> بدء
                                    </button>
                                  )}
                                  <button className="secondary-btn btn-sm" disabled={busyTask === task.id} onClick={() => updateTask(task, "DONE", 100)}>
                                    {busyTask === task.id ? <Loader2 className="spin" size={14} /> : <Check size={14} />} إنهاء
                                  </button>
                                </>
                              )}
                              {task.state === "PLAN_READY" && task.awaitingChairman === "external_send" && (
                                <button className="primary-btn btn-sm" disabled={busyTask === task.id} onClick={() => approveSend(task)}>
                                  {busyTask === task.id ? <Loader2 className="spin" size={14} /> : <ShieldCheck size={14} />} {chairmanActionLabels.external_send}
                                </button>
                              )}
                              {task.state === "PLAN_READY" && task.awaitingChairman && task.awaitingChairman !== "external_send" && (
                                <button
                                  className="primary-btn btn-sm"
                                  disabled={busyTask === task.id}
                                  aria-expanded={confirmFor === task.id}
                                  onClick={() => {
                                    setConfirmFor(confirmFor === task.id ? null : task.id);
                                    setTaskError("");
                                  }}
                                >
                                  <ShieldCheck size={14} /> {chairmanActionLabels[task.awaitingChairman]}
                                </button>
                              )}
                              {task.state === "REAL_DONE" && task.proof?.proofId && (
                                <button
                                  className="text-action"
                                  aria-expanded={proofFor === task.id}
                                  onClick={() => setProofFor(proofFor === task.id ? null : task.id)}
                                >
                                  {proofFor === task.id ? "إخفاء الإثبات" : `الإثبات: ${task.proof.files} مستند`}
                                </button>
                              )}
                            </div>

                            {task.state === "REAL_DONE" && task.proof && !task.proof.proofId && (
                              <small className="task-row__proof">بلا مستند{task.proof.note ? `: ${task.proof.note}` : ""}</small>
                            )}

                            {confirmFor === task.id && (
                              <div className="decide-panel task-row__confirm">
                                <ExecutionProofForm
                                  taskId={task.id}
                                  onConfirmed={async () => {
                                    setConfirmFor(null);
                                    await load();
                                  }}
                                />
                              </div>
                            )}

                            {proofFor === task.id && task.proof?.proofId && (
                              <div className="decide-panel task-row__confirm">
                                <ExecutionProofView proofId={task.proof.proofId} />
                              </div>
                            )}
                          </div>
                        ))}
                      </section>
                    );
                  })}
                </article>
              )}
            </div>
          </div>
        </>
      )}
    </main>
  );
}
