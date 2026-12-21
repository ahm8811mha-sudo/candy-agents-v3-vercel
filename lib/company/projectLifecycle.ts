import { randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getTenantId } from "@/lib/tenant";
import { isBridgeAgent } from "@/lib/company/agentBridge";
import { notifyAgent } from "@/lib/company/projectStepsBridge";
import { appendWorkEvent } from "@/lib/company/workEvents";
import { listWorkAttachments, type WorkAttachmentMeta } from "@/lib/company/workAttachments";
import { isDuplicateStep, projectBudgetState, stepAgent, stepEvidence, stepWaitingOn } from "@/lib/company/projectSteps";
import { loadOwnerDecisions, ownerDecisionForProject } from "@/lib/company/projectGovernance";
import { riyadhToday } from "@/lib/company/riyadhTime";
import {
  awaitingChairman,
  chairmanCategory,
  confirmationProof,
  isRealWorldTask,
  summarizeExecutionHonesty,
  taskExecutionState,
  type HonestyTask,
} from "@/lib/company/executionHonesty";
import {
  GateLockedError,
  canOverrideGate,
  computeProjectProgress,
  evaluateStepGate,
  normalizeContactCategory,
  normalizeLifecycleStage,
  normalizeStepPriority,
  stepPriorityToTaskPriority,
  transitionLifecycleStage,
  type ContactCategory,
  type GateStepInput,
  type ProjectLifecycleStage,
  type ProjectProgressSummary,
  type RevisionStatus,
  type StepGateEvaluation,
  type StepPriority,
} from "@/lib/company/projectGates";

export type ProjectNoteItem = {
  id: string;
  projectId: string;
  authorType: "owner" | "agent";
  authorId: string;
  body: string;
  createdAt: string;
};

export type ProjectRevisionItem = {
  id: string;
  projectId: string;
  targetAgentId: string;
  requestedBy: string;
  instruction: string;
  status: RevisionStatus;
  resolutionNote: string | null;
  resolutionAttachmentId: string | null;
  versionTag: string | null;
  createdAt: string;
  resolvedAt: string | null;
};

export type ProjectContactItem = {
  id: string;
  projectId: string;
  category: ContactCategory;
  name: string;
  roleTitle: string;
  responsibility: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  channelNote: string | null;
  createdAt: string;
};

export type ProjectDetailStep = {
  id: string;
  title: string;
  detail: string;
  status: string;
  priority: StepPriority;
  ownerRole: string | null;
  agent: string | null;
  dueDate: string | null;
  scheduledStartAt: string | null;
  dueAt: string | null;
  overdue: boolean;
  progress: number;
  phaseOrder: number;
  phaseLabel: string;
  dependsOnStepIds: string[];
  contactId: string | null;
  contactChannel: string | null;
  gateOverrideReason: string | null;
  gateOverrideBy: string | null;
  gate: StepGateEvaluation;
  executionKind: "INTERNAL" | "REAL_WORLD";
  state: ReturnType<typeof taskExecutionState>;
  proof: ReturnType<typeof confirmationProof>;
  requiresChairman: ReturnType<typeof chairmanCategory>;
  awaitingChairman: ReturnType<typeof awaitingChairman>;
  waitingOn: string | undefined;
  evidence: {
    by: string;
    doneOn: string | null;
    summary: string;
    links: string[];
    files: string[];
    notes?: string | null;
    closedStep?: boolean;
    reviewedBy: string | null;
  } | null;
  output: string | null;
  outputBy: string | null;
  outputAt: string | null;
};

export type ProjectDetailPayload = {
  id: string;
  name: string;
  request: string | null;
  status: string;
  lifecycleStage: ProjectLifecycleStage;
  studyApprovedAt: string | null;
  studyApprovedBy: string | null;
  stageGatingEnabled: boolean;
  projectNumber: number | null;
  createdAt: string | null;
  budgetSAR: number | null;
  budget: ReturnType<typeof projectBudgetState>;
  cancelNote: string | null;
  summary: ReturnType<typeof summarizeExecutionHonesty>;
  executionProgress: ProjectProgressSummary;
  overdueCount: number;
  tasks: ProjectDetailStep[];
  notes: ProjectNoteItem[];
  revisions: ProjectRevisionItem[];
  contacts: ProjectContactItem[];
  attachments: WorkAttachmentMeta[];
};

type RawTaskRow = HonestyTask & {
  id: string;
  project_id: string | null;
  title: string;
  description?: string | null;
  content?: string | null;
  priority?: string | null;
  step_priority?: string | null;
  owner_role?: string | null;
  due_date?: string | null;
  scheduled_start_at?: string | null;
  due_at?: string | null;
  phase_order?: number | null;
  phase_label?: string | null;
  depends_on_step_ids?: unknown;
  contact_id?: string | null;
  contact_channel?: string | null;
  gate_override_reason?: string | null;
  gate_override_by?: string | null;
  progress_percent?: number | null;
  created_at?: string | null;
};

function parseDependsOn(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v || "").trim()).filter(Boolean);
  }
  return [];
}

