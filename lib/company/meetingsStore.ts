/**
 * Storage for team meetings and company policies.
 * Two interchangeable stores: Supabase (production) and memory (tests and a
 * database-less dev run). The rest of the code only sees `MeetingsStore`.
 */
import { getSupabaseAdmin } from "../supabase";

/** A link (https or a site page), or text stored with the meeting and shown on its own page. `url` is never a box path. */
export type Attachment = { id?: string; label: string; url: string; content?: string; sourcePath?: string };
export type MeetingStatus = "OPEN" | "CLOSED";
export type Meeting = {
  id: string; tenantId: string; title: string; meetingDate: string; status: MeetingStatus; location: string | null;
  agenda: string[]; attendees: string[]; summary: string | null; minutes: string | null; attachments: Attachment[];
  createdBy: string; createdAt: string; updatedAt: string; closedAt: string | null; closedBy: string | null;
};
export type MeetingEntry = {
  id: string; tenantId: string; meetingId: string; kind: "contribution" | "decision"; agentId: string; body: string;
  agendaItem: number | null; attachments: Attachment[]; policyId: string | null; createdAt: string;
};
export type PolicyStatus = "DRAFT" | "REVIEWED" | "APPROVED";
export type Policy = {
  reviewTrail?: Array<{version:number; by:string; at:string; note?:string; requiresRegulatory?:boolean}>;
  id: string; tenantId: string; department: string; departmentName: string; title: string; status: PolicyStatus;
  version: number; approvedVersion: number | null; content: string; meetingId: string | null; author: string;
  reviewedBy: string | null; reviewedAt: string | null; submittedBy: string | null; submittedAt: string | null;
  approvedBy: string | null; approvedAt: string | null; chairmanNote: string | null; createdAt: string; updatedAt: string;
};
export type PolicyVersion = {
  id: string; tenantId: string; policyId: string; version: number; title: string; content: string; author: string;
  note: string | null; meetingId: string | null; createdAt: string;
};

export interface MeetingsStore {
  listMeetings(tenant: string, limit?: number): Promise<Meeting[]>;
  getMeeting(tenant: string, id: string): Promise<Meeting | null>;
  saveMeeting(row: Meeting): Promise<void>;
  listEntries(tenant: string, meetingId: string): Promise<MeetingEntry[]>;
  countEntries(tenant: string): Promise<Record<string, { contributions: number; decisions: number }>>;
  addEntry(row: MeetingEntry): Promise<void>;
  listPolicies(tenant: string): Promise<Policy[]>;
  getPolicy(tenant: string, id: string): Promise<Policy | null>;
  savePolicy(row: Policy, expected?: Policy | null): Promise<void>;
  listVersions(tenant: string, policyId: string): Promise<PolicyVersion[]>;
  addVersion(row: PolicyVersion): Promise<void>;
}

export class StorageUnavailableError extends Error {
  constructor(message = "جداول الاجتماعات والسياسات غير جاهزة في قاعدة البيانات بعد.") { super(message); this.name = "StorageUnavailableError"; }
}

const snake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (key: string) => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const toDb = (row: object) => Object.fromEntries(Object.entries(row).map(([k, v]) => [snake(k), v]));
const fromDb = <T>(row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).map(([k, v]) => [camel(k), v])) as T;

function fail(error: { code?: string; message?: string }): never {
  if (/42P01|PGRST205|does not exist|schema cache|Could not find the table/i.test(`${error.code || ""} ${error.message || ""}`)) throw new StorageUnavailableError();
  throw new Error(error.message || "تعذر الوصول إلى قاعدة البيانات.");
}

