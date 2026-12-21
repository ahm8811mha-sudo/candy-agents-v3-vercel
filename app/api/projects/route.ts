/**
 * Projects with their tasks, summarised honestly.
 *
 * The dashboard endpoint returns projects and tasks as two flat lists without
 * metadata, so nothing downstream could tell an internal deliverable from a
 * real-world step — which is exactly the difference that decides whether a
 * project is genuinely finished. This route joins the two, carries the metadata
 * the honesty rules depend on, and does the counting server-side so the number
 * on the screen is the number the rules produce.
 */

import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { requireCompanyContext } from "@/lib/company-os/context";
import { logError } from "@/lib/logger";
import { riyadhToday } from "@/lib/company/riyadhTime";
import { loadOwnerDecisions, ownerDecisionForProject } from "@/lib/company/projectGovernance";
import { isDuplicateStep, projectBudgetState, readDueRule, stepAgent, stepEvidence, stepWaitingOn } from "@/lib/company/projectSteps";
import { listWorkAttachments, type WorkAttachmentMeta } from "@/lib/company/workAttachments";
import { computeProjectProgress, normalizeLifecycleStage } from "@/lib/company/projectGates";
import {
  awaitingChairman,
  chairmanCategory,
  confirmationProof,
  isRealWorldTask,
  summarizeExecutionHonesty,
  taskExecutionState,
  type HonestyTask,
} from "@/lib/company/executionHonesty";

