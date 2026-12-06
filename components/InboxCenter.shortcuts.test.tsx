import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import InboxCenter from "./InboxCenter";
import { itemMoney, shortcutOutcome } from "@/lib/inboxShortcuts";

vi.mock("@/lib/useLiveRefresh", () => ({ useLiveRefresh: () => undefined }));

const base = { channel: "SYSTEM", actionsVia: "approvals", type: "GENERAL", detail: "", requestedBy: "agent", status: "PENDING", createdAt: "2026-12-06T05:00:00Z" };
const free = { ...base, id: "i-free", title: "سياسة بلا مبلغ" };
const money = { ...base, id: "i-money", title: "طلب صرف", amount: 5000 };

function mockFetch(items: unknown[]) {
  const calls: Array<{ url: string; body?: string }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body as string | undefined });
    if (url === "/api/inbox") return new Response(JSON.stringify({ ok: true, items, commands: [], pending: items.length }), { status: 200, headers: { "Content-Type": "application/json" } });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("keyboard shortcuts never decide by themselves", () => {
  it("a is disabled when the item carries any amount or budget", () => {
    expect(shortcutOutcome("a", { id: "x", title: "t", amount: 1 }).kind).toBe("blocked");
    expect(shortcutOutcome("a", { id: "x", title: "t", metadata: { budget: 10 } }).kind).toBe("blocked");
    expect(shortcutOutcome("a", { id: "x", title: "t", metadata: { spendChain: { amountSAR: 300 } } }).kind).toBe("blocked");
    expect(shortcutOutcome("a", { id: "x", title: "t", amount: 0 })).toEqual({ kind: "confirm", action: "APPROVED" });
    expect(itemMoney({ id: "x", title: "t" })).toBe(0);
    expect(shortcutOutcome("r", { id: "x", title: "t", amount: 5000 })).toEqual({ kind: "confirm", action: "REJECTED" });
    expect(shortcutOutcome("a", null).kind).toBe("none");
  });

  it("pressing A on an item with money sends nothing and opens nothing", async () => {
    const calls = mockFetch([money]);
    render(<InboxCenter />);
    await screen.findAllByText("طلب صرف");
    // The key handler is registered once an item is selected (the shortcut legend renders then).
    await screen.findByText(/اختصارات/);
    fireEvent.keyDown(window, { key: "a" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await screen.findByText(/معطّل للبنود التي فيها مبلغ/)).toBeTruthy();
    expect(calls.filter((c) => c.url.includes("decisions"))).toHaveLength(0);
  });

  it("pressing A on a free item shows the item's name and amount in a dialog and sends nothing until confirmed", async () => {
    const calls = mockFetch([free]);
    render(<InboxCenter />);
    await screen.findAllByText("سياسة بلا مبلغ");
    // The key handler is registered once an item is selected (the shortcut legend renders then).
    await screen.findByText(/اختصارات/);
    fireEvent.keyDown(window, { key: "a" });
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByTestId("confirm-title").textContent).toBe("سياسة بلا مبلغ");
    expect(screen.getByTestId("confirm-amount").textContent).toBe("بلا مبلغ");
    // Neither a second A nor Enter confirms.
    fireEvent.keyDown(window, { key: "a" });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(calls.filter((c) => c.url.includes("decisions"))).toHaveLength(0);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls.filter((c) => c.url.includes("decisions"))).toHaveLength(0);
  });

  it("R also asks first (with the amount) and decides only on the confirm button", async () => {
    const calls = mockFetch([money]);
    render(<InboxCenter />);
    await screen.findAllByText("طلب صرف");
    // The key handler is registered once an item is selected (the shortcut legend renders then).
    await screen.findByText(/اختصارات/);
    fireEvent.keyDown(window, { key: "r" });
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByTestId("confirm-amount").textContent).toMatch(/5/);
    expect(calls.filter((c) => c.url.includes("decisions"))).toHaveLength(0);
    fireEvent.click(screen.getByText("نعم، ارفض"));
    await waitFor(() => expect(calls.some((c) => c.url.includes("decisions") && /REJECTED/.test(c.body || ""))).toBe(true));
  });
});
