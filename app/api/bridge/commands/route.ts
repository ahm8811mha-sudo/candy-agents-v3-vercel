import { NextRequest, NextResponse } from "next/server";
import { COMMAND_TRACKING_ACTIONS, hydrateChairmanCommands, listAutoClosedCommands, listOpenCommandsSince, publicCommandStatus, trackChairmanCommand, updateChairmanCommand, type CommandTrackingAction, type CommandUpdate } from "@/lib/company/chairmanCommands";
import { isBridgeAgent } from "@/lib/company/agentBridge";
import { AGENT_BRIDGE_HEADER, CHAIRMAN_DIGEST_HEADER, authorizeBridgeHeaders } from "@/lib/security/agentBridgeAuth";

export const dynamic = "force-dynamic";

/** Cheap poll of open chairman commands. GET never writes, spends, or sends. */
export async function GET(req: NextRequest) {
  const access = authorizeBridgeHeaders({
    pathname: req.nextUrl.pathname,
    agentBridgeKey: req.headers.get(AGENT_BRIDGE_HEADER),
    chairmanDigestKey: req.headers.get(CHAIRMAN_DIGEST_HEADER),
  });
  if (!access.ok || access.scope !== "master") {
    const status = access.ok ? 403 : access.status;
    const error = access.ok ? "هذا المسار لمفتاح الجسر الرئيسي فقط." : access.error;
    return NextResponse.json({ ok: false, error }, { status });
  }
  if (req.nextUrl.searchParams.get("audit") === "auto-closed") {
    await hydrateChairmanCommands();
    return NextResponse.json({ ok: true, commands: listAutoClosedCommands() });
  }
  const since = req.nextUrl.searchParams.get("since") || "";
  if (!Number.isFinite(Date.parse(since))) {
    return NextResponse.json({ ok: false, error: "since يجب أن يكون تاريخاً بصيغة ISO." }, { status: 400 });
  }
  // Default stays open-only. status=all|closed|open (or includeClosed=1 for all)
  // lists commands updated or closed at or after since.
  const params = req.nextUrl.searchParams;
  const rawStatus = params.get("status");
  const includeClosedFlag = ["1", "true"].includes(params.get("includeClosed") || "");
  let status: "open" | "closed" | "all";
  if (!rawStatus) status = includeClosedFlag ? "all" : "open";
  else if (rawStatus === "open" || rawStatus === "closed" || rawStatus === "all") status = rawStatus;
  else return NextResponse.json({ ok: false, error: "status يجب أن يكون open أو closed أو all." }, { status: 400 });
  await hydrateChairmanCommands();
  return NextResponse.json({
    ok: true,
    since,
    ...(rawStatus || includeClosedFlag ? { status } : {}),
    commands: listOpenCommandsSince(since, { status }),
  });
}

const LEGACY_ACTIONS = ["progress", "block", "close", "evidence", "reopen", "replan", "note", "assign"] as const;

/**
 * Employee tracking actions on a command, with the master bridge key:
 *   { action: "add_note", agentId, commandId, note }
 *   { action: "handoff",  agentId, commandId, to, note }
 *   { action: "set_eta",  agentId, commandId, expectedCompletionAt, note? }
 * commandId accepts the internal id or the transaction number (ORV-CMD-003).
 * The existing actions (start/progress, block, close, evidence, note, assign, reopen, replan) keep working here too.
 */
export async function POST(req: NextRequest) {
  const access = authorizeBridgeHeaders({
    pathname: req.nextUrl.pathname,
    agentBridgeKey: req.headers.get(AGENT_BRIDGE_HEADER),
    chairmanDigestKey: req.headers.get(CHAIRMAN_DIGEST_HEADER),
  });
  if (!access.ok || access.scope !== "master") {
    const status = access.ok ? 403 : access.status;
    const error = access.ok ? "هذا المسار لمفتاح الجسر الرئيسي فقط." : access.error;
    return NextResponse.json({ ok: false, error }, { status });
  }
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const agentId = String(body.agentId || "").trim().toLowerCase();
    if (!isBridgeAgent(agentId)) return NextResponse.json({ ok: false, error: "حدّد الموظف صاحب الإجراء (agentId)." }, { status: 400 });
    const commandId = String(body.commandId || body.referenceNumber || "").trim();
    if (!commandId) return NextResponse.json({ ok: false, error: "يلزم معرّف الأمر أو رقم المعاملة." }, { status: 400 });
    await hydrateChairmanCommands();
    const action = String(body.action || "").trim();
    const note = String(body.note ?? body.evidence ?? "").trim();
    if ((COMMAND_TRACKING_ACTIONS as readonly string[]).includes(action)) {
      const command = await trackChairmanCommand(agentId, commandId, {
        action: action as CommandTrackingAction["action"],
        note,
        to: body.to == null ? (body.assignee == null ? undefined : String(body.assignee)) : String(body.to),
        expectedCompletionAt: body.expectedCompletionAt == null ? undefined : String(body.expectedCompletionAt),
      });
      return NextResponse.json({ ok: true, action, command: publicCommandStatus(command) });
    }
    const normalized = action === "start" ? "progress" : action;
    if (!(LEGACY_ACTIONS as readonly string[]).includes(normalized)) {
      return NextResponse.json({ ok: false, error: "إجراء غير معروف (add_note أو handoff أو set_eta أو أحد إجراءات الأوامر الحالية)." }, { status: 400 });
    }
    const { getChairmanCommand, listChairmanCommands } = await import("@/lib/company/chairmanCommands");
    const resolved = getChairmanCommand(commandId) || listChairmanCommands().find((item) => (item.referenceNumber || "").toUpperCase() === commandId.toUpperCase());
    const command = await updateChairmanCommand(agentId, resolved?.id || commandId, {
      action: normalized as CommandUpdate["action"],
      stepId: body.stepId == null ? undefined : String(body.stepId),
      note: note || (action === "start" ? "بدأ العمل على الأمر." : ""),
      evidence: body.evidence == null ? undefined : String(body.evidence),
      assignee: body.assignee == null ? undefined : String(body.assignee),
    });
    return NextResponse.json({ ok: true, action, command: publicCommandStatus(command) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "تعذر تنفيذ الإجراء.";
    return NextResponse.json({ ok: false, error: message }, { status: /قاعدة البيانات/.test(message) ? 500 : 400 });
  }
}
