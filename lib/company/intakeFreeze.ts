/**
 * Owner order 6/12/2026 (C-044): «قفل لي كل المعاملات… اعتبرها شركة جديدة».
 * The company starts empty, so nothing may refill it on its own: the analysis route
 * (app/api/intelligence/analyze), the daily idea generator and the opportunity radar stop
 * until the owner orders otherwise.
 *
 * Kill switch, two layers:
 *  - company setting `company.intake_freeze` ({ frozen: true }) written by migration
 *    20261206000900 and by the bridge action owner_close_all; the bridge action
 *    intake_freeze { frozen: false } lifts it (documented in docs/agent-bridge.md);
 *  - the analysis route additionally stays off unless ORVANTA_ANALYZE_ENABLED=1 is set, so it
 *    is stopped by default even if the setting is lifted or unreadable.
 * A setting that cannot be read counts as frozen (fail closed).
 */
import { getSetting, setSetting } from "./ownerDecisions";
import { getTenantId } from "../tenant";

export const INTAKE_FREEZE_KEY = "company.intake_freeze";
export const OWNER_CLOSE_NOTE = "مغلق بأمر المالك 6/12/2026 — شركة جديدة";
export type IntakeSource = "analyze" | "daily_idea" | "opportunity_radar" | "owner_notification";
export type IntakeFreeze = { frozen: boolean; since?: string | null; note?: string | null; setBy?: string | null; updatedAt?: string | null; unreadable?: boolean };

export async function readIntakeFreeze(tenantId = getTenantId()): Promise<IntakeFreeze> {
  try {
    const row = await getSetting<{ frozen?: boolean; since?: string; note?: string }>(INTAKE_FREEZE_KEY, tenantId);
    if (!row) return { frozen: false };
    return { frozen: row.value?.frozen === true, since: row.value?.since ?? null, note: row.value?.note ?? row.note, setBy: row.setBy, updatedAt: row.updatedAt };
  } catch {
    return { frozen: true, unreadable: true, note: "تعذّرت قراءة مفتاح الإيقاف؛ يُعامل كإيقاف." };
  }
}

export async function setIntakeFreeze(frozen: boolean, meta: { setBy: string; note?: string }, tenantId = getTenantId()) {
  await setSetting(INTAKE_FREEZE_KEY, {
    frozen, since: new Date().toISOString().slice(0, 10), covers: ["analyze", "daily_idea", "opportunity_radar", "owner_notification"],
    note: meta.note || (frozen ? OWNER_CLOSE_NOTE : "رُفع الإيقاف بأمر لاحق"),
  }, { setBy: meta.setBy, note: meta.note || (frozen ? OWNER_CLOSE_NOTE : "lifted") }, tenantId);
  return readIntakeFreeze(tenantId);
}

/** The analysis route needs both: the env switch on and no freeze. */
export function analyzeEnvEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.ORVANTA_ANALYZE_ENABLED === "1";
}

export async function intakeStopped(source: IntakeSource, tenantId = getTenantId()): Promise<{ stopped: boolean; reason: string | null }> {
  if (source === "analyze" && !analyzeEnvEnabled()) {
    return { stopped: true, reason: `مسار التحليل متوقف (${OWNER_CLOSE_NOTE}). لا يعمل إلا بأمر من المالك وتفعيل ORVANTA_ANALYZE_ENABLED.` };
  }
  const freeze = await readIntakeFreeze(tenantId);
  if (freeze.frozen) return { stopped: true, reason: `متوقف بأمر المالك: ${freeze.note || OWNER_CLOSE_NOTE}` };
  return { stopped: false, reason: null };
}