export function createSupabaseStore(): MeetingsStore | null {
  const db = getSupabaseAdmin();
  if (!db) return null;
  const rows = async <T>(query: PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>): Promise<T[]> => {
    const { data, error } = await query;
    if (error) fail(error);
    return ((data as Record<string, unknown>[]) || []).map((r) => fromDb<T>(r));
  };
  const one = async <T>(query: PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>) => (await rows<T>(query))[0] || null;
  const write = async (query: PromiseLike<{ error: { code?: string; message?: string } | null }>) => { const { error } = await query; if (error) fail(error); };
  return {
    listMeetings: (t, limit = 60) => rows<Meeting>(db.from("company_meetings").select("*").eq("tenant_id", t).order("meeting_date", { ascending: false }).order("created_at", { ascending: false }).limit(limit)),
    getMeeting: (t, id) => one<Meeting>(db.from("company_meetings").select("*").eq("tenant_id", t).eq("id", id).limit(1)),
    saveMeeting: (row) => write(db.from("company_meetings").upsert(toDb(row), { onConflict: "id" })),
    listEntries: (t, m) => rows<MeetingEntry>(db.from("company_meeting_entries").select("*").eq("tenant_id", t).eq("meeting_id", m).order("created_at", { ascending: true }).limit(2000)),
    countEntries: async (t) => {
      const list = await rows<MeetingEntry>(db.from("company_meeting_entries").select("meeting_id,kind").eq("tenant_id", t).limit(5000));
      const out: Record<string, { contributions: number; decisions: number }> = {};
      for (const e of list) { const c = (out[e.meetingId] ||= { contributions: 0, decisions: 0 }); if (e.kind === "decision") c.decisions += 1; else c.contributions += 1; }
      return out;
    },
    addEntry: (row) => write(db.from("company_meeting_entries").insert(toDb(row))),
    listPolicies: (t) => rows<Policy>(db.from("company_policies").select("*").eq("tenant_id", t).order("department", { ascending: true }).limit(200)),
    getPolicy: (t, id) => one<Policy>(db.from("company_policies").select("*").eq("tenant_id", t).eq("id", id).limit(1)),
    savePolicy: async (row,expected) => {
      const table = db.from("company_policies");
      if (expected === undefined) return write(table.upsert(toDb(row), {onConflict:"id"}));
      if (expected === null) return write(table.insert(toDb(row)));
      const saved = await one<Policy>(table.update(toDb(row)).eq("id",row.id).eq("tenant_id",row.tenantId)
        .eq("version",expected.version).eq("updated_at",expected.updatedAt).eq("status",expected.status).select("*"));
      if (!saved) throw new Error("تغيّر إصدار السياسة. أعد قراءة السجل.");
    },
    listVersions: (t, p) => rows<PolicyVersion>(db.from("company_policy_versions").select("*").eq("tenant_id", t).eq("policy_id", p).order("version", { ascending: false }).limit(100)),
    addVersion: (row) => write(db.from("company_policy_versions").insert(toDb(row))),
  };
}

export function createMemoryStore(): MeetingsStore {
  const meetings = new Map<string, Meeting>(); const entries: MeetingEntry[] = [];
  const policies = new Map<string, Policy>(); const versions: PolicyVersion[] = [];
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
  return {
    listMeetings: async (t, limit = 60) => [...meetings.values()].filter((m) => m.tenantId === t).sort((a, b) => b.meetingDate.localeCompare(a.meetingDate) || b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(clone),
    getMeeting: async (t, id) => { const m = meetings.get(id); return m && m.tenantId === t ? clone(m) : null; },
    saveMeeting: async (row) => { meetings.set(row.id, clone(row)); },
    listEntries: async (t, m) => entries.filter((e) => e.tenantId === t && e.meetingId === m).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(clone),
    countEntries: async (t) => {
      const out: Record<string, { contributions: number; decisions: number }> = {};
      for (const e of entries.filter((x) => x.tenantId === t)) { const c = (out[e.meetingId] ||= { contributions: 0, decisions: 0 }); if (e.kind === "decision") c.decisions += 1; else c.contributions += 1; }
      return out;
    },
    addEntry: async (row) => { entries.push(clone(row)); },
    listPolicies: async (t) => [...policies.values()].filter((p) => p.tenantId === t).sort((a, b) => a.department.localeCompare(b.department)).map(clone),
    getPolicy: async (t, id) => { const p = policies.get(id); return p && p.tenantId === t ? clone(p) : null; },
    savePolicy: async (row,expected) => {
      if (expected !== undefined && JSON.stringify(policies.get(row.id) ?? null) !== JSON.stringify(expected)) throw new Error("تغيّر إصدار السياسة.");
      policies.set(row.id, clone(row));
    },
    listVersions: async (t, p) => versions.filter((v) => v.tenantId === t && v.policyId === p).sort((a, b) => b.version - a.version).map(clone),
    addVersion: async (row) => { versions.push(clone(row)); },
  };
}

let shared: MeetingsStore | null = null;
/** Production uses Supabase. Without a database (tests, bare dev) one process-wide memory store is used. */
export function getMeetingsStore(): MeetingsStore {
  const real = createSupabaseStore();
  if (real) return real;
  return (shared ||= createMemoryStore());
}