type TaskRow = HonestyTask & {
  id: string;
  project_id: string | null;
  title: string;
  description?: string | null;
  content?: string | null;
  priority?: string | null;
  owner_role?: string | null;
  due_date?: string | null;
  created_at?: string | null;
};

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireCompanyContext(req);
  if (!auth.ok) return auth.response;
  const tenantId = auth.context.tenantId;
  try {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({
        ok: true,
        configured: false,
        projects: [],
        message: "قاعدة البيانات غير مهيأة على هذا النشر، فلا توجد مشاريع محفوظة لعرضها.",
      });
    }

    const projectRows: Record<string, unknown>[] = [];
    for (let offset = 0; ; offset += 250) {
      const { data, error } = await supabase.from("projects").select("*").eq("tenant_id", tenantId)
        .order("created_at", { ascending: false }).order("id").range(offset, offset + 249);
      if (error) throw error;
      projectRows.push(...(data || []));
      if (!data || data.length < 250) break;
    }
    const tasks: TaskRow[] = [];
    for (let batch = 0; batch < projectRows.length; batch += 100) {
      const ids = projectRows.slice(batch, batch + 100).map((project) => String(project.id));
      for (let offset = 0; ; offset += 250) {
        const { data, error } = await supabase.from("tasks")
          .select("id,project_id,title,description,content,status,priority,step_priority,owner_role,due_date,due_at,phase_order,phase_label,depends_on_step_ids,gate_override_reason,gate_override_by,progress_percent,created_at,metadata")
          .eq("tenant_id", tenantId).in("project_id", ids).order("created_at").order("id").range(offset, offset + 249);
        if (error) throw error;
        tasks.push(...((data || []) as TaskRow[]));
        if (!data || data.length < 250) break;
      }
    }
    const tasksByProject = new Map<string, TaskRow[]>();
    for (const task of tasks) {
      if (!task.project_id) continue;
      const group = tasksByProject.get(task.project_id) || [];
      group.push(task); tasksByProject.set(task.project_id, group);
    }
    const today = riyadhToday();
    const ownerDecisions = await loadOwnerDecisions(tenantId);
    const projectIds = projectRows.map((project) => String(project.id));
    const allAttachments = projectIds.length ? await listWorkAttachments({ projectIds }, tenantId).catch(() => [] as WorkAttachmentMeta[]) : [];
    const attachmentsByProject = new Map<string, WorkAttachmentMeta[]>();
    for (const att of allAttachments) {
      if (!att.projectId) continue;
      const list = attachmentsByProject.get(att.projectId) || [];
      list.push(att);
      attachmentsByProject.set(att.projectId, list);
    }

    const projects = projectRows.map((project: Record<string, unknown>) => {
      // Merged duplicates stay in the database for the audit trail, not on the board.
      const projectTasks = (tasksByProject.get(String(project.id)) || []).filter((task) => !isDuplicateStep(task));
      const summary = summarizeExecutionHonesty(projectTasks);
      const shaped = projectTasks.map((task) => ({
        id: task.id,
        title: task.title,
        detail: String(task.description || task.content || "").trim(),
        status: task.status,
        priority: task.priority || null,
        ownerRole: task.owner_role || null,
        dueDate: task.due_date || null,
        overdue: Boolean(task.due_date && String(task.status).toUpperCase() !== "CANCELLED" && String(task.due_date).slice(0, 10) < today && taskExecutionState(task) !== "REAL_DONE" && taskExecutionState(task) !== "INTERNAL_DONE"),
        progress: Number(task.progress_percent || 0),
        executionKind: isRealWorldTask(task) ? "REAL_WORLD" : "INTERNAL",
        state: taskExecutionState(task),
        proof: confirmationProof(task),
        agent: stepAgent(task),
        requiresChairman: chairmanCategory(task),
        awaitingChairman: awaitingChairman(task),
        waitingOn: stepWaitingOn(task as never),
        evidence: (() => { const e = stepEvidence(task as never); return e ? { ...e, reviewedBy: typeof task.metadata?.reviewedBy === "string" ? task.metadata.reviewedBy : null } : null; })(),
        acceptanceCriteria: Array.isArray(task.metadata?.acceptanceCriteria) ? (task.metadata.acceptanceCriteria as unknown[]).map(String).slice(0, 20) : [],
        dueRule: readDueRule(task as never),
        preparedMessage: typeof task.metadata?.preparedMessage === "string" ? task.metadata.preparedMessage : null,
        output: typeof task.metadata?.output === "string" ? task.metadata.output : null,
        outputBy: typeof task.metadata?.outputBy === "string" ? task.metadata.outputBy : null,
        outputAt: typeof task.metadata?.outputAt === "string" ? task.metadata.outputAt : null,
        outputSources: Array.isArray(task.metadata?.outputSources) ? (task.metadata.outputSources as unknown[]).map(String).slice(0, 40) : [],
      }));
      const executionProgress = computeProjectProgress(
        projectTasks.map((t) => ({
          id: t.id,
          title: t.title,
          status: String(t.status || "TODO"),
          phaseOrder: Math.max(1, Number((t as Record<string, unknown>).phase_order || 1)),
          phaseLabel: ((t as Record<string, unknown>).phase_label as string | null) || null,
          dependsOnStepIds: Array.isArray((t as Record<string, unknown>).depends_on_step_ids)
            ? ((t as Record<string, unknown>).depends_on_step_ids as unknown[]).map(String)
            : [],
          gateOverrideReason: ((t as Record<string, unknown>).gate_override_reason as string | null) || null,
          gateOverrideBy: ((t as Record<string, unknown>).gate_override_by as string | null) || null,
        })),
        { stageGatingEnabled: Boolean(project.stage_gating_enabled) },
      );
      return {
        id: String(project.id),
        name: String(project.name || "مشروع بلا اسم"),
        status: String(project.status || "ACTIVE"),
        lifecycleStage: normalizeLifecycleStage(project.lifecycle_stage),
        stageGatingEnabled: Boolean(project.stage_gating_enabled),
        executionProgress,
        projectNumber: (project.project_number as number | null) ?? null,
        createdAt: (project.created_at as string | null) ?? null,
        budgetSAR: Number(project.budget || project.budget_sar || 0) || null,
        budget: projectBudgetState(
          { ...project, budget: project.budget || project.budget_sar },
          Number(project.approved_budget || 0) > 0 ? ownerDecisionForProject({ id: project.id, approved_budget: project.approved_budget, financial_snapshot: project.financial_snapshot }, ownerDecisions) : null,
        ),
        summary,
        overdueCount: shaped.filter((task) => task.overdue).length,
        cancelNote: project.cancel_note ? String(project.cancel_note) : null,
        attachments: attachmentsByProject.get(String(project.id)) || [],
        tasks: shaped,
      };
    });

    return NextResponse.json({ ok: true, configured: true, projects });
  } catch (error) {
    await logError("PROJECTS_LIST_FAILED", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "تعذر تحميل المشاريع." },
      { status: 500 }
    );
  }
}
