import { beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import {
  _clearChairmanCommands,
  getChairmanCommand,
  issueChairmanCommand,
  listOpenCommandsSince,
  publicCommandStatus,
  trackChairmanCommand,
  updateChairmanCommand,
} from "./chairmanCommands";
import {
  assignReferenceNumbers,
  buildCommandTracking,
  formatReferenceNumber,
  matchesCommandSearch,
  nextReferenceNumber,
  parseReferenceNumber,
} from "./commandTracking";
import { POST as bridgePost } from "@/app/api/bridge/commands/route";
import { POST as agentAction } from "@/app/api/bridge/agents/[agentKey]/actions/route";

const KEY = { "x-agent-bridge-key": "master-key-value" };

beforeEach(() => {
  _clearChairmanCommands();
  process.env.AGENT_BRIDGE_KEY = KEY["x-agent-bridge-key"];
});

describe("رقم المعاملة — sequential transaction numbers", () => {
  it("formats and parses ORV-CMD-XXX", () => {
    expect(formatReferenceNumber(1)).toBe("ORV-CMD-001");
    expect(formatReferenceNumber(42)).toBe("ORV-CMD-042");
    expect(formatReferenceNumber(1234)).toBe("ORV-CMD-1234");
    expect(parseReferenceNumber("ORV-CMD-003")).toBe(3);
    expect(parseReferenceNumber("cmd-x")).toBeNull();
  });

  it("backfills existing commands by createdAt ASC, keeping numbers already given", () => {
    const commands = [
      { id: "c", createdAt: "2026-12-21T00:52:04.000Z" },
      { id: "a", createdAt: "2026-11-02T04:10:48.000Z" },
      { id: "b", createdAt: "2026-12-21T00:23:20.000Z" },
    ] as Array<{ id: string; createdAt: string; referenceNumber?: string | null }>;
    assignReferenceNumbers(commands);
    expect(commands.find((c) => c.id === "a")!.referenceNumber).toBe("ORV-CMD-001");
    expect(commands.find((c) => c.id === "b")!.referenceNumber).toBe("ORV-CMD-002");
    expect(commands.find((c) => c.id === "c")!.referenceNumber).toBe("ORV-CMD-003");
    const later = [...commands, { id: "d", createdAt: "2026-12-22T00:00:00.000Z" }];
    assignReferenceNumbers(later);
    expect(later[3].referenceNumber).toBe("ORV-CMD-004");
    expect(nextReferenceNumber(later)).toBe("ORV-CMD-005");
  });

  it("gives every new command the next number and exposes it on both APIs", async () => {
    const first = await issueChairmanCommand("سلطان: راجع خطة الإطلاق الداخلية");
    const second = await issueChairmanCommand("خالد: جهّز مقارنة الموردين داخلياً");
    expect(first.referenceNumber).toBe("ORV-CMD-001");
    expect(second.referenceNumber).toBe("ORV-CMD-002");
    expect(publicCommandStatus(second).referenceNumber).toBe("ORV-CMD-002");
    const rows = listOpenCommandsSince("2020-01-01T00:00:00Z");
    expect(rows.map((row) => row.referenceNumber).sort()).toEqual(["ORV-CMD-001", "ORV-CMD-002"]);
  });

  it("searches by transaction number in several spellings", () => {
    const command = { id: "cmd-mxwk8ak2-qwdfjl", referenceNumber: "ORV-CMD-003", subject: "شوف لي ليش اوامري" };
    for (const q of ["ORV-CMD-003", "orv-cmd-3", "معاملة 3", "٣", "003", "#3", "orv cmd 003", "mxwk8ak2", "اوامري"]) {
      expect(matchesCommandSearch(command, q), q).toBe(true);
    }
    expect(matchesCommandSearch(command, "ORV-CMD-002")).toBe(false);
    expect(matchesCommandSearch(command, "4")).toBe(false);
    expect(matchesCommandSearch(command, "")).toBe(true);
  });
});

describe("تتبع الأمر — holder, ETA, timeline, notes", () => {
  it("derives the current holder, stage and ETA for an open command waiting on Rayyan's triage", async () => {
    const command = await issueChairmanCommand("شوف لي ليش اوامري الاخيره ماخلصت الى الان", { assignee: "diwan" });
    const tracking = buildCommandTracking(command, new Date(Date.parse(command.createdAt) + 3 * 3_600_000));
    expect(tracking.currentHolder.id).toBe("diwan");
    expect(tracking.currentHolder.name).toBe("ريّان");
    expect(tracking.currentHolder.role).toBe("رئيس الديوان التنفيذي");
    expect(tracking.stageLabel).toBe("قيد الفرز");
    expect(tracking.expectedCompletionAt).toBe(command.dueAt);
    expect(tracking.expectedCompletionSource).toBe("due");
    expect(tracking.scheduleLabel).toBe(Date.parse(command.dueAt) < Date.parse(command.createdAt) + 3 * 3_600_000 ? "متأخر" : "على المسار");
    expect(tracking.timeline[0].label).toBe("صدر الأمر من المالك");
    expect(tracking.timeline[1].kind).toBe("dispatched");
  });

  it("records notes, handoffs and ETA, and shows each employee's notes", async () => {
    const command = await issueChairmanCommand("سلطان: جهّز ملخصاً داخلياً للفرص");
    await trackChairmanCommand("sultan", command.id, { action: "add_note", note: "بدأت جمع الفرص من الأقسام." });
    await trackChairmanCommand("sultan", command.referenceNumber!, { action: "set_eta", expectedCompletionAt: "2026-12-30T15:00:00.000Z", note: "بعد مراجعة الأقسام" });
    const moved = await trackChairmanCommand("sultan", command.id, { action: "handoff", to: "diwan", note: "للمتابعة مع الأقسام" });
    const tracking = buildCommandTracking(moved, new Date("2026-12-23T00:00:00Z"));
    expect(tracking.currentHolder.id).toBe("diwan");
    expect(tracking.stageLabel).toBe("محوّل لموظف آخر");
    expect(tracking.expectedCompletionAt).toBe("2026-12-30T15:00:00.000Z");
    expect(tracking.expectedCompletionSource).toBe("employee");
    expect(tracking.scheduleLabel).toBe("على المسار");
    const handoff = tracking.timeline.find((entry) => entry.kind === "handoff");
    expect(handoff?.label).toBe("تم التحويل من سلطان إلى ريّان");
    expect(tracking.timeline.some((entry) => entry.kind === "eta")).toBe(true);
    expect(tracking.employeeNotes.map((note) => note.actorName)).toEqual(["سلطان", "سلطان", "سلطان"]);
    expect(tracking.employeeNotes[0].note).toBe("بدأت جمع الفرص من الأقسام.");
  });

  it("shows closed with the closing note, and keeps legacy actions working", async () => {
    const command = await issueChairmanCommand("سارة: راجعي عرض السعر داخلياً");
    await updateChairmanCommand("sara", command.id, { action: "progress", note: "راجعت العرض وسجلت الملاحظات" });
    await updateChairmanCommand("sara", command.id, { action: "close", note: "أُنجزت المراجعة", evidence: "اكتملت مراجعة عرض السعر داخلياً." });
    const status = publicCommandStatus(getChairmanCommand(command.id)!);
    expect(status.stageLabel).toBe("مغلق");
    expect(status.scheduleLabel).toBe("مغلق");
    expect(status.timeline.at(-1)?.kind).toBe("closed");
    expect(status.employeeNotes.some((note) => note.actorId === "sara")).toBe(true);
  });

  it("rejects invalid tracking actions", async () => {
    const command = await issueChairmanCommand("سلطان: جهّز ملخصاً داخلياً للفرص");
    await expect(trackChairmanCommand("sultan", command.id, { action: "handoff", to: "nobody", note: "سبب التحويل" })).rejects.toThrow(/الموظف/);
    await expect(trackChairmanCommand("sultan", command.id, { action: "set_eta", expectedCompletionAt: "غداً" })).rejects.toThrow(/ISO/);
    await expect(trackChairmanCommand("sultan", command.id, { action: "add_note", note: "" })).rejects.toThrow(/ملاحظة/);
  });
});

describe("bridge tracking actions", () => {
  it("accepts add_note, handoff and set_eta on POST /api/bridge/commands", async () => {
    const command = await issueChairmanCommand("سلطان: جهّز ملخصاً داخلياً للفرص");
    const post = (body: Record<string, unknown>, headers: Record<string, string> = KEY) =>
      bridgePost(new NextRequest("http://localhost/api/bridge/commands", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }));
    expect((await post({ action: "add_note", agentId: "sultan", commandId: command.id, note: "ملاحظة" }, {})).status).toBe(401);
    const noted = await post({ action: "add_note", agentId: "sultan", referenceNumber: command.referenceNumber, note: "ملاحظة من سلطان على الأمر" });
    expect(noted.status).toBe(200);
    const eta = await post({ action: "set_eta", agentId: "sultan", commandId: command.id, expectedCompletionAt: "2026-12-30T15:00:00Z" });
    expect(eta.status).toBe(200);
    const moved = await post({ action: "handoff", agentId: "sultan", commandId: command.id, to: "diwan", note: "للمتابعة" });
    const body = await moved.json();
    expect(moved.status).toBe(200);
    expect(body.command.currentHolder.id).toBe("diwan");
    expect(body.command.referenceNumber).toBe(command.referenceNumber);
    expect(body.command.employeeNotes.length).toBeGreaterThanOrEqual(3);
  });

  it("accepts the tracking actions on the existing employee actions endpoint", async () => {
    const command = await issueChairmanCommand("سلطان: جهّز ملخصاً داخلياً للفرص");
    const response = await agentAction(
      new NextRequest("http://localhost/api/bridge/agents/sultan/actions", { method: "POST", headers: { ...KEY, "content-type": "application/json" }, body: JSON.stringify({ kind: "command", commandId: command.id, action: "add_note", note: "ملاحظة عبر مسار الموظف" }) }),
      { params: Promise.resolve({ agentKey: "sultan" }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result.command.employeeNotes.some((note: { note: string }) => note.note === "ملاحظة عبر مسار الموظف")).toBe(true);
  });
});