function toGateInput(row: RawTaskRow): GateStepInput {
  const phaseOrder = Math.max(1, Number(row.phase_order || 1));
  return {
    id: row.id,
    title: row.title,
    status: String(row.status || "TODO"),
    phaseOrder,
    phaseLabel: row.phase_label || ("البوابة " + phaseOrder),
    dependsOnStepIds: parseDependsOn(row.depends_on_step_ids),
    gateOverrideReason: row.gate_override_reason || null,
    gateOverrideBy: row.gate_override_by || null,
    isDuplicate: isDuplicateStep(row),
  };
}

function cleanOptionalText(value: unknown, maxLen = 400): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

export async function getProjectDetail(projectId: string, tenantId = getTenantId()): Promise<ProjectDetailPayload | null> {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  const { data: project, error: projErr } = await client
    .from("projects")
    .select("*")
    .eq("id", projectId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (projErr) throw projErr;
  if (!project) return null;

  const [tasksRes, notesRes, revisionsRes, contactsRes, attachments, ownerDecisions] = await Promise.all([
    client
      .from("tasks")
      .select(
        "id,project_id,title,description,content,status,priority,step_priority,owner_role,due_date,scheduled_start_at,due_at,phase_order,phase_label,depends_on_step_ids,contact_id,contact_channel,gate_override_reason,gate_override_by,progress_percent,created_at,metadata",
      )
      .eq("tenant_id", tenantId)
      .eq("project_id", projectId)
      .order("phase_order", { ascending: true })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),
    client
      .from("project_notes")
      .select("id,project_id,author_type,author_id,body,created_at")
      .eq("tenant_id", tenantId)
      .eq("project_id", projectId)
      .order("created_at", { ascending: false }),
    client
      .from("project_revisions")
      .select("id,project_id,target_agent_id,requested_by,instruction,status,resolution_note,resolution_attachment_id,version_tag,created_at,resolved_at")
      .eq("tenant_id", tenantId)
      .eq("project_id", projectId)
      .order("created_at", { ascending: false }),
    client
      .from("project_contacts")
      .select("id,project_id,category,name,role_title,responsibility,phone,whatsapp,email,channel_note,created_at")
      .eq("tenant_id", tenantId)
      .eq("project_id", projectId)
      .is("archived_at", null)
      .order("created_at", { ascending: true }),
    listWorkAttachments({ projectIds: [projectId] }, tenantId).catch(() => [] as WorkAttachmentMeta[]),
    loadOwnerDecisions(tenantId).catch(() => []),
  ]);

  if (tasksRes.error) throw tasksRes.error;
  if (notesRes.error) throw notesRes.error;
  if (revisionsRes.error) throw revisionsRes.error;
  if (contactsRes.error) throw contactsRes.error;

  const rawTasks = ((tasksRes.data || []) as RawTaskRow[]).filter((t) => !isDuplicateStep(t));
  const stageGatingEnabled = Boolean((project as Record<string, unknown>).stage_gating_enabled);
  const gateInputs = rawTasks.map(toGateInput);
  const today = riyadhToday();

  const tasks: ProjectDetailStep[] = rawTasks.map((task, idx) => {
    const gate = evaluateStepGate(gateInputs[idx], gateInputs, { stageGatingEnabled });
    const dueStr = task.due_at || task.due_date || null;
    const state = taskExecutionState(task);
    const overdue = Boolean(
      dueStr &&
        String(task.status).toUpperCase() !== "CANCELLED" &&
        String(dueStr).slice(0, 10) < today &&
        state !== "REAL_DONE" &&
        state !== "INTERNAL_DONE",
    );
    const ev = stepEvidence(task as never);
    const phaseOrder = Math.max(1, Number(task.phase_order || 1));
    return {
      id: task.id,
      title: task.title,
      detail: String(task.description || task.content || "").trim(),
      status: String(task.status || "TODO"),
      priority: normalizeStepPriority(task.step_priority || task.priority),
      ownerRole: task.owner_role || null,
      agent: stepAgent(task) || null,
      dueDate: task.due_date || null,
      scheduledStartAt: task.scheduled_start_at || null,
      dueAt: task.due_at || task.due_date || null,
      overdue,
      progress: Number(task.progress_percent || 0),
      phaseOrder,
      phaseLabel: task.phase_label || ("البوابة " + phaseOrder),
      dependsOnStepIds: parseDependsOn(task.depends_on_step_ids),
      contactId: task.contact_id || null,
      contactChannel: task.contact_channel || null,
      gateOverrideReason: task.gate_override_reason || null,
      gateOverrideBy: task.gate_override_by || null,
      gate,
      executionKind: isRealWorldTask(task) ? "REAL_WORLD" : "INTERNAL",
      state,
      proof: confirmationProof(task),
      requiresChairman: chairmanCategory(task),
      awaitingChairman: awaitingChairman(task),
      waitingOn: stepWaitingOn(task as never),
      evidence: ev
        ? { ...ev, reviewedBy: typeof task.metadata?.reviewedBy === "string" ? task.metadata.reviewedBy : null }
        : null,
      output: typeof task.metadata?.output === "string" ? task.metadata.output : null,
      outputBy: typeof task.metadata?.outputBy === "string" ? task.metadata.outputBy : null,
      outputAt: typeof task.metadata?.outputAt === "string" ? task.metadata.outputAt : null,
    };
  });

  const summary = summarizeExecutionHonesty(rawTasks);
  const executionProgress = computeProjectProgress(gateInputs, { stageGatingEnabled });

  const projRec = project as Record<string, unknown>;
  const notes: ProjectNoteItem[] = ((notesRes.data || []) as Record<string, unknown>[]).map((n) => ({
    id: String(n.id),
    projectId: String(n.project_id),
    authorType: n.author_type === "agent" ? "agent" : "owner",
    authorId: String(n.author_id),
    body: String(n.body),
    createdAt: String(n.created_at),
  }));

  const revisions: ProjectRevisionItem[] = ((revisionsRes.data || []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    projectId: String(r.project_id),
    targetAgentId: String(r.target_agent_id),
    requestedBy: String(r.requested_by),
    instruction: String(r.instruction),
    status: String(r.status || "OPEN").toUpperCase() as RevisionStatus,
    resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
    resolutionAttachmentId: r.resolution_attachment_id ? String(r.resolution_attachment_id) : null,
    versionTag: r.version_tag ? String(r.version_tag) : null,
    createdAt: String(r.created_at),
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
  }));

  const contacts: ProjectContactItem[] = ((contactsRes.data || []) as Record<string, unknown>[]).map((c) => ({
    id: String(c.id),
    projectId: String(c.project_id),
    category: normalizeContactCategory(c.category) || "employee",
    name: String(c.name),
    roleTitle: String(c.role_title),
    responsibility: c.responsibility ? String(c.responsibility) : null,
    phone: c.phone ? String(c.phone) : null,
    whatsapp: c.whatsapp ? String(c.whatsapp) : null,
    email: c.email ? String(c.email) : null,
    channelNote: c.channel_note ? String(c.channel_note) : null,
    createdAt: String(c.created_at),
  }));

  return {
    id: String(projRec.id),
    name: String(projRec.name || "مشروع بلا اسم"),
    request: projRec.request ? String(projRec.request) : null,
    status: String(projRec.status || "ACTIVE"),
    lifecycleStage: normalizeLifecycleStage(projRec.lifecycle_stage),
    studyApprovedAt: projRec.study_approved_at ? String(projRec.study_approved_at) : null,
    studyApprovedBy: projRec.study_approved_by ? String(projRec.study_approved_by) : null,
    stageGatingEnabled,
    projectNumber: (projRec.project_number as number | null) ?? null,
    createdAt: (projRec.created_at as string | null) ?? null,
    budgetSAR: Number(projRec.budget || projRec.budget_sar || 0) || null,
    budget: projectBudgetState(
      { ...projRec, budget: projRec.budget || projRec.budget_sar },
      Number(projRec.approved_budget || 0) > 0
        ? ownerDecisionForProject(
            { id: projRec.id, approved_budget: projRec.approved_budget, financial_snapshot: projRec.financial_snapshot },
            ownerDecisions,
          )
        : null,
    ),
    cancelNote: projRec.cancel_note ? String(projRec.cancel_note) : null,
    summary,
    executionProgress,
    overdueCount: tasks.filter((t) => t.overdue).length,
    tasks,
    notes,
    revisions,
    contacts,
    attachments,
  };
}

