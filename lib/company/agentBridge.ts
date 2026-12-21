import { z } from "zod";
import { mailReviewsFor, reviewMail } from "./correspondence";
import { EMPLOYEE_POLICY_DEPARTMENT, policyIdFor } from "./policyDepartments";
import { effectivePolicy, policySchedule } from "./policySchedule";
import { getMeetingsStore } from "./meetingsStore";
import { COMPANY_AGENTS, getAgent } from "./agents";
import { hydrateApprovals, listApprovals, writeApprovalCritical, type ApprovalItem } from "../approvals";
import {
  advanceSpendChain,
  agentMayApproveSpend,
  isMonetarySpend,
  isOwnerReadySpend,
  pendingReviewers,
  readSpendChain,
  returnHolder,
  returnedExpiresAt,
  returnedToDepartment,
  spendHolder,
  spendReviewHistory,
  spendStop,
  stopReasonCode,
  toDecisionMemo,
  type SpendAdvance,
} from "./spendChain";
import { appendWorkEvent } from "./workEvents";
import {
  commandsForAgent,
  getChairmanCommand,
  publicCommandStatus,
  updateChairmanCommand,
  trackChairmanCommand,
  COMMAND_TRACKING_ACTIONS,
  type CommandTrackingAction,
  type CommandUpdate,
} from "./chairmanCommands";
import { getSupabaseAdmin } from "../supabase";
import { getTenantId } from "../tenant";
import { TEAM_OVERVIEW_AGENTS, stepsForAgent, teamStepsOverview } from "./projectSteps";

export type BridgeMessage = {
  id: string;
  agentId: string;
  direction: "inbound" | "outbound" | "note";
  body: string;
  author: string;
  createdAt: string;
  /** The command this note belongs to, when the employee linked one. */
  commandId?: string | null;
};

const messages: BridgeMessage[] = [];

const messageSchema = z.object({
  direction: z.enum(["inbound", "outbound", "note"]).default("note"),
  body: z.string().trim().min(1).max(8_000),
  author: z.string().trim().min(1).max(120).optional(),
  /** Link the note to a command; it then shows on the command's timeline. */
  commandId: z.string().trim().min(3).max(120).optional(),
  /** With a commandId: also complete this employee's next open step with the note as evidence. */
  advance: z.boolean().optional(),
});

const actionSchema = z.object({
  kind: z.enum(["spend", "command"]),
  approvalId: z.string().trim().min(3).max(120).optional(),
  commandId: z.string().trim().min(3).max(120).optional(),
  action: z.string().trim().min(3).max(40),
  background: z.string().trim().max(2000).optional(),
  impactDate: z.iso.date().optional(),
  amountSource: z.string().trim().max(1000).optional(),
  amountBasis: z.enum(["حقيقة","تقدير","افتراض"]).optional(),
  subject: z.string().trim().max(300).optional(),
  options: z.string().trim().max(2_000).optional(),
  expectedReturn: z.string().trim().max(2_000).optional(),
  risks: z.string().trim().max(2_000).optional(),
  amountSAR: z.number().finite().nonnegative().optional(),
  result: z.string().trim().max(40).optional(),
  note: z.string().trim().max(4_000).optional(),
  stepId: z.string().trim().max(160).optional(),
  evidence: z.string().trim().max(4_000).optional(),
  decision: z.enum(["APPROVED", "REJECTED"]).optional(),
  /** A stop reason from the fixed list (duplicate, missing_numbers, no_budget, authority, legal, risk, other). */
  reasonCode: z.string().trim().max(40).optional(),
  /** set_options (Sultan): 2-5 scored options for the Chairman. */
  optionSet: z.array(z.object({ key: z.string().trim().min(1).max(20), label: z.string().trim().min(3).max(400), amountSAR: z.number().finite().nonnegative(), score: z.number().finite(), rationale: z.string().trim().max(800).optional() })).max(5).optional(),
  /** Rayyan's triage: the employee who owns the command. */
  assignee: z.string().trim().max(40).optional(),
  /** handoff: the employee who holds the command from now on. */
  to: z.string().trim().max(60).optional(),
  /** set_eta: ISO timestamp of the expected completion. */
  expectedCompletionAt: z.string().trim().max(40).optional(),
});

