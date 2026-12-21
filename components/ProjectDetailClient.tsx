"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileText,
  Lock,
  Mail,
  MessageSquarePlus,
  Phone,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Unlock,
  UserPlus,
  Users,
} from "lucide-react";
import WorkAttachmentsPanel from "./WorkAttachmentsPanel";
import type { ProjectDetailPayload, ProjectDetailStep } from "@/lib/company/projectLifecycle";
import {
  CONTACT_CATEGORY_LABELS,
  LIFECYCLE_STAGE_LABELS,
  ORVANTA_EMPLOYEE_OPTIONS,
  type ContactCategory,
  type ProjectLifecycleStage,
} from "@/lib/company/projectGates";
import styles from "./ProjectDetail.module.css";

type TabKey = "summary" | "tasks" | "contacts" | "attachments";

const AGENT_NAMES: Record<string, string> = Object.fromEntries(
  ORVANTA_EMPLOYEE_OPTIONS.map((e) => [e.id, e.name]),
);
AGENT_NAMES.owner = "أحمد (المالك)";
AGENT_NAMES.it = "It";

function formatRiyadh(iso: string | null | undefined): string {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("ar-SA-u-nu-latn", {
      timeZone: "Asia/Riyadh",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function stageBadgeClass(stage: ProjectLifecycleStage): string {
  if (stage === "IN_EXECUTION") return styles.stageExecution;
  if (stage === "REVISION_REQUESTED") return styles.stageRevision;
  if (stage === "COMPLETED") return styles.stageCompleted;
  return styles.stageStudy;
}

function sanitizeWaNumber(raw: string): string {
  return raw.replace(/[^0-9]/g, "");
}

export default function ProjectDetailClient({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<ProjectDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>("summary");

  // Quick inline panels
  const [showNoteForm, setShowNoteForm] = useState(false);
  const [noteBody, setNoteBody] = useState("");
  const [showRevisionForm, setShowRevisionForm] = useState(false);
  const [revAgent, setRevAgent] = useState("sultan");
  const [revInstruction, setRevInstruction] = useState("");

  // Task filter + override UI
  const [agentFilter, setAgentFilter] = useState<string>("ALL");
  const [overrideStepId, setOverrideStepId] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState("");

  // Add contact form
  const [showContactForm, setShowContactForm] = useState(false);
  const [contactCategory, setContactCategory] = useState<ContactCategory>("vendor");
  const [contactName, setContactName] = useState("");
  const [contactRole, setContactRole] = useState("");
  const [contactResp, setContactResp] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactWa, setContactWa] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactChannelNote, setContactChannelNote] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "تعذر تحميل المشروع.");
      setProject(data.project);
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر تحميل المشروع.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = useCallback(
    async (payload: Record<string, unknown>, successMsg: string) => {
      setBusy(true);
      setError(null);
      setFeedback(null);
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/actions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || "تعذر تنفيذ الإجراء.");
        }
        setFeedback(successMsg);
        await load();
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : "تعذر تنفيذ الإجراء.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [load, projectId],
  );

  const handleApproveStudy = () =>
    void runAction(
      { action: "approve_study" },
      "تم اعتماد الدراسة والانتقال إلى التنفيذ الفعلي (اعتماد تشغيلي 0 ر.س)، وتم إشعار سلطان وريّان فوراً.",
    );

  const handleReopenStudy = () =>
    void runAction(
      { action: "reopen_study", note: "إعادة فتح للمراجعة من المالك" },
      "تمت إعادة فتح المشروع للمراجعة.",
    );

  const handleSubmitNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteBody.trim()) return;
    const ok = await runAction({ action: "add_note", body: noteBody.trim() }, "تم حفظ ملاحظتك في سجل المشروع.");
    if (ok) {
      setNoteBody("");
      setShowNoteForm(false);
    }
  };

  const handleSubmitRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revInstruction.trim()) return;
    const agentName = AGENT_NAMES[revAgent] || revAgent;
    const ok = await runAction(
      { action: "request_revision", targetAgentId: revAgent, instruction: revInstruction.trim() },
      `تم إرسال طلب التعديل الموجّه إلى ${agentName} (مع نسخة لريّان) عبر التوجيه الفوري.`,
    );
    if (ok) {
      setRevInstruction("");
      setShowRevisionForm(false);
    }
  };

  const handleToggleStep = async (step: ProjectDetailStep, customOverride?: string) => {
    const nextDone = String(step.status).toUpperCase() !== "DONE";
    if (nextDone && step.gate.locked && !customOverride) {
      setOverrideStepId(step.id);
      setOverrideReason("");
      return;
    }
    const ok = await runAction(
      customOverride
        ? { action: "override_gate", taskId: step.id, overrideReason: customOverride, done: true }
        : { action: "toggle_step", taskId: step.id, done: nextDone },
      nextDone ? `تم تسجيل إنجاز الخطوة «${step.title}» وتحديث نسبة الإنجاز.` : `تمت إعادة فتح الخطوة «${step.title}».`,
    );
    if (ok) {
      setOverrideStepId(null);
      setOverrideReason("");
    }
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactName.trim() || !contactRole.trim()) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/contacts`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          category: contactCategory,
          name: contactName.trim(),
          roleTitle: contactRole.trim(),
          responsibility: contactResp.trim() || null,
          phone: contactPhone.trim() || null,
          whatsapp: contactWa.trim() || null,
          email: contactEmail.trim() || null,
          channelNote: contactChannelNote.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "تعذر حفظ جهة التواصل.");
      setContactName("");
      setContactRole("");
      setContactResp("");
      setContactPhone("");
      setContactWa("");
      setContactEmail("");
      setContactChannelNote("");
      setShowContactForm(false);
      setFeedback("تمت إضافة جهة التواصل إلى دليل المشروع.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر حفظ جهة التواصل.");
    } finally {
      setBusy(false);
    }
  };

  const contactById = useMemo(() => {
    const map = new Map<string, ProjectDetailPayload["contacts"][number]>();
    for (const c of project?.contacts || []) map.set(c.id, c);
    return map;
  }, [project?.contacts]);

  const activeTasks = useMemo(
    () => (project?.tasks || []).filter((t) => String(t.status).toUpperCase() !== "CANCELLED"),
    [project?.tasks],
  );

  const uniqueAgents = useMemo(() => {
    const set = new Set<string>();
    for (const t of activeTasks) {
      const a = t.agent || t.ownerRole;
      if (a) set.add(a);
    }
    return Array.from(set);
  }, [activeTasks]);

  const groupedByPhase = useMemo(() => {
    const filtered = activeTasks.filter((t) => agentFilter === "ALL" || (t.agent || t.ownerRole) === agentFilter);
    const map = new Map<number, { phaseOrder: number; phaseLabel: string; steps: ProjectDetailStep[] }>();
    for (const step of filtered) {
      const existing = map.get(step.phaseOrder);
      if (existing) existing.steps.push(step);
      else map.set(step.phaseOrder, { phaseOrder: step.phaseOrder, phaseLabel: step.phaseLabel, steps: [step] });
    }
    return Array.from(map.values()).sort((a, b) => a.phaseOrder - b.phaseOrder);
  }, [activeTasks, agentFilter]);

  if (loading && !project) {
    return (
      <main className={styles.shell} dir="rtl">
        <Link href="/projects" className={styles.backLink}>
          <ArrowRight size={16} /> العودة إلى المشاريع
        </Link>
        <div className={styles.panel}>جاري تحميل لوحة المشروع…</div>
      </main>
    );
  }

  if (!project) {
    return (
      <main className={styles.shell} dir="rtl">
        <Link href="/projects" className={styles.backLink}>
          <ArrowRight size={16} /> العودة إلى المشاريع
        </Link>
        <div className={styles.bannerError}>{error || "المشروع غير موجود."}</div>
      </main>
    );
  }

  const openRevisions = project.revisions.filter((r) => r.status !== "RESOLVED");
  const isCancelled = String(project.status).toUpperCase() === "CANCELLED";

  return (
    <main className={styles.shell} dir="rtl">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Link href="/projects" className={styles.backLink}>
          <ArrowRight size={16} /> العودة إلى المشاريع
        </Link>
        <button type="button" className={styles.secondaryBtn} onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} /> تحديث
        </button>
      </div>

      {/* Hero + Lifecycle + Quick Action Bar */}
      <section className={styles.hero}>
        <div className={styles.heroTop}>
          <div>
            <div className={styles.kicker}>
              <span>{project.projectNumber ? `مشروع #${project.projectNumber}` : "مشروع أورفانتا"}</span>
              {project.studyApprovedAt ? (
                <span>· اعتُمد للتنفيذ: {formatRiyadh(project.studyApprovedAt)}</span>
              ) : null}
            </div>
            <h1 className={styles.title}>{project.name}</h1>
          </div>
          <span className={`${styles.stageBadge} ${stageBadgeClass(project.lifecycleStage)}`}>
            {LIFECYCLE_STAGE_LABELS[project.lifecycleStage]}
          </span>
        </div>

        <div className={styles.progressWrap}>
          <div className={styles.progressHead}>
            <b>نسبة إنجاز البوابات: {project.executionProgress.percent}%</b>
            <span>
              {project.executionProgress.done} من {project.executionProgress.total} خطوة مكتملة
            </span>
          </div>
          <div className={styles.progressTrack} aria-hidden>
            <div className={styles.progressFill} style={{ width: `${project.executionProgress.percent}%` }} />
          </div>
        </div>

        {!isCancelled && (
          <>
            <div className={styles.actionBar}>
              {(project.lifecycleStage === "STUDY_READY" || project.lifecycleStage === "REVISION_REQUESTED") && (
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={handleApproveStudy}
                  disabled={busy}
                  data-testid="approve-study-btn"
                >
                  <CheckCircle2 size={17} /> اعتماد المشروع والبدء بالتنفيذ
                </button>
              )}
              {project.lifecycleStage === "IN_EXECUTION" && (
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={handleReopenStudy}
                  disabled={busy}
                >
                  <RotateCcw size={16} /> إعادة فتح للمراجعة
                </button>
              )}
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => {
                  setShowNoteForm((v) => !v);
                  setShowRevisionForm(false);
                }}
              >
                <MessageSquarePlus size={16} /> إضافة ملاحظة
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => {
                  setShowRevisionForm((v) => !v);
                  setShowNoteForm(false);
                }}
              >
                <Send size={16} /> طلب تعديل لموظف
              </button>
            </div>
            <p className={styles.spendNote}>
              اعتماد المشروع هنا اعتماد تشغيلي بقيمة 0 ر.س فقط — أي صرف مالي (&gt; 0 ر.س) يخضع تلقائياً لسلسلة الاعتماد المالي المستقلة.
            </p>
          </>
        )}

        {feedback && <div className={styles.bannerSuccess}>{feedback}</div>}
        {error && <div className={styles.bannerError}>{error}</div>}

        {showNoteForm && (
          <form className={styles.formBox} onSubmit={handleSubmitNote}>
            <strong>إضافة ملاحظة للمالك (تُحفظ في السجل الدائم للمشروع)</strong>
            <textarea
              className={styles.textarea}
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="اكتب ملاحظتك أو توجيهك حول الدراسة أو خطة التنفيذ…"
              required
            />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" className={styles.primaryBtn} disabled={busy || noteBody.trim().length < 2}>
                حفظ الملاحظة
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={() => setShowNoteForm(false)}>
                إلغاء
              </button>
            </div>
          </form>
        )}

        {showRevisionForm && (
          <form className={styles.formBox} onSubmit={handleSubmitRevision}>
            <strong>طلب تعديل موجّه لموظف محدد (يصل فوراً مع نسخة لريّان)</strong>
            <select className={styles.select} value={revAgent} onChange={(e) => setRevAgent(e.target.value)}>
              {ORVANTA_EMPLOYEE_OPTIONS.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} — {emp.role}
                </option>
              ))}
            </select>
            <textarea
              className={styles.textarea}
              value={revInstruction}
              onChange={(e) => setRevInstruction(e.target.value)}
              placeholder="حدد التعديل المطلوب بدقة ليبدأ الموظف تنفيذه فوراً…"
              required
            />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" className={styles.primaryBtn} disabled={busy || revInstruction.trim().length < 3}>
                <Send size={15} /> إرسال طلب التعديل
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={() => setShowRevisionForm(false)}>
                إلغاء
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 4 Mobile-First Tabs */}
      <nav className={styles.tabs} aria-label="تبويبات المشروع">
        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === "summary" ? styles.tabBtnActive : ""}`}
          onClick={() => setActiveTab("summary")}
        >
          <CheckCircle2 size={16} /> الملخص والاعتماد
        </button>
        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === "tasks" ? styles.tabBtnActive : ""}`}
          onClick={() => setActiveTab("tasks")}
        >
          <ClipboardList size={16} /> المهام والجدول ({activeTasks.length})
        </button>
        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === "contacts" ? styles.tabBtnActive : ""}`}
          onClick={() => setActiveTab("contacts")}
        >
          <Users size={16} /> قائمة التواصل ({project.contacts.length})
        </button>
        <button
          type="button"
          className={`${styles.tabBtn} ${activeTab === "attachments" ? styles.tabBtnActive : ""}`}
          onClick={() => setActiveTab("attachments")}
        >
          <FileText size={16} /> المرفقات والملاحظات ({project.attachments.length})
        </button>
      </nav>

      {/* TAB 1: Summary & Approval */}
      {activeTab === "summary" && (
        <section className={styles.panel}>
          <div className={styles.kpiGrid}>
            <div className={styles.kpiCard}>
              <small>حالة الدورة</small>
              <b>{LIFECYCLE_STAGE_LABELS[project.lifecycleStage]}</b>
            </div>
            <div className={styles.kpiCard}>
              <small>البوابات التنفيذية</small>
              <b>{project.executionProgress.phases.length} بوابات</b>
            </div>
            <div className={styles.kpiCard}>
              <small>طلبات التعديل المفتوحة</small>
              <b>{openRevisions.length}</b>
            </div>
            <div className={styles.kpiCard}>
              <small>جهات التواصل</small>
              <b>{project.contacts.length}</b>
            </div>
            <div className={styles.kpiCard}>
              <small>المرفقات والملفات</small>
              <b>{project.attachments.length}</b>
            </div>
          </div>

          {project.executionProgress.phases.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: "0.96rem" }}>خارطة البوابات المتسلسلة (Hard Gate Lock)</h3>
              {project.executionProgress.phases.map((ph) => (
                <div key={ph.phaseOrder} className={styles.noteCard}>
                  <div className={styles.gateHead}>
                    <b>
                      البوابة {ph.phaseOrder}: {ph.phaseLabel}
                    </b>
                    <span className={ph.locked ? styles.lockBadge : styles.openBadge}>
                      {ph.locked ? <Lock size={13} /> : <Unlock size={13} />}
                      {ph.locked ? `مقفلة على البوابة ${ph.blockedByPhase}` : `مفتوحة · ${ph.percent}%`}
                    </span>
                  </div>
                  <div className={styles.progressTrack} aria-hidden>
                    <div className={styles.progressFill} style={{ width: `${ph.percent}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: "0.96rem" }}>سجل طلبات التعديل الموجّهة ({project.revisions.length})</h3>
            {project.revisions.length === 0 ? (
              <p className={styles.spendNote}>لا توجد طلبات تعديل مسجّلة حتى الآن.</p>
            ) : (
              project.revisions.map((rev) => (
                <div key={rev.id} className={styles.noteCard}>
                  <div className={styles.gateHead}>
                    <b>موجّه إلى: {AGENT_NAMES[rev.targetAgentId] || rev.targetAgentId}</b>
                    <span className={rev.status === "RESOLVED" ? styles.openBadge : styles.stageRevision}>
                      {rev.status === "RESOLVED" ? "تم التنفيذ" : "مفتوح"}
                      {rev.versionTag ? ` · ${rev.versionTag}` : ""}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: "0.9rem" }}>{rev.instruction}</p>
                  <small style={{ color: "var(--muted, #64748b)" }}>{formatRiyadh(rev.createdAt)}</small>
                  {rev.resolutionNote && (
                    <div style={{ fontSize: "0.85rem", color: "#047857", marginTop: 4 }}>
                      الرد والتنفيذ: {rev.resolutionNote}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* TAB 2: Tasks & Schedule with Hard Gate Lock */}
      {activeTab === "tasks" && (
        <section className={styles.panel}>
          {uniqueAgents.length > 1 && (
            <div className={styles.filterRow} role="group" aria-label="تصفية حسب الموظف">
              <button
                type="button"
                className={`${styles.pill} ${agentFilter === "ALL" ? styles.pillActive : ""}`}
                onClick={() => setAgentFilter("ALL")}
              >
                الكل ({activeTasks.length})
              </button>
              {uniqueAgents.map((ag) => (
                <button
                  key={ag}
                  type="button"
                  className={`${styles.pill} ${agentFilter === ag ? styles.pillActive : ""}`}
                  onClick={() => setAgentFilter(ag)}
                >
                  {AGENT_NAMES[ag] || ag}
                </button>
              ))}
            </div>
          )}

          {groupedByPhase.length === 0 ? (
            <p className={styles.spendNote}>لا توجد خطوات نشطة مطابقة لهذا التصفية.</p>
          ) : (
            groupedByPhase.map((group) => {
              const phaseSummary = project.executionProgress.phases.find((p) => p.phaseOrder === group.phaseOrder);
              const isLocked = Boolean(phaseSummary?.locked);
              return (
                <div
                  key={group.phaseOrder}
                  className={`${styles.gateCard} ${isLocked ? styles.gateCardLocked : ""}`}
                >
                  <div className={styles.gateHead}>
                    <h3 className={styles.gateTitle}>
                      البوابة {group.phaseOrder} — {group.phaseLabel}
                    </h3>
                    <span className={isLocked ? styles.lockBadge : styles.openBadge}>
                      {isLocked ? <Lock size={13} /> : <Unlock size={13} />}
                      {isLocked
                        ? `مقفلة — بانتظار إغلاق البوابة ${phaseSummary?.blockedByPhase || group.phaseOrder - 1}`
                        : `${phaseSummary?.done ?? 0}/${phaseSummary?.total ?? group.steps.length} (${phaseSummary?.percent ?? 0}%)`}
                    </span>
                  </div>

                  {group.steps.map((step) => {
                    const done = String(step.status).toUpperCase() === "DONE";
                    const linkedContact = step.contactId ? contactById.get(step.contactId) : null;
                    const prioClass =
                      step.priority === "P1" ? styles.p1 : step.priority === "P3" ? styles.p3 : styles.p2;
                    return (
                      <div key={step.id} className={styles.stepRow}>
                        <button
                          type="button"
                          className={`${styles.checkBtn} ${
                            done ? styles.checkBtnDone : step.gate.locked ? styles.checkBtnLocked : ""
                          }`}
                          onClick={() => void handleToggleStep(step)}
                          disabled={busy || isCancelled}
                          aria-label={done ? `إعادة فتح ${step.title}` : `إنجاز ${step.title}`}
                          title={step.gate.locked ? step.gate.reason || "مقفلة" : done ? "منجزة" : "تأكيد الإنجاز"}
                        >
                          {done ? <Check size={17} /> : step.gate.locked ? <Lock size={15} /> : null}
                        </button>

                        <div className={styles.stepBody}>
                          <b style={{ textDecoration: done ? "line-through" : "none" }}>{step.title}</b>
                          {step.detail && (
                            <span style={{ fontSize: "0.84rem", color: "var(--muted, #64748b)" }}>{step.detail}</span>
                          )}
                          <div className={styles.stepMeta}>
                            <span className={`${styles.tag} ${prioClass}`}>{step.priority}</span>
                            {(step.agent || step.ownerRole) && (
                              <span className={styles.tag}>
                                المسؤول: {AGENT_NAMES[step.agent || step.ownerRole || ""] || step.agent || step.ownerRole}
                              </span>
                            )}
                            {step.scheduledStartAt && (
                              <span className={styles.tag}>
                                <Clock size={12} /> البدء: {formatRiyadh(step.scheduledStartAt)}
                              </span>
                            )}
                            {step.dueAt && (
                              <span className={styles.tag}>
                                <Clock size={12} /> الاستحقاق: {formatRiyadh(step.dueAt)}
                              </span>
                            )}
                            {(linkedContact || step.contactChannel) && (
                              <span className={styles.tag}>
                                التواصل: {linkedContact ? linkedContact.name : ""}{" "}
                                {step.contactChannel ? `(${step.contactChannel})` : ""}
                              </span>
                            )}
                          </div>

                          {step.gate.locked && (
                            <small style={{ color: "#b91c1c", fontSize: "0.78rem" }}>{step.gate.reason}</small>
                          )}

                          {step.gateOverrideReason && (
                            <small style={{ color: "#b45309", fontSize: "0.78rem" }}>
                              <ShieldAlert size={12} /> تجاوز استثنائي موثّق ({AGENT_NAMES[step.gateOverrideBy || ""] || step.gateOverrideBy}):{" "}
                              {step.gateOverrideReason}
                            </small>
                          )}

                          {overrideStepId === step.id && (
                            <div className={styles.formBox} style={{ marginTop: 6 }}>
                              <strong style={{ fontSize: "0.83rem" }}>
                                هذه الخطوة مقفلة بالبوابة السابقة — تجاوز استثنائي بصلاحية المالك:
                              </strong>
                              <input
                                className={styles.input}
                                value={overrideReason}
                                onChange={(e) => setOverrideReason(e.target.value)}
                                placeholder="اكتب سبب التجاوز الاستثنائي الموثّق (5 أحرف على الأقل)…"
                              />
                              <div style={{ display: "flex", gap: 8 }}>
                                <button
                                  type="button"
                                  className={styles.primaryBtn}
                                  disabled={busy || overrideReason.trim().length < 5}
                                  onClick={() => void handleToggleStep(step, overrideReason.trim())}
                                >
                                  تأكيد التجاوز والإنجاز
                                </button>
                                <button
                                  type="button"
                                  className={styles.secondaryBtn}
                                  onClick={() => setOverrideStepId(null)}
                                >
                                  إلغاء
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </section>
      )}

      {/* TAB 3: Project Contacts Directory */}
      {activeTab === "contacts" && (
        <section className={styles.panel}>
          <div className={styles.gateHead}>
            <h3 style={{ margin: 0, fontSize: "0.98rem" }}>دليل التواصل للمشروع</h3>
            {!isCancelled && (
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => setShowContactForm((v) => !v)}
              >
                <UserPlus size={15} /> إضافة جهة تواصل
              </button>
            )}
          </div>

          {showContactForm && (
            <form className={styles.formBox} onSubmit={handleAddContact}>
              <div className={styles.formGrid}>
                <select
                  className={styles.select}
                  value={contactCategory}
                  onChange={(e) => setContactCategory(e.target.value as ContactCategory)}
                >
                  <option value="executive">المسؤولون والإدارة العليا</option>
                  <option value="employee">فريق العمل والموظفون</option>
                  <option value="client">العملاء والشركاء</option>
                  <option value="vendor">مقدمو الخدمات والموردون</option>
                </select>
                <input
                  className={styles.input}
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="الاسم *"
                  required
                />
                <input
                  className={styles.input}
                  value={contactRole}
                  onChange={(e) => setContactRole(e.target.value)}
                  placeholder="المسمى / الصفة *"
                  required
                />
                <input
                  className={styles.input}
                  value={contactResp}
                  onChange={(e) => setContactResp(e.target.value)}
                  placeholder="المسؤولية في المشروع"
                />
                <input
                  className={styles.input}
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="رقم الهاتف (اختياري)"
                />
                <input
                  className={styles.input}
                  value={contactWa}
                  onChange={(e) => setContactWa(e.target.value)}
                  placeholder="واتساب (اختياري، مثل 9665...)"
                />
                <input
                  className={styles.input}
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="البريد الإلكتروني (اختياري)"
                />
                <input
                  className={styles.input}
                  value={contactChannelNote}
                  onChange={(e) => setContactChannelNote(e.target.value)}
                  placeholder="قناة التواصل المفضلة"
                />
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="submit" className={styles.primaryBtn} disabled={busy}>
                  حفظ جهة التواصل
                </button>
                <button type="button" className={styles.secondaryBtn} onClick={() => setShowContactForm(false)}>
                  إلغاء
                </button>
              </div>
            </form>
          )}

          {(["executive", "employee", "client", "vendor"] as ContactCategory[]).map((cat) => {
            const list = project.contacts.filter((c) => c.category === cat);
            if (list.length === 0) return null;
            return (
              <div key={cat} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <h4 style={{ margin: 0, fontSize: "0.9rem", color: "var(--muted, #64748b)" }}>
                  {CONTACT_CATEGORY_LABELS[cat]} ({list.length})
                </h4>
                <div className={styles.contactGrid}>
                  {list.map((c) => (
                    <div key={c.id} className={styles.contactCard}>
                      <b>{c.name}</b>
                      <small style={{ color: "var(--muted, #64748b)" }}>{c.roleTitle}</small>
                      {c.responsibility && <span style={{ fontSize: "0.84rem" }}>{c.responsibility}</span>}
                      {c.channelNote && (
                        <small style={{ color: "#047857", fontSize: "0.78rem" }}>القناة: {c.channelNote}</small>
                      )}
                      <div className={styles.contactActions}>
                        {c.phone && (
                          <a className={styles.contactLink} href={`tel:${c.phone}`}>
                            <Phone size={13} /> اتصال
                          </a>
                        )}
                        {c.whatsapp && (
                          <a
                            className={styles.contactLink}
                            href={`https://wa.me/${sanitizeWaNumber(c.whatsapp)}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <Send size={13} /> واتساب
                          </a>
                        )}
                        {c.email && (
                          <a className={styles.contactLink} href={`mailto:${c.email}`}>
                            <Mail size={13} /> بريد
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* TAB 4: Attachments & Notes */}
      {activeTab === "attachments" && (
        <section className={styles.panel}>
          <WorkAttachmentsPanel attachments={project.attachments || []} />

          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 8 }}>
            <h3 style={{ margin: 0, fontSize: "0.96rem" }}>سجل الملاحظات ({project.notes.length})</h3>
            {!isCancelled && (
              <form className={styles.formBox} onSubmit={handleSubmitNote}>
                <textarea
                  className={styles.textarea}
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="أضف ملاحظة جديدة على المشروع أو المرفقات…"
                />
                <button
                  type="submit"
                  className={styles.primaryBtn}
                  style={{ width: "fit-content" }}
                  disabled={busy || noteBody.trim().length < 2}
                >
                  <MessageSquarePlus size={15} /> إضافة الملاحظة
                </button>
              </form>
            )}

            {project.notes.length === 0 ? (
              <p className={styles.spendNote}>لا توجد ملاحظات مسجّلة حتى الآن.</p>
            ) : (
              project.notes.map((n) => (
                <div key={n.id} className={styles.noteCard}>
                  <div className={styles.gateHead}>
                    <b>{AGENT_NAMES[n.authorId] || n.authorId}</b>
                    <small style={{ color: "var(--muted, #64748b)" }}>{formatRiyadh(n.createdAt)}</small>
                  </div>
                  <p style={{ margin: 0, fontSize: "0.9rem", whiteSpace: "pre-wrap" }}>{n.body}</p>
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </main>
  );
}
