import { riyadhToday } from "./riyadhTime";
/**
 * Live office floor: a read-only snapshot of every employee, derived only from
 * real records (chairman commands, spend-chain approvals, tasks, pulse events).
 * Nothing here is invented: an employee with no open work is shown as idle.
 */
import { COMPANY_AGENTS } from "./agents";
import { listChairmanCommands, type ChairmanCommand } from "./chairmanCommands";
import { listApprovals } from "../approvals";
import { getCompanyPulse } from "./pulse";
import { approvalVisibleToChairman, collapseDuplicates, isMonetarySpend, readSpendChain, returnedToDepartment, spendHolder, spendOverdue, spendStop } from "./spendChain";
import { buildDecisionDesk } from "./decisionDesk";
import { isDuplicateStep, isOverdueStep } from "./projectSteps";
import { commandItem, spendItem, taskAssignee, taskItem, type CounterItem } from "./counterItems";
import { statusLabel } from "@/lib/i18n/arLabels";

export type OfficeStatus = "working" | "waiting" | "blocked" | "idle";
export type OfficeTaskRow = Record<string, unknown>;
export type OfficeItem = { id: string; kind: "command" | "step" | "spend" | "task" | "decision" | "returned"; title: string; status: string; amountSAR?: number | null; at?: string | null };

const OPEN_TASK = new Set(["TODO", "OPEN", "IN_PROGRESS", "REVIEW", "BLOCKED", "WAITING_FUNDING", "ON_HOLD"]);
const BLOCKED_TASK = new Set(["BLOCKED", "WAITING_FUNDING", "ON_HOLD"]);
const DONE_TASK = new Set(["DONE", "COMPLETED", "CLOSED"]);
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

const commandStatusLabel: Record<string, string> = { OPEN: "مفتوح", IN_PROGRESS: "قيد التنفيذ", BLOCKED: "متعطل", AWAITING_CHAIRMAN: "بانتظار قرارك", IN_SPEND_CHAIN: "في سلسلة الصرف", CLOSED: "مغلق" };
const stageLabel: Record<string, string> = { department: "إعداد القسم", finance: "المراجعة المالية", governance: "الحوكمة", sultan: "توصية الرئيس التنفيذي", owner: "قرار رئيس المجلس" };

function isToday(iso: string | null | undefined, now: Date) {
  if (!iso) return false;
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) && riyadhToday(d) === riyadhToday(now);
}