export function isBridgeAgent(agentId: string) {
  return Boolean(getAgent(agentId)) && agentId !== "owner";
}

export function bridgeRoster(limitToAgent?: string) {
  return COMPANY_AGENTS.filter((agent) => agent.id !== "owner" && (!limitToAgent || agent.id === limitToAgent)).map((agent) => ({
    id: agent.id,
    name: agent.name,
    title: agent.title,
    department: agent.department,
    rank: agent.rank,
    reportsTo: agent.reportsTo,
    authorityLimitSAR: agent.authorityLimitSAR,
    spendApproval: "none",
  }));
}

function newId() {
  return `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function memoryMessages(agentId?: string, commandId?: string) {
  return messages.filter((message) => (!agentId || message.agentId === agentId) && (!commandId || message.commandId === commandId)).slice(0, 50);
}

/**
 * Bridge notes are read from the database (G7), so every instance sees the
 * same notes. This instance's memory is only a fallback when no DB is set.
 */
export async function listBridgeMessages(agentId?: string, options: { commandId?: string } = {}): Promise<BridgeMessage[]> {
  const client = getSupabaseAdmin();
  if (!client) return memoryMessages(agentId, options.commandId);
  let query = client.from("agent_bridge_messages").select("id,agent_id,direction,body,author,created_at,metadata").eq("tenant_id", getTenantId());
  if (agentId) query = query.eq("agent_id", agentId);
  if (options.commandId) query = query.eq("metadata->>commandId", options.commandId);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(50);
  if (error) {
    const text = `${error.code || ""} ${error.message || ""}`;
    if (/42P01|PGRST205|does not exist|schema cache|Could not find the table/i.test(text)) return memoryMessages(agentId, options.commandId);
    throw new DurableWriteError("تعذر قراءة رسائل الجسر من قاعدة البيانات.", error);
  }
  return (data || []).map((row: Record<string, unknown>) => {
    const metadata = (row.metadata && typeof row.metadata === "object" ? row.metadata : {}) as Record<string, unknown>;
    return {
      id: String(row.id),
      agentId: String(row.agent_id),
      direction: String(row.direction) as BridgeMessage["direction"],
      body: String(row.body),
      author: String(row.author),
      createdAt: String(row.created_at),
      commandId: typeof metadata.commandId === "string" ? metadata.commandId : null,
    };
  });
}

/** Raised when a durable write fails; routes map it to HTTP 500 so callers never see a false 200. */
export class DurableWriteError extends Error {
  readonly durable = true;
  constructor(message: string, readonly causeError?: unknown) { super(message); this.name = "DurableWriteError"; }
}
export function isDurableWriteError(error: unknown): boolean {
  return error instanceof Error && (error as { durable?: boolean }).durable === true;
}

export async function postBridgeMessage(agentId: string, input: unknown): Promise<BridgeMessage & { command?: ReturnType<typeof publicCommandStatus> }> {
  if (!isBridgeAgent(agentId)) throw new Error("موظف غير معروف.");
  const body = messageSchema.parse(input);
  if (body.commandId && !getChairmanCommand(body.commandId)) throw new Error("الأمر غير موجود.");
  const message: BridgeMessage = {
    id: newId(),
    agentId,
    direction: body.direction,
    body: body.body,
    author: body.author || agentId,
    createdAt: new Date().toISOString(),
    commandId: body.commandId || null,
  };
  messages.unshift(message);
  const client = getSupabaseAdmin();
  if (client) {
    const { error } = await client.from("agent_bridge_messages").insert({
      id: message.id,
      tenant_id: getTenantId(),
      agent_id: message.agentId,
      direction: message.direction,
      body: message.body,
      author: message.author,
      created_at: message.createdAt,
      metadata: body.commandId ? { commandId: body.commandId } : {},
    });
    if (error) {
      const text = `${error.code || ""} ${error.message || ""}`;
      if (!/42P01|PGRST205|does not exist|schema cache|Could not find the table/i.test(text)) {
        throw new DurableWriteError("تعذر حفظ الرسالة.", error);
      }
    }
  }
  if (body.commandId) {
    // The note lands on the command's timeline, and can move it one step (G7).
    const command = await updateChairmanCommand(agentId, body.commandId, {
      action: body.advance ? "progress" : "note",
      note: body.body.slice(0, 4_000),
      evidence: body.advance ? body.body.slice(0, 4_000) : undefined,
    });
    return { ...message, command: publicCommandStatus(command) };
  }
  return message;
}

export function spendQueueForAgent(agentId: string): ApprovalItem[] {
  return listApprovals().filter((item) => {
    if (!isMonetarySpend(item.amount)) return false;
    if (item.status !== "PENDING" && item.status !== "DEFERRED") return false;
    const chain = readSpendChain(item);
    if (!chain) return false;
    // Returned (stopped) requests sit with the department that prepared them (G4).
    if (spendStop(chain)) return returnHolder(item) === agentId;
    // Finance first, then governance.
    if (pendingReviewers(chain).includes(agentId)) return true;
    return spendHolder(item) === agentId;
  });
}

function returnedInfo(item: ApprovalItem) {
  const stop = returnedToDepartment(item);
  if (!stop) return null;
  return { by: stop.by, reasonCode: stop.reasonCode, reason: stop.reason, note: stop.note, at: stop.at, expiresAt: returnedExpiresAt(stop, item), holder: returnHolder(item) };
}

async function summarizedRows(table: string, column: string, agentId: string) {
  const client = getSupabaseAdmin();
  if (!client) return [];
  const { data, error } = await client.from(table).select("id,title,status").eq(column, agentId).limit(8);
  if (error || !data) return [];
  return data.map((row) => ({
    id: String((row as { id?: string }).id || ""),
    title: String((row as { title?: string }).title || ""),
    status: String((row as { status?: string }).status || ""),
  }));
}

async function operativePolicies(agentId:string) {
  const tenant = getTenantId();
  const store = getMeetingsStore();
  return Promise.all(["general",EMPLOYEE_POLICY_DEPARTMENT[agentId]].filter(Boolean).map(async department=>{
    const id = policyIdFor(tenant,department);
    const row = await store.getPolicy(tenant,id);
    if (!row?.approvedVersion) return {department,effective:null};
    const effective = effectivePolicy(row,await store.listVersions(tenant,id));
    return {department,effective,schedule:policySchedule(row)};
  }));
}

export async function agentWorkspace(agentId: string) {
  if (!isBridgeAgent(agentId)) throw new Error("موظف غير معروف.");
  const agent = getAgent(agentId)!;
  const [tasks, commitments, projectSteps] = await Promise.all([
    summarizedRows("tasks", "assigned_to", agentId),
    summarizedRows("decision_commitments", "assignee_id", agentId),
    // Project steps are owned by role, not tasks.assigned_to; without this the
    // employee never saw them (project #5 sat three months unseen).
    stepsForAgent(agentId).catch(() => []),
  ]);
  const teamSteps = TEAM_OVERVIEW_AGENTS.has(agentId) ? await teamStepsOverview().catch(() => []) : undefined;
  return {
    policies: await operativePolicies(agentId),
    agent: {
      id: agent.id,
      name: agent.name,
      title: agent.title,
      department: agent.department,
      authorityLimitSAR: agent.authorityLimitSAR,
      spendApproval: agent.id === "owner" ? "chairman" : "none",
    },
    mailReviews: await mailReviewsFor(agentId),
    opportunityReviews: await opportunityQueue(agentId),
    commands: commandsForAgent(agentId).map(publicCommandStatus),
    spendQueue: spendQueueForAgent(agentId).map((item) => ({
      id: item.id,
      title: item.title,
      amountSAR: item.amount,
      dossier: readSpendChain(item),
      stage: readSpendChain(item)?.stage,
      needsChainReview: readSpendChain(item)?.needsChainReview === true,
      reviews: spendReviewHistory(readSpendChain(item)),
      stopped: spendStop(readSpendChain(item))?.label || null,
      returned: returnedInfo(item),
    })),
    projectSteps,
    // The CEO and the executive office follow every project, not only their own steps.
    ...(teamSteps ? { teamSteps } : {}),
    messages: await listBridgeMessages(agentId),
    tables: { tasks, commitments },
  };
}

async function opportunityQueue(agentId: string) {
  if (!["majed","hares","sultan"].includes(agentId) || !getSupabaseAdmin()) return [];
  const { readIdeasCritical } = await import("./ideas");
  const { opportunityReviewTask } = await import("./opportunityPolicy");
  return (await readIdeasCritical()).map(i => opportunityReviewTask(i))
    .filter(t => t && (t.reviewer === agentId || t.escalateTo === agentId));
}

export async function agentInbox(agentId: string) {
  if (!isBridgeAgent(agentId)) throw new Error("موظف غير معروف.");
  return {
    agentId,
    mailReviews: await mailReviewsFor(agentId),
    opportunityReviews: await opportunityQueue(agentId),
    commands: commandsForAgent(agentId).map(publicCommandStatus),
    projectSteps: await stepsForAgent(agentId).catch(() => []),
    ...(TEAM_OVERVIEW_AGENTS.has(agentId) ? { teamSteps: await teamStepsOverview().catch(() => []) } : {}),
    spendQueue: spendQueueForAgent(agentId).map((item) => {
      const chain = readSpendChain(item);
      return {
        id: item.id,
        title: item.title,
        amountSAR: item.amount ?? null,
        dossier: chain,
        stage: chain?.stage || null,
        needsChainReview: chain?.needsChainReview === true,
        legacy: chain?.legacy === true,
        ownerReady: isOwnerReadySpend(chain),
        stopped: spendStop(chain)?.label || null,
        returned: returnedInfo(item),
        reviews: spendReviewHistory(chain),
      };
    }),
    messages: await listBridgeMessages(agentId),
  };
}

function asAdvance(agentId: string, body: z.infer<typeof actionSchema>): SpendAdvance {
  if (body.action === "owner_decision" || body.decision) {
    if (agentMayApproveSpend(agentId, body.amountSAR || 1)) {
      return { action: "owner_decision", decision: body.decision || "APPROVED", note: body.note };
    }
    throw new Error("لا يملك أي موظف صلاحية اعتماد الصرف.");
  }
  if (body.action === "resubmit_department") {
    return {
      action: "resubmit_department",
      subject: body.subject || "",
      options: body.options || "",
      expectedReturn: body.expectedReturn || "",
      risks: body.risks || "",
      amountSAR: body.amountSAR,
    };
  }
  if (body.action === "submit_department") {
    return {
      action: "submit_department",
      subject: body.subject || "",
      options: body.options || "",
      expectedReturn: body.expectedReturn || "",
      risks: body.risks || "",
      amountSAR: body.amountSAR,
    };
  }
  if (body.action === "set_options") return { action: "set_options", options: body.optionSet || [] };
  if (body.action === "consult") return { action: "consult", result: body.result || "رأي", note: body.note || "" };
  if (body.action === "finance_review") {
    if (body.result !== "موافق" && body.result !== "مشروط" && body.result !== "غير موافق") {
      throw new Error("نتيجة المراجعة المالية: موافق أو مشروط أو غير موافق.");
    }
    return { action: "finance_review", result: body.result, note: body.note || "", reasonCode: stopReasonCode(body.reasonCode) };
  }
  if (body.action === "governance_review") {
    if (body.result !== "سليم" && body.result !== "مشروط" && body.result !== "موقوف") {
      throw new Error("نتيجة الحوكمة: سليم أو مشروط أو موقوف.");
    }
    return { action: "governance_review", result: body.result, note: body.note || "", reasonCode: stopReasonCode(body.reasonCode) };
  }
  if (body.action === "sultan_recommendation") {
    if (body.result !== "موافقة" && body.result !== "رفض" && body.result !== "تعديل") {
      throw new Error("توصية سلطان: موافقة أو رفض أو تعديل.");
    }
    return { action: "sultan_recommendation", background: body.background, impactDate: body.impactDate, amountSource: body.amountSource, amountBasis: body.amountBasis, result: body.result, note: body.note || "", reasonCode: stopReasonCode(body.reasonCode) };
  }
  throw new Error("إجراء صرف غير معروف.");
}

export async function postBridgeAction(agentId: string, input: unknown) {
  if (!isBridgeAgent(agentId)) throw new Error("موظف غير معروف.");
  const mail = z.object({action:z.literal("review_mail"),id:z.string().min(3).max(180), revision:z.number().int().nonnegative(),
    accepted:z.boolean(),note:z.string().trim().min(10).max(3000)}).safeParse(input);
  if (mail.success) {
    const saved = await reviewMail(agentId,mail.data);
    return {kind:"mail" as const, id:saved.id,revision:saved.revision,status:saved.status};
  }
  const review = z.object({
    action: z.enum(["idea_regulatory_review","idea_governance_review"]), ideaId: z.string().trim().min(3).max(180),
    status: z.enum(["CLEARED","CLEARED_WITH_CONDITIONS","BLOCKED"]), revision: z.number().int().nonnegative(),
    note: z.string().trim().min(10).max(3000),
  }).safeParse(input);
  if (review.success) {
    if (agentId !== (review.data.action === "idea_regulatory_review" ? "majed" : "hares")) throw new Error("هذا الفحص لفريق المراجعة المختص فقط.");
    const { recordRegulatoryReviewCritical } = await import("./ideas");
    const idea = await recordRegulatoryReviewCritical(review.data.ideaId, review.data, getTenantId(), agentId);
    if (!idea) throw new Error("الفكرة غير موجودة.");
    return { kind: "opportunity" as const, ideaId: idea.id, status: idea.status, revision: idea.revision };
  }
  const body = actionSchema.parse(input);
  if (body.kind === "command") {
    if (!body.commandId) throw new Error("يلزم معرّف الأمر.");
    if ((COMMAND_TRACKING_ACTIONS as readonly string[]).includes(body.action)) {
      const command = await trackChairmanCommand(agentId, body.commandId, {
        action: body.action as CommandTrackingAction["action"],
        note: body.note || body.evidence || "",
        to: body.to || body.assignee,
        expectedCompletionAt: body.expectedCompletionAt,
      });
      return { kind: "command" as const, command: publicCommandStatus(command) };
    }
    const known = ["block", "close", "evidence", "reopen", "replan", "note", "assign"] as const;
    const action = (known as readonly string[]).includes(body.action) ? body.action as CommandUpdate["action"] : "progress";
    const update: CommandUpdate = {
      action,
      stepId: body.stepId,
      note: body.note || body.evidence || "",
      evidence: body.evidence,
      assignee: body.assignee,
    };
    const command = await updateChairmanCommand(agentId, body.commandId, update);
    return { kind: "command" as const, command: publicCommandStatus(command) };
  }
  if (!body.approvalId) throw new Error("يلزم معرّف طلب الصرف.");
  // Always read the current state from the DB; never trust this instance's memory.
  await hydrateApprovals();
  const item = listApprovals().find((approval) => approval.id === body.approvalId);
  if (!item) throw new Error("طلب الصرف غير موجود.");
  if (!["PENDING","DEFERRED"].includes(item.status)) throw new Error("صدر قرار على الطلب.");
  const state = readSpendChain(item);
  if (!state) throw new Error("هذا العنصر ليس طلباً مالياً.");
  const next = advanceSpendChain(state, agentId, asAdvance(agentId, body));
  if (next.decision) throw new Error("لا يملك أي موظف صلاحية اعتماد الصرف.");
  let saved: ApprovalItem;
  try {
    saved = await writeApprovalCritical({ ...item, metadata: { ...item.metadata, spendChain: next } });
  } catch (error) {
    throw new DurableWriteError("تعذر حفظ إجراء الصرف في قاعدة البيانات؛ لم يُعتمد التغيير. أعد المحاولة.", error);
  }
  await appendWorkEvent({ entityType: "spend", entityId: saved.id, actor: agentId, action: body.action, fromState: state.stage, toState: next.stage, note: body.note || body.result || body.action, evidence: null });
  return {
    kind: "spend" as const,
    approvalId: saved.id,
    stage: next.stage,
    needsChainReview: next.needsChainReview,
    ownerReady: isOwnerReadySpend(next),
    memo: isOwnerReadySpend(next) ? toDecisionMemo(saved.id, next) : null,
  };
}

export function _clearBridgeMessages() {
  messages.length = 0;
}
