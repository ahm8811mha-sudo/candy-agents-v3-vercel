import { opportunityStage, regulatoryReviewCleared, type RegulatoryReview, type GovernanceReview, type RegulatoryReviewStatus } from "./opportunityPolicy";
/** Idea domain + durable repository. APIs commit through RPC before reporting success. */
import { randomUUID } from "node:crypto";
import { createApproval, listApprovals, rememberDurableApprovalRow } from "../approvals";
import { getAgent } from "./agents";
import { requiredTier } from "./governance";
import { getSupabaseAdmin } from "../supabase";
import { getTenantId } from "../tenant";
import { runAgentStructured } from "../aiStructured";
import { z } from "zod";
import { assessIdea, opportunitiesFromRecords, type IdeaAssessment, type IdeaStudyInput, type OperatingSignal } from "./ideaAssessment";

export type IdeaSource = "OWNER" | "TEAM";
export type IdeaStatus = "UNDER_STUDY" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "CANCELLED";
export type Verdict = "APPROVE" | "CONDITIONAL" | "REJECT";
export type IdeaRecommendation = {
  agentId: string; agentName: string; agentTitle: string; verdict: Verdict;
  /** Compatibility field: evidence coverage, never a probability of commercial success. */
  confidence: number; report: string; createdAt: string;
  origin?: "CALCULATION" | "MODEL" | "OWNER_NOTE";
};
export { regulatoryReviewCleared, REGULATORY_CLEARED, type RegulatoryReview, type RegulatoryReviewStatus } from "./opportunityPolicy";

export type Idea = {
  id: string; title: string; hypothesis: string; budgetSAR: number; horizonDays: number;
  source: IdeaSource; proposedBy: string; proposedByName: string; status: IdeaStatus;
  tier: string; tierLabel: string; recommendations: IdeaRecommendation[];
  aggregate?: { verdict: Verdict; confidence: number; summary: string; narrative?: string; assessment?: IdeaAssessment; generationKey?: string; analysisWarning?: string; regulatoryReview?: RegulatoryReview; governanceReview?: GovernanceReview };
  studyMode?: "LLM" | "HEURISTIC";
  approvalId?: string; dayKey?: string; executedProjectId?: string; createdAt: string;
  revision?: number; decisionStatus?: string;
};
export type SubmitIdeaInput = {
  title: string; hypothesis: string; budgetSAR: number; horizonDays: number;
  source?: IdeaSource; proposedBy?: string; id?: string; dayKey?: string;
  study?: IdeaStudyInput; generationKey?: string;
};