/**
 * Administrative 0-SAR study approval: moves project to IN_EXECUTION.
 * Monetary spend (>0 SAR) remains strictly gated by the independent spend chain.
 */
export async function approveProjectStudy(
  projectId: string,
  actor = "owner",
  tenantId = getTenantId(),
) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  const { data: project, error } = await client
    .from("projects")
    .select("id,name,status,lifecycle_stage")
    .eq("id", projectId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (error) throw error;
  if (!project) throw new Error("المشروع غير موجود.");
  if (String(project.status || "").toUpperCase() === "CANCELLED") {
    throw new Error("لا يمكن اعتماد مشروع ملغى.");
  }

  const fromStage = normalizeLifecycleStage(project.lifecycle_stage);
  const nextStage = transitionLifecycleStage(fromStage, "approve_study");
  const approvedAt = new Date().toISOString();

  const { error: updateErr } = await client
    .from("projects")
    .update({
      lifecycle_stage: nextStage,
      study_approved_at: approvedAt,
      study_approved_by: actor,
    })
    .eq("id", projectId)
    .eq("tenant_id", tenantId);

  if (updateErr) throw updateErr;

  await appendWorkEvent({
    entityType: "task",
    entityId: projectId,
    actor,
    action: "project_study_approved",
    fromState: fromStage,
    toState: nextStage,
    note: ("اعتماد دراسة المشروع للانتقال إلى التنفيذ (اعتماد تشغيلي 0 ر.س): " + String(project.name || "")).slice(0, 600),
    evidence: "owner-session",
  }).catch(() => undefined);

  await Promise.all([
    notifyAgent(
      "sultan",
      "اعتمد أحمد دراسة مشروع «" + String(project.name || "") + "» للانتقال إلى التنفيذ الفعلي (اعتماد تشغيلي 0 ر.س). البوابة 1 مفتوحة للعمل الآن، وأي صرف مالي يبقى خاضعاً لسلسلة الاعتماد المالي المستقلة.",
    ).catch(() => undefined),
    notifyAgent(
      "diwan",
      "تم اعتماد مشروع «" + String(project.name || "") + "» ودخل مرحلة التنفيذ (IN_EXECUTION). يرجى تفعيل متابعة البوابة 1 والجدول الزمني.",
    ).catch(() => undefined),
  ]);

  return {
    projectId,
    projectName: String(project.name || ""),
    lifecycleStage: nextStage,
    approvedBy: actor,
    approvedAt,
  };
}

