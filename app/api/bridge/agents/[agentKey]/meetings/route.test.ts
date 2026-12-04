import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET as meetingsGet, POST as meetingsPost } from "./route";
import { GET as policiesGet, POST as policiesPost } from "../policies/route";

const master = "master-key-value";
const call = (agentKey: string) => ({ params: Promise.resolve({ agentKey }) });
const post = (fn: typeof meetingsPost, agentKey: string, body: unknown, key: string | null = master) =>
  fn(new NextRequest(`http://localhost/api/bridge/agents/${agentKey}/x`, { method: "POST", headers: { "content-type": "application/json", ...(key ? { "x-agent-bridge-key": key } : {}) }, body: JSON.stringify(body) }), call(agentKey));

describe("employee bridge: meetings and policies", () => {
  beforeEach(() => { process.env.AGENT_BRIDGE_KEY = master; process.env.AGENT_BRIDGE_KEY_IT = "it-key-value"; process.env.CHAIRMAN_DIGEST_KEY = "digest-key-value"; });
  afterEach(() => { delete process.env.AGENT_BRIDGE_KEY; delete process.env.AGENT_BRIDGE_KEY_IT; delete process.env.CHAIRMAN_DIGEST_KEY; });

  it("refuses a missing key, a wrong key and the digest key", async () => {
    expect((await post(meetingsPost, "sultan", { action: "create_meeting" }, null)).status).toBe(401);
    expect((await post(meetingsPost, "sultan", { action: "create_meeting" }, "nope")).status).toBe(401);
    expect((await post(meetingsPost, "sultan", { action: "create_meeting" }, "digest-key-value")).status).toBe(401);
    expect((await meetingsGet(new NextRequest("http://localhost/api/bridge/agents/sultan/meetings"), call("sultan"))).status).toBe(401);
  });

  it("an employee's own key covers only that employee", async () => {
    const own = await post(policiesPost, "it", { action: "upsert_draft", department: "it", title: "سياسة التقنية", content: "x".repeat(40), dryRun: true }, "it-key-value");
    expect(own.status).toBe(200);
    expect((await post(policiesPost, "hares", { action: "mark_reviewed", department: "it", version: 1 }, "it-key-value")).status).toBe(401);
    expect((await post(meetingsPost, "it", { action: "create_meeting", title: "اجتماع" }, "it-key-value")).status).toBe(403);
  });

  it("returns unapplied fields, never applies approval, and has no approve action", async () => {
    const res = await post(policiesPost, "it", { action: "upsert_draft", department: "it", title: "سياسة التقنية", content: "x".repeat(40), status: "APPROVED", approvedBy: "أحمد", dryRun: true });
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, dryRun: true });
    expect(body.unapplied.map((u: { field: string }) => u.field)).toEqual(["status", "approvedBy"]);
    const approve = await post(policiesPost, "sultan", { action: "approve", department: "it", version: 1 });
    expect(approve.status).toBe(403);
    expect((await approve.json()).error).toContain("رئيس مجلس الإدارة");
  });

  it("runs a meeting end to end through the routes", async () => {
    const created = await (await post(meetingsPost, "sultan", { action: "create_meeting", title: "اجتماع الاختبار الكامل", date: "2026-12-05", agenda: ["بند"], attendees: ["it"] })).json();
    expect(created.result.created).toBe(true);
    const id = created.result.meetingId;
    const contrib = await (await post(meetingsPost, "it", { action: "add_contribution", meetingId: id, body: "مداخلة التقنية", extra: 1 })).json();
    expect(contrib.unapplied).toEqual([{ field: "extra", reason: expect.any(String) }]);
    const detail = await (await meetingsGet(new NextRequest(`http://localhost/api/bridge/agents/sultan/meetings?id=${id}`, { headers: { "x-agent-bridge-key": master } }), call("sultan"))).json();
    expect(detail.contributions).toHaveLength(1);
    const closed = await (await post(meetingsPost, "sultan", { action: "close_meeting", meetingId: id, summary: "تم" })).json();
    expect(closed.result.closed).toBe(true);
    const pol = await (await policiesGet(new NextRequest("http://localhost/api/bridge/agents/sultan/policies", { headers: { "x-agent-bridge-key": master } }), call("sultan"))).json();
    expect(pol.policies).toHaveLength(13);
  });
});