// Compatibility snapshots for pulse/digest/learning. Refreshed on each request;
// they are never the source of truth for production writes or individual lookups.
const store: Idea[] = [];
const sar = new Intl.NumberFormat("ar-SA-u-nu-latn", { maximumFractionDigits: 2 });
function db() {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("اتصال قاعدة البيانات غير مهيأ. لم تُحفظ أي تغييرات.");
  return client;
}
function remember(idea: Idea) {
  const index = store.findIndex((item) => item.id === idea.id);
  if (index < 0) store.unshift(idea); else store[index] = idea;
  return idea;
}
export function ideaFromRow(r: Record<string, unknown>): Idea {
  return {
    id: String(r.id), title: String(r.title), hypothesis: String(r.hypothesis || ""),
    budgetSAR: Number(r.budget_sar || 0), horizonDays: Number(r.horizon_days || 1),
    source: r.source as IdeaSource, proposedBy: String(r.proposed_by || "owner"),
    proposedByName: String(r.proposed_by_name || "المالك"), status: r.status as IdeaStatus,
    tier: String(r.tier || ""), tierLabel: String(r.tier_label || ""),
    recommendations: (r.recommendations as IdeaRecommendation[]) || [],
    aggregate: (r.aggregate as Idea["aggregate"]) || undefined,
    studyMode: r.study_mode as Idea["studyMode"], approvalId: r.approval_id ? String(r.approval_id) : undefined,
    executedProjectId: r.executed_project_id ? String(r.executed_project_id) : undefined,
    dayKey: r.day_key ? String(r.day_key) : undefined, createdAt: String(r.created_at), revision: Number(r.revision || 0),
  };
}
function toRow(i: Idea) {
  return {
    id: i.id, title: i.title, hypothesis: i.hypothesis, budget_sar: i.budgetSAR, horizon_days: i.horizonDays,
    source: i.source, proposed_by: i.proposedBy, proposed_by_name: i.proposedByName,
    status: i.status, tier: i.tier, tier_label: i.tierLabel, recommendations: i.recommendations,
    aggregate: i.aggregate || null, study_mode: i.studyMode || "HEURISTIC", approval_id: i.approvalId || null,
    day_key: i.dayKey || null, created_at: i.createdAt,
  };
}
export async function readIdeasCritical(tenantId = getTenantId()): Promise<Idea[]> {
  const rows: Idea[] = [];
  const client = db();
  for (let offset = 0; ; offset += 250) {
    const { data, error } = await client.from("company_ideas").select("*").eq("tenant_id", tenantId)
      .order("created_at", { ascending: false }).order("id").range(offset, offset + 249);
    if (error) throw new Error("تعذر قراءة سجل الأفكار: " + error.message);
    rows.push(...(data || []).map(ideaFromRow));
    if (!data || data.length < 250) break;
  }
  // Resolve current sign-offs independently of warm-instance memory.
  if (rows.some((item) => item.approvalId)) {
    const ids = rows.flatMap((item) => item.approvalId ? [item.approvalId] : []);
    const statuses = new Map<string, string>();
    for (let offset = 0; offset < ids.length; offset += 200) {
      const { data, error } = await client.from("company_approvals").select("id,status").eq("tenant_id", tenantId).in("id", ids.slice(offset, offset + 200));
      if (error) throw new Error("تعذر مزامنة قرارات الأفكار: " + error.message);
      for (const row of data || []) statuses.set(String(row.id), String(row.status));
    }
    for (const idea of rows) applyDecision(idea, idea.approvalId ? statuses.get(idea.approvalId) : undefined);
  }
  return rows;
}
export async function hydrateIdeas() {
  if (!getSupabaseAdmin()) return;
  const rows = await readIdeasCritical();
  const durableIds = new Set(rows.map((row) => row.id));
  store.splice(0, store.length, ...rows, ...store.filter((idea) => !durableIds.has(idea.id)));
  restoreIdeaApprovals();
}

/**
 * A durable idea that is ready for the Chairman's decision must have its
 * approval. If the approval row never landed (it was only in an instance's
 * memory), rebuild it from the durable study so the decision is not lost.
 * Never decides anything: the restored item is PENDING with the same id.
 */
export function restoreIdeaApprovals(): string[] {
  const known = new Set(listApprovals().map((approval) => approval.id));
  const restored: string[] = [];
  for (const idea of store) {
    if (!idea.approvalId || known.has(idea.approvalId) || idea.decisionStatus) continue;
    if (idea.status !== "PENDING_APPROVAL" || !idea.aggregate?.assessment?.readyForDecision || !regulatoryReviewCleared(idea)) continue;
    createApproval({ id: idea.approvalId, type: "IDEA", title: "فكرة: " + idea.title, detail: idea.aggregate.summary, amount: idea.budgetSAR, requestedRole: idea.tierLabel, metadata: { ideaId: idea.id, tier: idea.tier }, dedupeKey: "idea-" + idea.id });
    restored.push(idea.approvalId);
  }
  if (restored.length) console.warn("[orvanta:ideas] restored missing idea approvals", { count: restored.length, ids: restored });
  return restored;
}
function applyDecision(idea: Idea, status?: string) {
  // Cancelled by the owner's order (5/12/2026): an archive record that no approval row can revive.
  if (idea.status === "CANCELLED") { idea.decisionStatus = "CANCELLED"; return; }
  if (!status) return;
  idea.decisionStatus = status;
  if (status === "APPROVED" || status === "REJECTED") idea.status = status;
  else if (idea.approvalId) idea.status = regulatoryReviewCleared(idea) ? "PENDING_APPROVAL" : "UNDER_STUDY";
}
export async function getIdeaCritical(id: string, tenantId = getTenantId()): Promise<Idea | null> {
  const { data, error } = await db().from("company_ideas").select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const idea = ideaFromRow(data);
  if (idea.approvalId) {
    const { data: approval, error: approvalError } = await db().from("company_approvals").select("status").eq("tenant_id", tenantId).eq("id", idea.approvalId).maybeSingle();
    if (approvalError) throw approvalError;
    applyDecision(idea, approval?.status);
  }
  return idea;
}