export async function reopenProjectStudy(
  projectId: string,
  actor = "owner",
  note?: string,
  tenantId = getTenantId(),
) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  const { data: project, error } = await client
    .from("projects")
    .select("id,name,status,lifecycle_stage")
    .eq("id", projectId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (error) throw error;
  if (!project) throw new Error("المشروع غير موجود.");
  if (String(project.status || "").toUpperCase() === "CANCELLED") {
    throw new Error("لا يمكن إعادة فتح مشروع ملغى.");
  }

  const fromStage = normalizeLifecycleStage(project.lifecycle_stage);
  const nextStage = transitionLifecycleStage(fromStage, "reopen_study");

  const { error: updateErr } = await client
    .from("projects")
    .update({ lifecycle_stage: nextStage })
    .eq("id", projectId)
    .eq("tenant_id", tenantId);

  if (updateErr) throw updateErr;

  if (note && note.trim()) {
    await addProjectNote(
      projectId,
      { authorType: actor === "owner" ? "owner" : "agent", authorId: actor, body: "[إعادة فتح للمراجعة] " + note.trim() },
      tenantId,
    );
  }

  await appendWorkEvent({
    entityType: "task",
    entityId: projectId,
    actor,
    action: "project_study_reopened",
    fromState: fromStage,
    toState: nextStage,
    note: note?.trim() || ("إعادة فتح مشروع «" + String(project.name || "") + "» للمراجعة"),
    evidence: null,
  }).catch(() => undefined);

  return { projectId, lifecycleStage: nextStage };
}

export async function setProjectLifecycleStage(
  projectId: string,
  lifecycleStage: ProjectLifecycleStage,
  actor = "bridge-master",
  note?: string,
  tenantId = getTenantId(),
) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  const { data: project, error } = await client
    .from("projects")
    .select("id,name,lifecycle_stage")
    .eq("id", projectId)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw error;
  if (!project) throw new Error("المشروع غير موجود.");

  const patch: Record<string, unknown> = { lifecycle_stage: lifecycleStage };
  if (lifecycleStage === "IN_EXECUTION") {
    patch.study_approved_at = new Date().toISOString();
    patch.study_approved_by = actor;
  }

  const { error: updateErr } = await client
    .from("projects")
    .update(patch)
    .eq("id", projectId)
    .eq("tenant_id", tenantId);
  if (updateErr) throw updateErr;

  await appendWorkEvent({
    entityType: "task",
    entityId: projectId,
    actor,
    action: "project_lifecycle_set",
    fromState: String(project.lifecycle_stage || "STUDY_READY"),
    toState: lifecycleStage,
    note: note?.trim() || ("تحديث حالة دورة حياة المشروع إلى " + lifecycleStage),
    evidence: null,
  }).catch(() => undefined);

  return { projectId, lifecycleStage };
}

export async function addProjectNote(
  projectId: string,
  input: { authorType: "owner" | "agent"; authorId: string; body: string },
  tenantId = getTenantId(),
): Promise<ProjectNoteItem> {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  const body = String(input.body || "").trim();
  if (body.length < 2) throw new Error("نص الملاحظة قصير جداً.");
  if (body.length > 4000) throw new Error("نص الملاحظة أطول من الحد المسموح.");

  const id = "pnote-" + Date.now().toString(36) + "-" + randomUUID().slice(0, 8);
  const createdAt = new Date().toISOString();
  const { error } = await client.from("project_notes").insert({
    id,
    tenant_id: tenantId,
    project_id: projectId,
    author_type: input.authorType,
    author_id: input.authorId,
    body,
    created_at: createdAt,
  });

  if (error) throw error;

  await appendWorkEvent({
    entityType: "task",
    entityId: projectId,
    actor: input.authorId,
    action: "project_note_added",
    fromState: null,
    toState: null,
    note: body.slice(0, 600),
    evidence: id,
  }).catch(() => undefined);

  return {
    id,
    projectId,
    authorType: input.authorType,
    authorId: input.authorId,
    body,
    createdAt,
  };
}