export function buildOfficeFloor({ tasks: sourceTasks, tasksAvailable, now = new Date() }: { tasks: OfficeTaskRow[]; tasksAvailable: boolean; now?: Date }) {
  const tasks = sourceTasks.filter(t=>!t.archived_at && !isDuplicateStep({metadata: t.metadata as Record<string, unknown> | null}));
  const commands = listChairmanCommands();
  const approvals = listApprovals();
  const pulse = getCompanyPulse(now);
  const pulseByAgent = new Map(pulse.agents.map((a) => [a.id, a]));

  // Spend requests in flight: where each one sits right now, and the path it walks.
  const flows = approvals.filter((a) => isMonetarySpend(a.amount) && (a.status === "PENDING" || a.status === "DEFERRED")).flatMap((a) => {
    const chain = readSpendChain(a);
    if (!chain) return [];
    const stopped = spendStop(chain);
    const holder = spendHolder(a);
    if (!holder) return [];
    const from = chain.preparingAgentId && chain.preparingAgentId !== "department" ? chain.preparingAgentId : "sultan";
    return [{ id: a.id, title: a.title, amount: a.amount ?? null, amountSAR: a.amount ?? null, stage: chain.stage, stageLabel: stopped ? stopped.label : stageLabel[chain.stage] || chain.stage, holder, path: [from, "abdulrahman", "hares", "sultan", "owner"], stopped: Boolean(stopped), at: a.createdAt }];
  });
  const uniqueFlows = collapseDuplicates(flows.map((f) => ({ ...f, status: "PENDING" })));
  const desk = buildDecisionDesk(now);
  const weekAgo = now.getTime() - 7 * 24 * 3_600_000;

  const isOverdueTask = (t:OfficeTaskRow) => {
    const date = str(t.due_date);
    if (!date || !OPEN_TASK.has(str(t.status).toUpperCase()) || !Number.isFinite(Date.parse(date))) return false;
    if (t.project_id) return isOverdueStep({
      status:str(t.status), due_date:date, metadata:t.metadata as Record<string, unknown> | null
    }, riyadhToday(now));
    return date.length === 10 ? date < riyadhToday(now) : Date.parse(date) < now.getTime();
  };
  const employees = COMPANY_AGENTS.map((agent) => {
    const mine = commands.filter((c) => c.ownerAgentId === agent.id || c.collaborators.includes(agent.id) || c.steps.some((s) => s.ownerAgentId === agent.id));
    const openCmds = mine.filter((c) => c.status !== "CLOSED");
    const myTasks = tasks.filter((t) => taskAssignee(t) === agent.id);
    const openTasks = myTasks.filter((t) => OPEN_TASK.has(str(t.status).toUpperCase()));
    const holding = agent.id === "owner"
      ? collapseDuplicates(approvals.filter((a) => (a.status === "PENDING" || a.status === "DEFERRED") && approvalVisibleToChairman(a)))
      : uniqueFlows.filter((f) => f.holder === agent.id && !f.stopped);
    const pendingStep = (c: ChairmanCommand) => c.steps.find((s) => s.ownerAgentId === agent.id && s.status === "PENDING");

    // Items Hares or finance stopped are visible to the department that must fix them (G4).
    const returnedHere = uniqueFlows.filter((f) => f.holder === agent.id && f.stopped);
    const queue: OfficeItem[] = [
      ...returnedHere.map((f) => ({ id: f.id, kind: "returned" as const, title: f.title + ((f.duplicateCount || 1) > 1 ? ` (×${f.duplicateCount})` : ""), status: `أُعيد للتصحيح: ${f.stageLabel}`, amountSAR: f.amountSAR, at: f.at })),
      ...openCmds.map((c) => ({ id: c.id, kind: "command" as const, title: pendingStep(c)?.title || c.text, status: commandStatusLabel[c.status] || c.status, at: c.updatedAt })),
      ...holding.map((h) => ({ id: h.id, kind: agent.id === "owner" ? "decision" as const : "spend" as const, title: h.title + ((h.duplicateCount || 1) > 1 ? ` (×${h.duplicateCount})` : ""), status: agent.id === "owner" ? "بانتظار قرارك" : `مراجعة: ${"stageLabel" in h ? h.stageLabel : ""}`, amountSAR: h.amount ?? null, at: ("createdAt" in h ? h.createdAt : "at" in h ? h.at : null) as string | null })),
      ...openTasks.map((t) => ({ id: str(t.id), kind: "task" as const, title: str(t.title), status: statusLabel(t.status), at: str(t.updated_at) || null })),
    ];
    const completed: OfficeItem[] = [
      ...mine.filter((c) => c.status === "CLOSED").map((c) => ({ id: c.id, kind: "command" as const, title: c.text, status: "مغلق", at: c.closedAt || c.updatedAt })),
      ...myTasks.filter((t) => DONE_TASK.has(str(t.status).toUpperCase())).map((t) => ({ id: str(t.id), kind: "task" as const, title: str(t.title), status: "منجز", at: str(t.completed_at || t.updated_at) || null })),
    ].sort((a, b) => str(b.at).localeCompare(str(a.at))).slice(0, 8);

    const overdueCmds = openCmds.filter((c) => c.ownerAgentId === agent.id && Date.parse(c.dueAt) < now.getTime());
    // A spend request idle past its stage SLA counts against the employee holding it.
    const overdueSpend = collapseDuplicates(approvals.filter((a) => spendOverdue(a, now)?.holder === agent.id));
    const lateTasks = openTasks.filter(isOverdueTask);
    const overdueMine = overdueCmds.length + overdueSpend.length + lateTasks.length;
    const doneCmds = mine.filter((c) => c.status === "CLOSED" && Date.parse(c.closedAt || c.updatedAt) >= weekAgo);
    const doneTasks = myTasks.filter((t) => DONE_TASK.has(str(t.status).toUpperCase()) && Date.parse(str(t.completed_at || t.updated_at)) >= weekAgo);
    const doneWeek = doneCmds.length + doneTasks.length;
    const spendById = new Map(approvals.map((a) => [a.id, a]));
    const asItem = (q: OfficeItem): CounterItem => {
      if (q.kind === "command") { const c = commands.find((x) => x.id === q.id); if (c) return commandItem(c, now); }
      if (q.kind === "task") { const t = myTasks.find((x) => str(x.id) === q.id); if (t) return taskItem(t, agent.id); }
      const a = spendById.get(q.id);
      if (a) { const dup = uniqueFlows.find((f) => f.id === q.id)?.duplicateCount; return spendItem({ ...a, duplicateCount: dup || ("duplicateCount" in a ? Number((a as { duplicateCount?: number }).duplicateCount) || 1 : 1) }); }
      return { id: q.id, kind: "task", title: q.title, amountSAR: q.amountSAR ?? null, stage: q.status, holderId: agent.id, holderName: agent.name, status: q.status, reason: null, createdAt: q.at || null, updatedAt: q.at || null, dueAt: null, href: "/office", duplicateCount: 1 };
    };
    const blocked = returnedHere.length > 0 || openCmds.some((c) => c.status === "BLOCKED" || pendingStep(c) === undefined && c.steps.some((s) => s.ownerAgentId === agent.id && s.status === "BLOCKED")) || openTasks.some((t) => BLOCKED_TASK.has(str(t.status).toUpperCase()));
    const active = openCmds.some((c) => (c.status === "IN_PROGRESS" || c.status === "OPEN") && (c.ownerAgentId === agent.id || pendingStep(c))) || openTasks.some((t) => str(t.status).toUpperCase() === "IN_PROGRESS") || (agent.id !== "owner" && holding.length > 0);
    const waiting = openCmds.some((c) => c.status === "AWAITING_CHAIRMAN" || c.status === "IN_SPEND_CHAIN") || (agent.id === "owner" && holding.length > 0);
    const presence = pulseByAgent.get(agent.id);
    const status: OfficeStatus = blocked ? "blocked" : active ? "working" : waiting ? "waiting" : presence?.presence === "WORKING" ? "working" : "idle";
    const current = queue.find((q) => q.kind !== "task") || queue.find((q) => q.status === statusLabel("IN_PROGRESS")) || queue[0] || null;
    const timeline = pulse.events.filter((e) => e.agentId === agent.id).slice(0, 12).map((e) => ({ id: e.id, title: e.title, kind: e.kindLabel, at: e.createdAt }));
    const lastActivityAt = [presence?.lastActivityAt, ...queue.map((q) => q.at), ...completed.map((c) => c.at)].filter(Boolean).sort().pop() || null;
    return {
      id: agent.id, name: agent.name, title: agent.title, department: agent.department, rank: agent.rank, reportsTo: agent.reportsTo, sector: agent.sector,
      kpis: { open: queue.length, overdue: overdueMine, doneWeek, returned: returnedHere.length },
      kpiItems: {
        open: queue.map(asItem),
        overdue: [...lateTasks.map(t=>taskItem(t,agent.id)), ...overdueCmds.map((c) => commandItem(c, now)), ...overdueSpend.map((a) => spendItem(a, now))],
        doneWeek: [...doneCmds.map((c) => commandItem(c, now)), ...doneTasks.map((t) => taskItem(t, agent.id))],
        returned: returnedHere.map((f) => asItem({ id: f.id, kind: "returned", title: f.title, status: "", amountSAR: f.amountSAR, at: f.at })),
      },
      status, current, queue, completed, timeline, lastActivityAt,
      chain: uniqueFlows.filter((f) => f.path.includes(agent.id)).slice(0, 12).map((f) => ({ id: f.id, title: f.title, amountSAR: f.amountSAR, stageLabel: f.stageLabel, holder: f.holder, stopped: f.stopped })),
    };
  });

  const openCommands = commands.filter((c) => c.status !== "CLOSED");
  const pendingSpend = approvals.filter((a) => (a.status === "PENDING" || a.status === "DEFERRED") && isMonetarySpend(a.amount));
  const chairmanReadyRows = collapseDuplicates(pendingSpend.filter((a) => approvalVisibleToChairman(a)));
  const returnedRows = collapseDuplicates(approvals.filter((a) => returnedToDepartment(a)));
  const inChainRows = collapseDuplicates(pendingSpend.filter((a) => !approvalVisibleToChairman(a) && !returnedToDepartment(a) && readSpendChain(a)));
  const isTask = (t: OfficeTaskRow, set: Set<string>) => set.has(str(t.status).toUpperCase());
  // Each counter is the length of its own list, so the number and the list always match.
  const counterItems: Record<string, CounterItem[]> = {
    awaitingChairman: [...chairmanReadyRows.map((a) => spendItem(a)), ...openCommands.filter((c) => c.status === "AWAITING_CHAIRMAN").map((c) => commandItem(c, now))],
    openCommands: openCommands.map((c) => commandItem(c, now)),
    inProgress: [...openCommands.filter((c) => c.status === "IN_PROGRESS").map((c) => commandItem(c, now)), ...tasks.filter((t) => str(t.status).toUpperCase() === "IN_PROGRESS").map((t) => taskItem(t))],
    spendInChain: inChainRows.map((a) => spendItem(a)),
    returned: returnedRows.map((a) => spendItem(a)),
    alerts: [
      ...openCommands.filter((c) => c.status === "BLOCKED" || Date.parse(c.dueAt) < now.getTime()).map((c) => commandItem(c, now)),
      ...tasks.filter((t) => isTask(t, BLOCKED_TASK) || isOverdueTask(t)).map((t) => taskItem(t)),
      // A spend request idle past its stage SLA is an alert too, so a stuck request can never sit unseen.
      ...collapseDuplicates(pendingSpend.filter((a) => spendOverdue(a, now))).map((a) => spendItem(a, now)),
    ],
    completedToday: [...commands.filter((c) => c.status === "CLOSED" && isToday(c.closedAt, now)).map((c) => commandItem(c, now)), ...tasks.filter((t) => isTask(t,DONE_TASK) && isToday(str(t.completed_at) || null, now)).map((t) => taskItem(t))],
  };
  const returnedList = desk.returned;
  return {
    asOf: now.toISOString(),
    tasksAvailable,
    counters: {
      openCommands: counterItems.openCommands.length,
      inProgress: counterItems.inProgress.length,
      awaitingChairman: counterItems.awaitingChairman.length,
      completedToday: counterItems.completedToday.length,
      alerts: counterItems.alerts.length,
      returned: counterItems.returned.length,
      spendInChain: counterItems.spendInChain.length,
    },
    counterItems,
    employees,
    desk: { cards: desk.cards.length, waiting: desk.waiting, digestAt: desk.digestAt },
    returned: returnedList.map((r) => ({ id: r.id, title: r.subject, amountSAR: r.amountSAR, holder: r.holder, holderName: r.holderName, reason: r.reason, note: r.note, expiresAt: r.expiresAt, count: r.duplicateCount })),
    flows: uniqueFlows.filter((f) => !f.stopped).map((f) => ({ id: f.id, title: f.title, amountSAR: f.amountSAR, holder: f.holder, path: f.path, stageLabel: f.stageLabel, count: f.duplicateCount })),
  };
}