function recommendationsFor(idea: Idea, assessment: IdeaAssessment): IdeaRecommendation[] {
  const p = assessment.projections;
  const input = assessment.input;
  const reports: Array<[string, Verdict, string]> = [
    ["abdulrahman", p && (p.profitSAR < 0 || p.contributionSAR <= 0) ? "REJECT" : p && p.totalCostSAR <= idea.budgetSAR ? "APPROVE" : "CONDITIONAL",
      p ? "حسابات مبنية على الافتراضات المدخلة: إيراد " + sar.format(p.revenueSAR) + " ر.س، تكلفة " + sar.format(p.totalCostSAR) + " ر.س، نتيجة " + sar.format(p.profitSAR) + " ر.س. عند انخفاض الكمية 30% تصبح النتيجة " + sar.format(p.downsideProfitSAR) + " ر.س. هذه توقعات وليست إيراداً محققاً."
        : "لا يمكن احتساب الجدوى المالية قبل إدخال الكمية والسعر وتكلفة الوحدة والتكلفة الثابتة. لم يُفترض عائد أو ربح."],
    ["noura", input.demandEvidence && input.evidenceSource ? "APPROVE" : "CONDITIONAL",
      input.demandEvidence ? "دليل الطلب المقدم: " + input.demandEvidence + ". المصدر: " + (input.evidenceSource || "غير محدد") + ". لم يتحقق النظام مستقلاً من هذا المصدر."
        : "دليل الطلب غير متوفر. يلزم اختبار طلب موثق أو بيانات مبيعات قبل اعتبار الفرضية مثبتة."],
    ["fahad", input.executionOwner && input.successMetric && input.risks ? "APPROVE" : "CONDITIONAL",
      "المسؤول: " + (input.executionOwner || "لم يحدد") + ". مؤشر النجاح: " + (input.successMetric || "لم يحدد") + ". المخاطر: " + (input.risks || "لم تسجل") + "."],
  ];
  return reports.map(([agentId, verdict, report]) => {
    const agent = getAgent(agentId)!;
    return { agentId, agentName: agent.name, agentTitle: agent.title, verdict, confidence: assessment.coverage / 100, report, createdAt: assessment.assessedAt, origin: "CALCULATION" };
  });
}
function summarize(idea: Idea, assessment: IdeaAssessment) {
  const votes = idea.recommendations;
  const rejecting = votes.filter((r) => r.verdict === "REJECT").length;
  const approving = votes.filter((r) => r.verdict === "APPROVE").length;
  const verdict: Verdict = assessment.verdict === "REJECT" || rejecting >= 2 ? "REJECT"
    : assessment.readyForDecision && approving > votes.length / 2 && assessment.verdict === "APPROVE" ? "APPROVE" : "CONDITIONAL";
  const old = idea.aggregate;
  idea.aggregate = {
    ...old, verdict, confidence: assessment.coverage / 100, assessment,
    summary: assessment.missing.length
      ? "الدراسة غير مكتملة: " + assessment.missing.join("، ") + "."
      : verdict === "REJECT" ? "المعطيات الحالية لا تسند التنفيذ؛ يلزم تعديل الفرضيات أو رفض الفكرة."
        : verdict === "APPROVE" ? "المدخلات مكتملة والحسابات تسند تجربة ضمن الميزانية؛ يبقى الاعتماد لصاحب الصلاحية."
          : "المدخلات مكتملة مع تحفظات تتطلب قراراً صريحاً وحدوداً للتجربة.",
  };
}
function buildIdea(input: SubmitIdeaInput): Idea {
  const proposer = input.proposedBy ? getAgent(input.proposedBy) : undefined;
  const tier = requiredTier(input.budgetSAR);
  const idea: Idea = {
    id: input.id || "idea-" + randomUUID(), title: input.title.trim(), hypothesis: input.hypothesis.trim(),
    budgetSAR: Math.max(0, input.budgetSAR), horizonDays: Math.max(1, Math.round(input.horizonDays)),
    source: input.source || "OWNER", proposedBy: input.proposedBy || "owner", proposedByName: proposer?.name || "المالك",
    status: "UNDER_STUDY", tier: tier.tier, tierLabel: tier.label, recommendations: [],
    dayKey: input.dayKey, createdAt: new Date().toISOString(), revision: 0, studyMode: "HEURISTIC",
  };
  if (idea.source === "TEAM") idea.budgetSAR = 0;
  const assessment = assessIdea(idea.budgetSAR, input.study, input.source === "TEAM" ? "OPERATING_RECORDS" : "OWNER_ASSUMPTIONS");
  idea.recommendations = recommendationsFor(idea, assessment);
  summarize(idea, assessment);
  idea.aggregate!.generationKey = input.generationKey;
  // A team idea is a proposal at budget 0 that waits for Majed's regulatory check;
  // only then can it reach the Chairman (who alone approves it).
  if (idea.source === "TEAM") {
    const t0 = requiredTier(0);
    idea.tier = t0.tier; idea.tierLabel = t0.label;
    idea.aggregate!.regulatoryReview = { required: true, by: "majed", status: "PENDING" };
  }
  if (assessment.readyForDecision && regulatoryReviewCleared(idea)) { idea.status = "PENDING_APPROVAL"; idea.approvalId = "apr-" + idea.id; }
  return idea;
}
async function saveAtomic(idea: Idea, tenantId: string, actor: string, expectedRevision: number | null): Promise<Idea> {
  const { data, error } = await db().rpc("orvanta_save_idea", { p_tenant_id: tenantId, p_idea: toRow(idea), p_actor: actor, p_expected_revision: expectedRevision });
  if (error) throw new Error(error.message.includes("IDEA_CONFLICT") ? "تغيرت هذه الفكرة في جلسة أخرى. حدّث الصفحة قبل إعادة الحفظ." : "تعذر حفظ الفكرة وقرارها: " + error.message);
  if (!data?.idea) throw new Error("لم تؤكد قاعدة البيانات حفظ الفكرة.");
  if (data.approval) rememberDurableApprovalRow(data.approval);
  return remember(ideaFromRow(data.idea));
}
export async function submitIdeaCritical(input: SubmitIdeaInput, tenantId = getTenantId(), actor = "المالك") {
  return saveAtomic(buildIdea(input), tenantId, actor, null);
}
export async function updateIdeaStudyCritical(id: string, study: IdeaStudyInput, tenantId = getTenantId(), actor = "المالك", budgetSAR?: number, expectedRevision?: number) {
  const idea = await getIdeaCritical(id, tenantId);
  if (!idea) throw new Error("الفكرة غير موجودة.");
  if (expectedRevision !== undefined && expectedRevision !== idea.revision) throw new Error("تغيرت الدراسة منذ فتحها. حدّث الصفحة ثم راجع التغييرات قبل الحفظ.");
  if (["APPROVED", "REJECTED", "CANCELLED"].includes(idea.status)) throw new Error("لا تُعدل دراسة فكرة صدر قرارها أو أُلغيت. أنشئ فكرة جديدة للمراجعة.");
  if (idea.approvalId && idea.status === "PENDING_APPROVAL") throw new Error("الدراسة قيد الاعتماد. أعدها قبل تغيير بياناتها حتى لا تُستخدم مراجعات سابقة.");
  if (idea.aggregate?.generationKey?.startsWith("radar:") && study.kind !== "COMMERCIAL") throw new Error("تتطلب فرصة الرادار دراسة تجارية.");
  if (idea.source === "TEAM" && budgetSAR) throw new Error("مقترحات الفريق بلا ميزانية. يرفع الصرف بطلب مستقل.");
  if (budgetSAR !== undefined) { idea.budgetSAR = budgetSAR; const tier = requiredTier(budgetSAR); idea.tier = tier.tier; idea.tierLabel = tier.label; }
  const assessment = assessIdea(idea.budgetSAR, study, idea.aggregate?.assessment?.basis);
  idea.recommendations = recommendationsFor(idea, assessment);
  // A changed study invalidates the previous model commentary and recommendation notes.
  idea.aggregate = { generationKey: idea.aggregate?.generationKey, verdict: "CONDITIONAL", confidence: 0, summary: "" };
  summarize(idea, assessment);
  idea.status = assessment.readyForDecision && regulatoryReviewCleared(idea) ? "PENDING_APPROVAL" : "UNDER_STUDY";
  if (idea.status === "PENDING_APPROVAL") idea.approvalId ||= "apr-" + idea.id;
  return saveAtomic(idea, tenantId, actor, idea.revision || 0);
}

