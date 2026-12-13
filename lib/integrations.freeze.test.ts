import { describe, expect, it, vi } from "vitest";

vi.mock("./company/intakeFreeze", () => ({ intakeStopped: vi.fn(async () => ({ stopped: true, reason: "frozen" })) }));
const sendReliable = vi.fn();
vi.mock("./integrations/googleWorkspaceReliable", () => ({ sendReliableGmailMessage: sendReliable }));

describe("owner notifications while the company is frozen (C-044)", () => {
  it("sends no email and no webhook and makes no integration attempt", async () => {
    const { triggerNotification } = await import("./integrations");
    const email = await triggerNotification("EMAIL", "alert", "owner@example.com");
    const hook = await triggerNotification("WEBHOOK", "alert");
    expect(email).toMatchObject({ sent: false, suppressed: true });
    expect(hook).toMatchObject({ sent: false, suppressed: true });
    expect(sendReliable).not.toHaveBeenCalled();
  });
});