export async function requestProjectRevision(
  projectId: string,
  input: { targetAgentId: string; requestedBy: string; instruction: string; versionTag?: string },
  tenantId = getTenantId(),
) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  if (!isBridgeAgent(input.targetAgentId)) {
    throw new Error("الموظف المحدد غير معروف: " + input.targetAgentId);
  }
  const instruction = String(input.instruction || "").trim();
  if (instruction.length < 3) throw new Error("تعليمات التعديل قصيرة جداً.");
  if (instruction.length > 4000) throw new Error("تعليمات التعديل أطول من الحد المسموح.");

  const { data: project, error } = await client
    .from("projects")
    .select("id,name,status,lifecycle_stage")
    .eq("id", projectId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (error) throw error;
  if (!project) throw new Error("المشروع غير موجود.");
  if (String(project.status || "").toUpperCase() === "CANCELLED") {
    throw new Error("لا يمكن طلب تعديل على مشروع ملغى.");
  }

  const id = "prev-" + Date.now().toString(36) + "-" + randomUUID().slice(0, 8);
  const createdAt = new Date().toISOString();
  const { error: insertErr } = await client.from("project_revisions").insert({
    id,
    tenant_id: tenantId,
    project_id: projectId,
    target_agent_id: input.targetAgentId,
    requested_by: input.requestedBy,
    instruction,
    status: "OPEN",
    version_tag: cleanOptionalText(input.versionTag, 60),
    created_at: createdAt,
  });
  if (insertErr) throw insertErr;

  const fromStage = normalizeLifecycleStage(project.lifecycle_stage);
  const nextStage = transitionLifecycleStage(fromStage, "request_revision");
  if (nextStage !== fromStage) {
    await client
      .from("projects")
      .update({ lifecycle_stage: nextStage })
      .eq("id", projectId)
      .eq("tenant_id", tenantId);
  }

  const projectName = String(project.name || "المشروع");
  await Promise.all([
    notifyAgent(
      input.targetAgentId,
      "طلب تعديل موجّه من أحمد على مشروع «" + projectName + "» (رقم الطلب " + id + "): " + instruction,
    ).catch(() => undefined),
    input.targetAgentId !== "diwan"
      ? notifyAgent(
          "diwan",
          "[نسخة متابعة] طلب تعديل موجّه للموظف (" + input.targetAgentId + ") على مشروع «" + projectName + "» (رقم الطلب " + id + "): " + instruction,
        ).catch(() => undefined)
      : Promise.resolve(),
  ]);

  await appendWorkEvent({
    entityType: "task",
    entityId: projectId,
    actor: input.requestedBy,
    action: "project_revision_requested",
    fromState: fromStage,
    toState: nextStage,
    note: ("طلب تعديل موجّه إلى " + input.targetAgentId + ": " + instruction).slice(0, 600),
    evidence: id,
  }).catch(() => undefined);

  return {
    revision: {
      id,
      projectId,
      targetAgentId: input.targetAgentId,
      requestedBy: input.requestedBy,
      instruction,
      status: "OPEN" as RevisionStatus,
      resolutionNote: null,
      resolutionAttachmentId: null,
      versionTag: cleanOptionalText(input.versionTag, 60),
      createdAt,
      resolvedAt: null,
    },
    projectName,
    lifecycleStage: nextStage,
  };
}

export async function resolveProjectRevision(
  projectId: string,
  input: {
    revisionId: string;
    actor: string;
    resolutionNote: string;
    resolutionAttachmentId?: string;
    versionTag?: string;
  },
  tenantId = getTenantId(),
) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  const { data: rev, error: revErr } = await client
    .from("project_revisions")
    .select("id,project_id,status")
    .eq("id", input.revisionId)
    .eq("project_id", projectId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (revErr) throw revErr;
  if (!rev) throw new Error("طلب التعديل غير موجود.");

  const resolvedAt = new Date().toISOString();
  const { error: updErr } = await client
    .from("project_revisions")
    .update({
      status: "RESOLVED",
      resolution_note: String(input.resolutionNote || "").trim().slice(0, 4000),
      resolution_attachment_id: cleanOptionalText(input.resolutionAttachmentId, 160),
      version_tag: cleanOptionalText(input.versionTag, 60),
      resolved_at: resolvedAt,
    })
    .eq("id", input.revisionId)
    .eq("tenant_id", tenantId);

  if (updErr) throw updErr;

  const [{ data: project }, { count: openCount }] = await Promise.all([
    client.from("projects").select("id,lifecycle_stage").eq("id", projectId).eq("tenant_id", tenantId).maybeSingle(),
    client
      .from("project_revisions")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .eq("tenant_id", tenantId)
      .in("status", ["OPEN", "IN_PROGRESS"]),
  ]);

  let lifecycleStage = normalizeLifecycleStage(project?.lifecycle_stage);
  if (lifecycleStage === "REVISION_REQUESTED" && (openCount ?? 0) === 0) {
    lifecycleStage = "STUDY_READY";
    await client.from("projects").update({ lifecycle_stage: lifecycleStage }).eq("id", projectId).eq("tenant_id", tenantId);
  }

  await appendWorkEvent({
    entityType: "task",
    entityId: projectId,
    actor: input.actor,
    action: "project_revision_resolved",
    fromState: "OPEN",
    toState: "RESOLVED",
    note: ("تم تنفيذ التعديل (" + input.revisionId + "): " + input.resolutionNote).slice(0, 600),
    evidence: input.resolutionAttachmentId || input.revisionId,
  }).catch(() => undefined);

  return { revisionId: input.revisionId, status: "RESOLVED" as const, resolvedAt, lifecycleStage };
}