const modelStudySchema = z.object({
  reports: z.array(z.object({ agentId: z.enum(["abdulrahman", "noura", "fahad"]), verdict: z.enum(["APPROVE", "CONDITIONAL", "REJECT"]), reasoning: z.string().min(20).max(2000) })).length(3),
  summary: z.string().min(20).max(2000),
});
export async function enrichIdea(id: string, tenantId = getTenantId(), actor = "system"): Promise<Idea | null> {
  const idea = getSupabaseAdmin() ? await getIdeaCritical(id, tenantId) : store.find((i) => i.id === id);
  if (!idea || ["APPROVED", "REJECTED", "CANCELLED"].includes(idea.status)) return idea || null;
  if (!process.env.OPENAI_API_KEY && !process.env.GEMINI_API_KEY && !process.env.ANTHROPIC_API_KEY && !process.env.CLAUDE_API_KEY) {
    idea.aggregate ||= { verdict: "CONDITIONAL", confidence: 0, summary: "الدراسة تحتاج استكمال البيانات." };
    idea.aggregate.analysisWarning = "لم يُضبط مزود للتحليل. المعروض قراءة للمدخلات وليس تحليلاً من نموذج.";
    return getSupabaseAdmin() ? saveAtomic(idea, tenantId, actor, idea.revision || 0) : remember(idea);
  }
  if (idea.studyMode === "LLM" && idea.aggregate?.assessment?.version === 2) return idea;
  const assessment = idea.aggregate?.assessment || assessIdea(idea.budgetSAR);
  const result = await runAgentStructured(JSON.stringify({ title: idea.title, hypothesis: idea.hypothesis, budgetSAR: idea.budgetSAR, assessment }), {
    agentName: "feasibility_agent", schema: modelStudySchema,
    system: "أنت لجنة جدوى. قيّم المدخلات فقط؛ لا تخترع مصادر أو أرقاماً أو ربحاً. الافتراضات ليست حقائق. لكل قسم رأي مستقل وتحفظات محددة. نقص البيانات يستلزم CONDITIONAL أو REJECT. لا تعدّل الحسابات المرفقة.",
    schemaDescription: '{"reports":[{"agentId":"abdulrahman|noura|fahad","verdict":"APPROVE|CONDITIONAL|REJECT","reasoning":"..."}],"summary":"..."}',
    retryOnParseError: false,
  });
  if (result.ok && result.data && new Set(result.data.reports.map((r) => r.agentId)).size === 3) {
    idea.recommendations = result.data.reports.map((report) => {
      const agent = getAgent(report.agentId)!;
      return { agentId: agent.id, agentName: agent.name, agentTitle: agent.title, verdict: !assessment.readyForDecision && report.verdict === "APPROVE" ? "CONDITIONAL" : report.verdict, confidence: assessment.coverage / 100, report: report.reasoning, createdAt: new Date().toISOString(), origin: "MODEL" };
    });
    summarize(idea, assessment);
    idea.aggregate!.narrative = result.data.summary;
    idea.aggregate!.analysisWarning = undefined;
    idea.studyMode = "LLM";
  } else {
    idea.aggregate ||= { verdict: "CONDITIONAL", confidence: 0, summary: "الدراسة تحتاج استكمال البيانات." };
    idea.aggregate.analysisWarning = "تعذر الحصول على دراسة النموذج. الحسابات والبيانات المدخلة محفوظة؛ يمكن إعادة التحليل.";
  }
  return getSupabaseAdmin() ? saveAtomic(idea, tenantId, actor, idea.revision || 0) : remember(idea);
}
export async function addRecommendationCritical(id: string, agentId: string, verdict: Verdict, note: string, tenantId = getTenantId(), actor = "المالك") {
  const idea = await getIdeaCritical(id, tenantId);
  if (!idea) return null;
  if (["APPROVED", "REJECTED", "CANCELLED"].includes(idea.status)) throw new Error("صدر القرار بالفعل أو أُلغيت الفكرة؛ لا يمكن تغيير توصياتها.");
  addNote(idea, agentId, verdict, note);
  return saveAtomic(idea, tenantId, actor, idea.revision || 0);
}
export type ReviewInput = { status: Exclude<RegulatoryReviewStatus, "PENDING">; note: string; revision: number };

