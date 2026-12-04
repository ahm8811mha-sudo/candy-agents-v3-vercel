import { NextRequest, NextResponse } from "next/server";
import { getMeetingsStore } from "@/lib/company/meetingsStore";
import { legacyMinutesRow, meetingActionSchemas, meetingDetail, meetingList, runMeetingAction, type MeetingAction } from "@/lib/company/meetings";
import { authorizeEmployee, bridgeError, unknownKeys } from "@/lib/company/meetingsBridge";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getTenantId } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/** GET: the meetings list, or one meeting with every contribution and decision (?id=). */
export async function GET(req: NextRequest, context: { params: Promise<{ agentKey: string }> }) {
  const { agentKey } = await context.params;
  const denied = authorizeEmployee(req, agentKey);
  if (denied) return denied;
  try {
    const store = getMeetingsStore();
    const id = req.nextUrl.searchParams.get("id");
    if (id) return NextResponse.json({ ok: true, ...(await meetingDetail(store, getTenantId(), id)) });
    return NextResponse.json({ ok: true, meetings: await meetingList(store, getTenantId()) });
  } catch (error) { return bridgeError(error); }
}

/**
 * POST {action, dryRun?, ...fields}. Actions: create_meeting, update_meeting, add_contribution,
 * add_decision, add_attachment, close_meeting. The response always lists `unapplied`
 * (fields that were not applied, with the reason). dryRun validates and writes nothing.
 */
export async function POST(req: NextRequest, context: { params: Promise<{ agentKey: string }> }) {
  const { agentKey } = await context.params;
  const denied = authorizeEmployee(req, agentKey);
  if (denied) return denied;
  try {
    const raw = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(raw.action || "") as MeetingAction;
    if (!Object.prototype.hasOwnProperty.call(meetingActionSchemas, action)) {
      return NextResponse.json({ ok: false, error: `إجراء غير معروف. المتاح: ${Object.keys(meetingActionSchemas).join("، ")}.` }, { status: 400 });
    }
    const store = getMeetingsStore();
    const tenant = getTenantId();
    const dryRun = raw.dryRun === true;
    const out = await runMeetingAction({ store, tenant, dryRun }, agentKey, action, raw);
    const unapplied = [...unknownKeys(raw, Object.keys(meetingActionSchemas[action].shape)), ...out.unapplied];
    const result = { ...out.result };
    if (action === "close_meeting" && result.closed === true && !dryRun) {
      // Mirror into the original minutes table so older readers still see it. Best effort.
      const meeting = result.meeting as Parameters<typeof legacyMinutesRow>[0];
      delete result.meeting;
      const db = getSupabaseAdmin();
      if (db) {
        const { decisions } = await meetingDetail(store, tenant, meeting.id);
        const { error } = await db.from("executive_meeting_minutes").upsert(legacyMinutesRow(meeting, decisions), { onConflict: "id" });
        result.mirroredToLegacyMinutes = !error;
      }
    } else delete result.meeting;
    return NextResponse.json({ ok: true, action, dryRun, result, unapplied });
  } catch (error) { return bridgeError(error); }
}