/**
 * Enforces the Hard Gate Lock for a task (used by both Owner UI and Bridge APIs).
 * Throws GateLockedError if locked and no valid Owner/Sultan override reason is given.
 */
export async function enforceStepGateForTask(
  taskId: string,
  actor: string,
  overrideReason?: string | null,
  tenantId = getTenantId(),
): Promise<{ projectId: string | null; overridden: boolean; gate: StepGateEvaluation }> {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  const { data: task, error: taskErr } = await client
    .from("tasks")
    .select("id,project_id,title,status,phase_order,phase_label,depends_on_step_ids,gate_override_reason,gate_override_by,metadata")
    .eq("id", taskId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (taskErr) throw taskErr;
  if (!task) throw new Error("الخطوة غير موجودة.");
  if (!task.project_id) {
    return {
      projectId: null,
      overridden: false,
      gate: { locked: false, blockedByPhase: null, blockedByPhaseLabel: null, blockedByStepIds: [], reason: null },
    };
  }

  const [{ data: project }, { data: siblings, error: sibErr }] = await Promise.all([
    client.from("projects").select("id,stage_gating_enabled").eq("id", task.project_id).eq("tenant_id", tenantId).maybeSingle(),
    client
      .from("tasks")
      .select("id,project_id,title,status,phase_order,phase_label,depends_on_step_ids,gate_override_reason,gate_override_by,metadata")
      .eq("project_id", task.project_id)
      .eq("tenant_id", tenantId),
  ]);

  if (sibErr) throw sibErr;
  const stageGatingEnabled = Boolean(project?.stage_gating_enabled);
  const allInputs = ((siblings || []) as RawTaskRow[]).map(toGateInput);
  const targetInput = toGateInput(task as RawTaskRow);
  const gate = evaluateStepGate(targetInput, allInputs, { stageGatingEnabled });

  if (!gate.locked) {
    return { projectId: String(task.project_id), overridden: false, gate };
  }

  if (canOverrideGate(actor, overrideReason)) {
    const cleanReason = String(overrideReason).trim().slice(0, 500);
    await client
      .from("tasks")
      .update({ gate_override_reason: cleanReason, gate_override_by: actor })
      .eq("id", taskId)
      .eq("tenant_id", tenantId);

    await appendWorkEvent({
      entityType: "task",
      entityId: taskId,
      actor,
      action: "project_gate_override",
      fromState: "LOCKED",
      toState: "OVERRIDDEN",
      note: ("تجاوز استثنائي موثّق لبوابة الخطوة «" + String(task.title || "") + "»: " + cleanReason).slice(0, 600),
      evidence: actor,
    }).catch(() => undefined);

    return { projectId: String(task.project_id), overridden: true, gate: { ...gate, locked: false } };
  }

  throw new GateLockedError(gate);
}

/**
 * Toggles a project step DONE / TODO (Owner or Sultan) while enforcing Hard Gate Lock
 * and automatically recalculating project completion progress & lifecycle stage.
 */
export async function toggleProjectStep(
  projectId: string,
  input: {
    taskId: string;
    done: boolean;
    actor: string;
    overrideReason?: string;
    evidenceNote?: string;
  },
  tenantId = getTenantId(),
) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  const { data: task, error: taskErr } = await client
    .from("tasks")
    .select("id,project_id,title,status,progress_percent,metadata")
    .eq("id", input.taskId)
    .eq("project_id", projectId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (taskErr) throw taskErr;
  if (!task) throw new Error("الخطوة غير موجودة في هذا المشروع.");

  let overridden = false;
  if (input.done) {
    const check = await enforceStepGateForTask(input.taskId, input.actor, input.overrideReason, tenantId);
    overridden = check.overridden;
  }

  const now = new Date().toISOString();
  const nextStatus = input.done ? "DONE" : "TODO";
  const nextProgress = input.done ? 100 : 0;
  const existingMeta = (task.metadata && typeof task.metadata === "object" ? task.metadata : {}) as Record<string, unknown>;
  const nextMeta = { ...existingMeta };
  if (input.done && input.evidenceNote?.trim()) {
    nextMeta.evidence = {
      by: input.actor,
      doneOn: now.slice(0, 10),
      summary: input.evidenceNote.trim().slice(0, 1000),
      links: [],
      files: [],
      closedStep: true,
    };
  }

  const { error: updErr } = await client
    .from("tasks")
    .update({
      status: nextStatus,
      progress_percent: nextProgress,
      completed_at: input.done ? now : null,
      metadata: nextMeta,
      updated_at: now,
    })
    .eq("id", input.taskId)
    .eq("tenant_id", tenantId);

  if (updErr) throw updErr;

  const [{ data: project }, { data: allTasks }] = await Promise.all([
    client.from("projects").select("id,lifecycle_stage,stage_gating_enabled").eq("id", projectId).eq("tenant_id", tenantId).maybeSingle(),
    client
      .from("tasks")
      .select("id,title,status,phase_order,phase_label,depends_on_step_ids,gate_override_reason,gate_override_by,metadata")
      .eq("project_id", projectId)
      .eq("tenant_id", tenantId),
  ]);

  const gateInputs = ((allTasks || []) as RawTaskRow[]).map(toGateInput);
  const progress = computeProjectProgress(gateInputs, { stageGatingEnabled: Boolean(project?.stage_gating_enabled) });
  let lifecycleStage = normalizeLifecycleStage(project?.lifecycle_stage);

  if (lifecycleStage === "IN_EXECUTION" && progress.total > 0 && progress.done === progress.total) {
    lifecycleStage = "COMPLETED";
    await client.from("projects").update({ lifecycle_stage: lifecycleStage }).eq("id", projectId).eq("tenant_id", tenantId);
  } else if (lifecycleStage === "COMPLETED" && progress.done < progress.total) {
    lifecycleStage = "IN_EXECUTION";
    await client.from("projects").update({ lifecycle_stage: lifecycleStage }).eq("id", projectId).eq("tenant_id", tenantId);
  }

  await appendWorkEvent({
    entityType: "task",
    entityId: input.taskId,
    actor: input.actor,
    action: input.done ? "project_step_checked" : "project_step_unchecked",
    fromState: String(task.status || "TODO"),
    toState: nextStatus,
    note: ((input.done ? "إنجاز" : "إعادة فتح") + " خطوة «" + String(task.title || "") + "» (تقدم المشروع: " + progress.percent + "%)" + (overridden ? " [تجاوز بوابة موثّق]" : "")).slice(0, 600),
    evidence: input.evidenceNote?.trim() || null,
  }).catch(() => undefined);

  return {
    taskId: input.taskId,
    status: nextStatus,
    progressPercent: nextProgress,
    overridden,
    projectProgress: progress,
    lifecycleStage,
  };
}

export async function listProjectContacts(projectId: string, tenantId = getTenantId()): Promise<ProjectContactItem[]> {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  const { data, error } = await client
    .from("project_contacts")
    .select("id,project_id,category,name,role_title,responsibility,phone,whatsapp,email,channel_note,created_at")
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId)
    .is("archived_at", null)
    .order("created_at", { ascending: true });

  if (error) throw error;
  return ((data || []) as Record<string, unknown>[]).map((c) => ({
    id: String(c.id),
    projectId: String(c.project_id),
    category: normalizeContactCategory(c.category) || "employee",
    name: String(c.name),
    roleTitle: String(c.role_title),
    responsibility: c.responsibility ? String(c.responsibility) : null,
    phone: c.phone ? String(c.phone) : null,
    whatsapp: c.whatsapp ? String(c.whatsapp) : null,
    email: c.email ? String(c.email) : null,
    channelNote: c.channel_note ? String(c.channel_note) : null,
    createdAt: String(c.created_at),
  }));
}