/** Use the same revision the reviewer actually read. An amended study starts over. */
export function reviewProposal(idea: Idea, actor: string, review: ReviewInput, now = new Date()): Idea {
  if (idea.status !== "UNDER_STUDY" || review.revision !== idea.revision) throw new Error("تغيّر ملف الفكرة. اقرأ الإصدار الحالي أولاً.");
  const stage = opportunityStage(idea);
  if (!idea.aggregate || (actor !== "majed" && actor !== "hares") || stage !== actor) throw new Error("المراجعة ليست لدى هذا الموظف أو الدراسة ناقصة.");
  const note = review.note.trim();
  if (note.length < 10 || note.length > 3000) throw new Error("اكتب خلاصة الفحص والأدلة في 10 إلى 3000 حرف.");
  const aggregate = { ...idea.aggregate };
  const at = now.toISOString();
  if (actor === "majed") {
    aggregate.regulatoryReview = { required:true, by:actor, status:review.status, note, at, recordedBy:actor };
    delete aggregate.governanceReview;
  } else {
    if (review.status === "CLEARED_WITH_CONDITIONS") throw new Error("على حارس توثيق معالجة الشروط أو إيقاف الطلب.");
    aggregate.governanceReview = { by:actor, status:review.status, note, at };
  }
  const next = { ...idea, aggregate };
  if (regulatoryReviewCleared(next)) {
    next.status = "PENDING_APPROVAL";
    next.approvalId ||= "apr-" + idea.id;
  }
  return next;
}

