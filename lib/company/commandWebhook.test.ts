import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  ORVANTA_WEBHOOK_SIGNATURE_HEADER,
  dispatchCommandCreatedWebhook,
  signCommandWebhookPayload,
} from "./commandWebhook";

describe("commandWebhook", () => {
  it("formats Stripe-style HMAC-SHA256 signature as t=<unix>,v1=<hex>", () => {
    const rawBody = JSON.stringify({ event: "chairman.command.created", commandId: "cmd-123" });
    const secret = "test-webhook-secret-value";
    const ts = 1766280000;
    const sig = signCommandWebhookPayload(rawBody, secret, ts);
    const expectedHmac = createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");
    expect(sig).toBe(`t=${ts},v1=${expectedHmac}`);
  });

  it("gracefully no-ops when webhook env vars are absent", async () => {
    const fetchMock = vi.fn();
    const res = await dispatchCommandCreatedWebhook(
      { commandId: "cmd-1", owner: "sultan", collaborators: ["noura"], createdAt: "2026-12-21T01:00:00.000Z" },
      { env: {}, fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(res).toEqual({ sent: false, reason: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends signed POST payload with x-orvanta-webhook-signature header", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const res = await dispatchCommandCreatedWebhook(
      {
        commandId: "cmd-abc",
        owner: "sultan",
        collaborators: ["khalid", "lama"],
        createdAt: "2026-12-21T01:15:00.000Z",
      },
      {
        env: {
          ORVANTA_COMMAND_WEBHOOK_URL: "https://example.test/webhook",
          ORVANTA_COMMAND_WEBHOOK_SECRET: "super-secret",
        },
        fetchImpl: fetchMock as unknown as typeof fetch,
        timestampSeconds: 1766281111,
      },
    );

    expect(res).toEqual({ sent: true, status: 200 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://example.test/webhook");
    const headers = calls[0].init?.headers as Record<string, string>;
    const body = String(calls[0].init?.body);
    expect(JSON.parse(body)).toEqual({
      event: "chairman.command.created",
      commandId: "cmd-abc",
      owner: "sultan",
      collaborators: ["khalid", "lama"],
      createdAt: "2026-12-21T01:15:00.000Z",
    });
    expect(headers[ORVANTA_WEBHOOK_SIGNATURE_HEADER]).toBe(
      signCommandWebhookPayload(body, "super-secret", 1766281111),
    );
  });

  it("never throws when webhook returns HTTP 500 or network error", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const res500 = await dispatchCommandCreatedWebhook(
        { commandId: "cmd-500", owner: "sultan", collaborators: [], createdAt: "2026-12-21T01:00:00.000Z" },
        {
          env: { ORVANTA_COMMAND_WEBHOOK_URL: "https://example.test/w", ORVANTA_COMMAND_WEBHOOK_SECRET: "sec" },
          fetchImpl: vi.fn(async () => new Response("err", { status: 500 })) as unknown as typeof fetch,
        },
      );
      expect(res500).toEqual({ sent: false, reason: "http_error", status: 500 });

      const resNet = await dispatchCommandCreatedWebhook(
        { commandId: "cmd-net", owner: "sultan", collaborators: [], createdAt: "2026-12-21T01:00:00.000Z" },
        {
          env: { ORVANTA_COMMAND_WEBHOOK_URL: "https://example.test/w", ORVANTA_COMMAND_WEBHOOK_SECRET: "sec" },
          fetchImpl: vi.fn(async () => { throw new Error("ETIMEDOUT"); }) as unknown as typeof fetch,
        },
      );
      expect(resNet).toEqual({ sent: false, reason: "network_error" });
    } finally {
      warnSpy.mockRestore();
    }
  });
});