export type UpsertContactInput = {
  id?: string;
  category: ContactCategory;
  name: string;
  roleTitle: string;
  responsibility?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  channelNote?: string | null;
};

export async function upsertProjectContacts(
  projectId: string,
  contacts: UpsertContactInput[],
  tenantId = getTenantId(),
): Promise<ProjectContactItem[]> {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  const saved: ProjectContactItem[] = [];
  for (const item of contacts) {
    const category = normalizeContactCategory(item.category);
    if (!category) throw new Error("فئة جهة تواصل غير صالحة: " + item.category);
    const name = String(item.name || "").trim().slice(0, 160);
    const roleTitle = String(item.roleTitle || "").trim().slice(0, 160);
    if (!name || !roleTitle) throw new Error("اسم جهة التواصل والمسمى الوظيفي مطلوبان.");

    const id = item.id?.trim() || ("pcon-" + Date.now().toString(36) + "-" + randomUUID().slice(0, 8));
    const now = new Date().toISOString();
    const row = {
      id,
      tenant_id: tenantId,
      project_id: projectId,
      category,
      name,
      role_title: roleTitle,
      responsibility: cleanOptionalText(item.responsibility, 400),
      phone: cleanOptionalText(item.phone, 40),
      whatsapp: cleanOptionalText(item.whatsapp, 40),
      email: cleanOptionalText(item.email, 160),
      channel_note: cleanOptionalText(item.channelNote, 240),
      archived_at: null,
      created_at: now,
    };

    const { error } = await client.from("project_contacts").upsert(row, { onConflict: "id" });
    if (error) throw error;

    saved.push({
      id,
      projectId,
      category,
      name,
      roleTitle,
      responsibility: row.responsibility,
      phone: row.phone,
      whatsapp: row.whatsapp,
      email: row.email,
      channelNote: row.channel_note,
      createdAt: now,
    });
  }
  return saved;
}

export async function archiveProjectContact(projectId: string, contactId: string, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  const { error } = await client
    .from("project_contacts")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", contactId)
    .eq("project_id", projectId)
    .eq("tenant_id", tenantId);

  if (error) throw error;
  return { archived: true, contactId };
}