export async function recordRegulatoryReviewCritical(id: string, review: ReviewInput, tenantId = getTenantId(), actor: string) {
  const idea = await getIdeaCritical(id, tenantId);
  if (!idea) return null;
  const next = reviewProposal(idea, actor, review);
  return saveAtomic(next, tenantId, actor, review.revision);
}
function addNote(idea: Idea, agentId: string, verdict: Verdict, note: string) {
  const agent = getAgent(agentId);
  if (!agent) throw new Error("القسم غير موجود.");
  idea.recommendations = idea.recommendations.filter((r) => r.agentId !== agentId);
  idea.recommendations.push({ agentId, agentName: agent.name, agentTitle: agent.title, verdict, confidence: (idea.aggregate?.assessment?.coverage || 0) / 100, report: note, createdAt: new Date().toISOString(), origin: "OWNER_NOTE" });
  summarize(idea, idea.aggregate?.assessment || assessIdea(idea.budgetSAR));
}
/** Normalizes a title for duplicate detection (case, whitespace, punctuation, Arabic diacritics/letter variants). */
export function normalizeIdeaTitle(title: string): string {
  return String(title || "").normalize("NFKC").toLowerCase()
    .replace(/^فكرة:\s*/, "")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
/**
 * Picks the first signal that duplicates neither an existing idea (any age, by generationKey or
 * normalized title) nor an open approval/spend request (by normalized title). No time window:
 * the old 30-day window let the same signals be re-proposed every month.
 */
export function pickNewSignal(signals: OperatingSignal[], existing: Pick<Idea, "title" | "aggregate">[], openApprovalTitles: string[] = []) {
  const keys = new Set(existing.map((i) => i.aggregate?.generationKey).filter(Boolean));
  const titles = new Set([...existing.map((i) => normalizeIdeaTitle(i.title)), ...openApprovalTitles.map(normalizeIdeaTitle)].filter(Boolean));
  const skipped: { key: string; title: string; reason: "DUPLICATE_KEY" | "DUPLICATE_TITLE" }[] = [];
  for (const s of signals) {
    if (keys.has(s.key)) { skipped.push({ key: s.key, title: s.title, reason: "DUPLICATE_KEY" }); continue; }
    if (titles.has(normalizeIdeaTitle(s.title))) { skipped.push({ key: s.key, title: s.title, reason: "DUPLICATE_TITLE" }); continue; }
    return { signal: s, skipped };
  }
  return { signal: undefined, skipped };
}
export async function generateDailyIdeaCritical(tenantId = getTenantId(), actor = "system", now = new Date()) {
  // Owner order 6/12/2026 (C-044): the company starts empty; the generator stays stopped until lifted.
  const { intakeStopped } = await import("./intakeFreeze");
  const stop = await intakeStopped("daily_idea", tenantId);
  if (stop.stopped) return { idea: null, created: false, stopped: true, reason: stop.reason || "متوقف بأمر المالك." };
  const existing = await readIdeasCritical(tenantId);
  const dayKey = now.toISOString().slice(0, 10);
  const today = existing.find((i) => i.source === "TEAM" && i.dayKey === dayKey);
  if (today) return { idea: today, created: false, reason: "اقتراح اليوم موجود بالفعل." };
  const client = db();
  const [inventory, blocked] = await Promise.all([
    client.from("inventory_items").select("id,name,on_hand,reorder_point,unit_cost").eq("tenant_id", tenantId).limit(500),
    client.from("tasks").select("id,title").eq("tenant_id", tenantId).eq("status", "BLOCKED").order("created_at").limit(100),
  ]);
  if (inventory.error || blocked.error) throw new Error("تعذر قراءة البيانات اللازمة لرصد الفرص. لم يُنشأ اقتراح بديل غير مسند.");
  const signals = opportunitiesFromRecords({ inventory: (inventory.data || []).map((r) => ({ ...r, on_hand: Number(r.on_hand), reorder_point: Number(r.reorder_point), unit_cost: Number(r.unit_cost) })), blockedTasks: blocked.data || [] });
  const openApprovals = await client.from("company_approvals").select("id,title,status").eq("tenant_id", tenantId).eq("status", "PENDING").limit(1000);
  if (openApprovals.error) throw new Error("تعذر قراءة طلبات الاعتماد المفتوحة. لم يُنشأ اقتراح لتجنب التكرار.");
  const { signal, skipped } = pickNewSignal(signals, existing, (openApprovals.data || []).map((a) => String(a.title || "")));
  if (skipped.length) console.info("[daily-idea] skipped duplicate signals", { tenantId, dayKey, skipped });
  if (!signal) return { idea: null, created: false, skipped, reason: "لا توجد إشارة تشغيلية جديدة كافية في بيانات المخزون والمهام. أضف بيانات أو قدّم فكرة لدراستها." };
  const idea = await submitIdeaCritical(signalInput(signal, dayKey, tenantId), tenantId, actor);
  return { idea, created: true, reason: "رُصد اقتراح من بيانات الشركة، ويحتاج استكمال الدراسة قبل الاعتماد." };
}
/**
 * The daily generator never carries a budget: the cost the signal implies is an
 * estimate written into the hypothesis, the idea itself is at budget 0 until the
 * Chairman decides (C-038).
 */
export function signalInput(signal: OperatingSignal, dayKey: string, tenantId = getTenantId()): SubmitIdeaInput {
  const estimate = signal.budgetSAR > 0 ? ` (تقدير التكلفة ${sar.format(signal.budgetSAR)} ر.س للاطلاع فقط؛ الفكرة بلا ميزانية ولا تُعتمد قبل قرار رئيس مجلس الإدارة)` : "";
  return { title: signal.title, hypothesis: signal.hypothesis + estimate, budgetSAR: 0, horizonDays: signal.horizonDays, source: "TEAM", proposedBy: "rased", id: "idea-daily-" + tenantId + "-" + dayKey, dayKey, generationKey: signal.key, study: { demandEvidence: signal.evidence, evidenceSource: signal.source } };
}
export async function assertIdeaDecisionReady(id: string, tenantId = getTenantId()) {
  const idea = await getIdeaCritical(id, tenantId);
  if (!idea?.aggregate?.assessment?.readyForDecision || idea.aggregate.assessment.version !== 2) {
    throw Object.assign(new Error("الدراسة غير مكتملة. استكمل بيانات الفكرة ومصادرها قبل الاعتماد."), { code: "STUDY_REQUIRED", ideaId: id });
  }
  if (!regulatoryReviewCleared(idea)) {
    throw Object.assign(new Error("يلزم استكمال معيار الإيقاف والفحص النظامي لدى ماجد ومراجعة حارس قبل الاعتماد."), { code: "REGULATORY_REVIEW_REQUIRED", ideaId: id });
  }
  return idea;
}

/** Pure compatibility helpers for domain tests. Production writes use the awaited functions above. */
export function submitIdea(input: SubmitIdeaInput): Idea {
  if (getSupabaseAdmin() || process.env.NODE_ENV === "production") throw new Error("Use submitIdeaCritical for durable writes.");
  const existing = input.id ? store.find((i) => i.id === input.id) : undefined;
  if (existing) return existing;
  const idea = buildIdea(input);
  if (idea.approvalId) createApproval({ id: idea.approvalId, type: "IDEA", title: "فكرة: " + idea.title, detail: idea.aggregate!.summary, amount: idea.budgetSAR, requestedRole: idea.tierLabel, metadata: { ideaId: idea.id, tier: idea.tier }, dedupeKey: "idea-" + idea.id });
  return remember(idea);
}
export function ensureDailyIdea(now = new Date(), signals: OperatingSignal[] = []): Idea | null {
  const dayKey = now.toISOString().slice(0, 10);
  const existing = store.find((i) => i.source === "TEAM" && i.dayKey === dayKey);
  if (existing) return existing;
  const openTitles = listApprovals().filter((a) => a.status === "PENDING").map((a) => a.title);
  const { signal } = pickNewSignal(signals, store, openTitles);
  return signal ? submitIdea(signalInput(signal, dayKey)) : null;
}
export function addRecommendation(id: string, agentId: string, verdict: Verdict, note: string): Idea | null {
  const idea = store.find((i) => i.id === id); if (!idea) return null; addNote(idea, agentId, verdict, note); return idea;
}
export function syncIdeasWithApprovals() {
  const approvals = new Map(listApprovals().map((a) => [a.id, a.status]));
  for (const idea of store) applyDecision(idea, idea.approvalId ? approvals.get(idea.approvalId) : undefined);
}
export function listIdeas(): Idea[] { syncIdeasWithApprovals(); return [...store]; }
export function listApprovedIdeas() { return listIdeas().filter((i) => i.status === "APPROVED").map((i) => ({ ...i, executed: Boolean(i.executedProjectId) })); }
export function markIdeaExecuted(id: string, projectId: string) { const idea = store.find((i) => i.id === id); if (idea) idea.executedProjectId = projectId; }
export function ideaStats(ideas: Idea[] = listIdeas()) {
  return { total: ideas.length, pending: ideas.filter((i) => i.status === "PENDING_APPROVAL").length, studying: ideas.filter((i) => i.status === "UNDER_STUDY").length, approved: ideas.filter((i) => i.status === "APPROVED").length, rejected: ideas.filter((i) => i.status === "REJECTED").length, fromTeam: ideas.filter((i) => i.source === "TEAM").length };
}
export function _clearIdeas() { store.length = 0; }
