/** Server side of the office dashboard: load the real sources and keep one KPI snapshot per day. */
import { riyadhToday } from "./riyadhTime";
import { getSupabaseAdmin } from "../supabase";
import { listApprovals } from "../approvals";
import { hydrateCompany } from "./hydrate";
import { hydrateChairmanCommands, listChairmanCommands } from "./chairmanCommands";
import { projectStepsReport } from "./projectSteps";
import { buildSpendQueue } from "./spendQueue";
import { getMeetingsStore } from "./meetingsStore";
import { policiesAwaitingChairman } from "./policies";
import { employeeName } from "./meetings";
import { companyStartDate, listOwnerDecisions } from "./ownerDecisions";
import { buildOfficeDashboard, type KpiSnapshot, type KpiValues, type OfficeDashboard } from "./officeDashboard";

const SNAPSHOT_TYPE = "kpi_snapshot";

/** Daily snapshots (stored in the append-only work-event log) from the last 10 days. */
export async function readKpiSnapshots(tenantId: string, now = new Date()): Promise<KpiSnapshot[]> {
  const client = getSupabaseAdmin();
  if (!client) return [];
  const { data, error } = await client.from("orvanta_work_events").select("entity_id,note,at")
    .eq("tenant_id", tenantId).eq("entity_type", SNAPSHOT_TYPE)
    .gte("at", new Date(now.getTime() - 10 * 86_400_000).toISOString()).order("at", { ascending: false }).limit(40);
  if (error || !data) return [];
  return data.flatMap((row: Record<string, unknown>) => {
    try {
      const values = JSON.parse(String(row.note || "{}")) as Partial<KpiValues>;
      return [{ date: String(row.entity_id).replace(/^office:/, ""), values }];
    } catch { return []; }
  });
}

/** One snapshot per tenant per day (the id is the day, so a second write is refused). Best effort. */
export async function recordKpiSnapshot(tenantId: string, values: KpiValues, now = new Date()): Promise<boolean> {
  const client = getSupabaseAdmin();
  if (!client) return false;
  const day = riyadhToday(now);
  const { error } = await client.from("orvanta_work_events").insert({
    id: `kpi-office-${tenantId}-${day}`, tenant_id: tenantId, entity_type: SNAPSHOT_TYPE, entity_id: `office:${day}`,
    actor: "office-dashboard", action: "snapshot", from_state: null, to_state: null, note: JSON.stringify(values), evidence: null, at: now.toISOString(),
  });
  return !error;
}

/** Read-only: builds the dashboard. Only `record: true` (the scheduled sweep) writes today's snapshot. */
export async function loadOfficeDashboard(tenantId: string, now = new Date(), options: { record?: boolean } = {}): Promise<OfficeDashboard> {
  await Promise.all([hydrateCompany(), hydrateChairmanCommands()]);
  const [report, snapshots] = await Promise.all([projectStepsReport(tenantId), readKpiSnapshots(tenantId, now).catch(() => [])]);
  // Best effort: policies waiting on the chairman. A missing table must never break the dashboard.
  const policies = await policiesAwaitingChairman(getMeetingsStore(), tenantId).then((rows) => rows.map((p) => ({ id: p.id, departmentName: p.departmentName, title: p.title, version: p.version, submittedAt: p.submittedAt, reviewedByName: p.reviewedBy ? employeeName(p.reviewedBy) : "" }))).catch(() => []);
  const dashboard = buildOfficeDashboard({ report, spendQueue: buildSpendQueue(listApprovals(), now), commands: listChairmanCommands(), policies, snapshots, now });
  // Best effort: the start date and the owner's decisions; a missing table never breaks the dashboard.
  const [startDate, decisions] = await Promise.all([companyStartDate(tenantId).catch(() => null), listOwnerDecisions(10, tenantId).catch(() => [])]);
  dashboard.company = { startDate, ownerDecisions: decisions.map((d) => ({ id: d.id, text: d.text, decidedOn: d.decidedOn, decidedBy: d.decidedBy, source: d.source })) };
  const today = riyadhToday(now);
  if (options.record && !snapshots.some((s) => s.date === today)) await recordKpiSnapshot(tenantId, dashboard.values, now).catch(() => false);
  return dashboard;
}

/** For the 15-minute routine: write today's snapshot if it is missing, so week-over-week history accrues even when nobody opens /office. */
export async function ensureTodaySnapshot(tenantId: string, now = new Date()) {
  const snapshots = await readKpiSnapshots(tenantId, now);
  if (snapshots.some((s) => s.date === riyadhToday(now))) return false;
  await loadOfficeDashboard(tenantId, now, { record: true });
  return true;
}