export type ConfigureGateStepInput = {
  key?: string;
  id?: string;
  title: string;
  detail?: string;
  ownerAgentId: string;
  phaseOrder: number;
  phaseLabel: string;
  priority?: StepPriority;
  dependsOnKeys?: string[];
  scheduledStartAt?: string | null;
  dueAt?: string | null;
  contactId?: string | null;
  contactChannel?: string | null;
  status?: "TODO" | "IN_PROGRESS" | "DONE";
};

export async function configureProjectGates(
  projectId: string,
  input: {
    stageGatingEnabled: boolean;
    lifecycleStage?: ProjectLifecycleStage;
    archiveExistingSteps?: boolean;
    steps: ConfigureGateStepInput[];
    actor?: string;
  },
  tenantId = getTenantId(),
) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("قاعدة البيانات غير مهيأة.");

  const { data: project, error: projErr } = await client
    .from("projects")
    .select("id,name,status,lifecycle_stage")
    .eq("id", projectId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (projErr) throw projErr;
  if (!project) throw new Error("المشروع غير موجود.");

  for (const s of input.steps) {
    if (!isBridgeAgent(s.ownerAgentId)) {
      throw new Error("موظف غير معروف في خطوة البوابة: " + s.ownerAgentId);
    }
  }

  const projectPatch: Record<string, unknown> = {
    stage_gating_enabled: input.stageGatingEnabled,
  };
  if (input.lifecycleStage) {
    projectPatch.lifecycle_stage = input.lifecycleStage;
  }
  const { error: pUpdErr } = await client
    .from("projects")
    .update(projectPatch)
    .eq("id", projectId)
    .eq("tenant_id", tenantId);
  if (pUpdErr) throw pUpdErr;

  if (input.archiveExistingSteps) {
    await client
      .from("tasks")
      .update({
        status: "CANCELLED",
        updated_at: new Date().toISOString(),
      })
      .eq("project_id", projectId)
      .eq("tenant_id", tenantId)
      .neq("status", "CANCELLED");
  }

  const keyToId = new Map<string, string>();
  const prepared = input.steps.map((s, idx) => {
    const id = s.id?.trim() || ("step-gate-" + projectId.slice(0, 8) + "-p" + s.phaseOrder + "-" + (idx + 1) + "-" + randomUUID().slice(0, 6));
    if (s.key) keyToId.set(s.key, id);
    return { ...s, resolvedId: id };
  });

  const now = new Date().toISOString();
  const createdSteps: Array<{ id: string; key: string | null; title: string; phaseOrder: number; ownerAgentId: string }> = [];

  for (const step of prepared) {
    const depIds = (step.dependsOnKeys || [])
      .map((k) => keyToId.get(k) || k)
      .filter(Boolean);
    const stepPriority = normalizeStepPriority(step.priority || "P2");
    const status = step.status || "TODO";
    const progressPercent = status === "DONE" ? 100 : status === "IN_PROGRESS" ? 30 : 0;

    const row = {
      id: step.resolvedId,
      tenant_id: tenantId,
      project_id: projectId,
      title: step.title.trim().slice(0, 240),
      description: cleanOptionalText(step.detail, 4000),
      status,
      priority: stepPriorityToTaskPriority(stepPriority),
      step_priority: stepPriority,
      owner_role: step.ownerAgentId,
      due_date: step.dueAt || null,
      scheduled_start_at: step.scheduledStartAt || null,
      due_at: step.dueAt || null,
      phase_order: Math.max(1, Math.floor(step.phaseOrder)),
      phase_label: step.phaseLabel.trim().slice(0, 160),
      depends_on_step_ids: depIds,
      contact_id: cleanOptionalText(step.contactId, 160),
      contact_channel: cleanOptionalText(step.contactChannel, 160),
      progress_percent: progressPercent,
      completed_at: status === "DONE" ? now : null,
      metadata: {
        agent: step.ownerAgentId,
        phaseOrder: Math.max(1, Math.floor(step.phaseOrder)),
        phaseLabel: step.phaseLabel.trim().slice(0, 160),
        stageGateKey: step.key || null,
      },
      created_at: now,
      updated_at: now,
    };

    const { error: upErr } = await client.from("tasks").upsert(row, { onConflict: "id" });
    if (upErr) throw upErr;

    createdSteps.push({
      id: step.resolvedId,
      key: step.key || null,
      title: row.title,
      phaseOrder: row.phase_order,
      ownerAgentId: step.ownerAgentId,
    });
  }

  await appendWorkEvent({
    entityType: "task",
    entityId: projectId,
    actor: input.actor || "bridge-master",
    action: "project_gates_configured",
    fromState: String(project.lifecycle_stage || "STUDY_READY"),
    toState: input.lifecycleStage || String(project.lifecycle_stage || "STUDY_READY"),
    note: ("تهيئة بوابات التنفيذ المتسلسلة (" + createdSteps.length + " خطوات، قفل البوابات: " + (input.stageGatingEnabled ? "مفعّل" : "معطّل") + ")").slice(0, 600),
    evidence: null,
  }).catch(() => undefined);

  return {
    projectId,
    stageGatingEnabled: input.stageGatingEnabled,
    lifecycleStage: input.lifecycleStage || normalizeLifecycleStage(project.lifecycle_stage),
    steps: createdSteps,
  };
}
