/**
 * The owner's decisions in his own words, and the company's simple settings.
 *
 * A decision the Chairman gives outside the site (relayed by Sultan, say) is
 * recorded here once, in his name, with the verbatim text, the date and the
 * source, so Rayyan and Hares can read it from the bridge instead of taking an
 * agent's word for it. The table is append-only (a trigger refuses edits).
 */
import { getSupabaseAdmin } from "../supabase";
import { getTenantId } from "../tenant";
import {
  attestOwnerDecision,
  ownerDecisionAmountText,
  ownerDecisionPayload,
  type OwnerDecisionAuth,
} from "./ownerDecisionAuth";

export type OwnerDecision = {
  id: string;
  decidedBy: string;
  text: string;
  decidedOn: string;
  source: string;
  relayedBy: string | null;
  effects: Record<string, unknown>;
  recordedAt: string | null;
  authMethod: string | null;
  sessionIdHash: string | null;
  userAgent: string | null;
  ipAddress: string | null;
  authenticatedAt: string | null;
  authLegacy: boolean;
};

export const COMPANY_START_KEY = "company_start_date";

function rowToDecision(row: Record<string, unknown>): OwnerDecision {
  return {
    id: String(row.id),
    decidedBy: String(row.decided_by || "owner"),
    text: String(row.decision_text || ""),
    decidedOn: String(row.decided_on || "").slice(0, 10),
    source: String(row.source || ""),
    relayedBy: row.relayed_by ? String(row.relayed_by) : null,
    effects: row.effects && typeof row.effects === "object" ? (row.effects as Record<string, unknown>) : {},
    recordedAt: row.created_at ? String(row.created_at) : null,
    authMethod: row.auth_method ? String(row.auth_method) : null,
    sessionIdHash: row.session_id_hash ? String(row.session_id_hash) : null,
    userAgent: row.user_agent ? String(row.user_agent) : null,
    ipAddress: row.ip_address ? String(row.ip_address) : null,
    authenticatedAt: row.authenticated_at ? String(row.authenticated_at) : null,
    authLegacy: Boolean(row.auth_legacy),
  };
}

function missingTable(error: { code?: string; message?: string } | null) {
  return /42P01|PGRST205|does not exist|schema cache|Could not find the table/i.test(`${error?.code || ""} ${error?.message || ""}`);
}

/** Newest first. A missing table reads as no decisions (the migration has not run yet). */
export async function listOwnerDecisions(limit = 50, tenantId = getTenantId()): Promise<OwnerDecision[]> {
  const client = getSupabaseAdmin();
  if (!client) return [];
  const { data, error } = await client.from("company_owner_decisions").select("*").eq("tenant_id", tenantId)
    .order("decided_on", { ascending: false }).order("created_at", { ascending: false }).limit(limit);
  if (error) {
    if (missingTable(error)) return [];
    throw error;
  }
  return (data || []).map((row) => rowToDecision(row as Record<string, unknown>));
}

/** Idempotent by id: recording the same decision twice returns the stored one.
 *  Writes only go through orvanta_record_owner_decision with a signed attestation
 *  of the authenticated session. decided_by is the session name, never a constant. */
export async function recordOwnerDecision(input: {
  id: string;
  text: string;
  decidedOn: string;
  source: string;
  relayedBy?: string | null;
  effects?: Record<string, unknown>;
  auth: OwnerDecisionAuth;
}, tenantId = getTenantId()): Promise<{ decision: OwnerDecision; created: boolean }> {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  if (!input.auth) throw new Error("يلزم إثبات جلسة رئيس مجلس الإدارة لتسجيل القرار.");
  const existing = await client.from("company_owner_decisions").select("*").eq("tenant_id", tenantId).eq("id", input.id).maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data) return { decision: rowToDecision(existing.data as Record<string, unknown>), created: false };
  const decidedBy = input.auth.decidedBy.trim();
  const payload = ownerDecisionPayload({
    id: input.id,
    tenantId,
    decidedBy,
    decidedOn: input.decidedOn,
    authMethod: input.auth.authMethod,
    sessionIdHash: input.auth.sessionIdHash,
    userAgent: input.auth.userAgent,
    ipAddress: input.auth.ipAddress,
    authenticatedAt: input.auth.authenticatedAt,
    decisionText: input.text,
    amount: ownerDecisionAmountText(input.effects),
  });
  const attestation = attestOwnerDecision(payload);
  const { data, error } = await client.rpc("orvanta_record_owner_decision", {
    p_id: input.id,
    p_tenant_id: tenantId,
    p_decided_by: decidedBy,
    p_decision_text: input.text,
    p_decided_on: input.decidedOn,
    p_source: input.source,
    p_relayed_by: input.relayedBy || null,
    p_effects: input.effects || {},
    p_auth_method: input.auth.authMethod,
    p_session_id_hash: input.auth.sessionIdHash,
    p_user_agent: input.auth.userAgent,
    p_ip_address: input.auth.ipAddress,
    p_authenticated_at: input.auth.authenticatedAt,
    p_attestation: attestation,
  });
  if (error) throw error;
  const row = (data || {}) as Record<string, unknown>;
  return { decision: rowToDecision(row), created: row.created !== false };
}

/** One setting of the company (the start date, for one); null when never set. */
export async function getSetting<T = unknown>(key: string, tenantId = getTenantId()): Promise<{ value: T; setBy: string | null; note: string | null; updatedAt: string | null } | null> {
  const client = getSupabaseAdmin();
  if (!client) return null;
  const { data, error } = await client.from("company_settings").select("value,set_by,note,updated_at").eq("tenant_id", tenantId).eq("key", key).maybeSingle();
  if (error) {
    if (missingTable(error)) return null;
    throw error;
  }
  if (!data) return null;
  return { value: data.value as T, setBy: data.set_by ? String(data.set_by) : null, note: data.note ? String(data.note) : null, updatedAt: data.updated_at ? String(data.updated_at) : null };
}

export async function setSetting(key: string, value: unknown, meta: { setBy: string; note?: string }, tenantId = getTenantId()) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const { error } = await client.from("company_settings").upsert({ tenant_id: tenantId, key, value, set_by: meta.setBy, note: meta.note || null, updated_at: new Date().toISOString() }, { onConflict: "tenant_id,key" });
  if (error) throw error;
}

export async function companyStartDate(tenantId = getTenantId()): Promise<string | null> {
  const row = await getSetting<string>(COMPANY_START_KEY, tenantId).catch(() => null);
  return typeof row?.value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.value) ? row.value : null;
}
