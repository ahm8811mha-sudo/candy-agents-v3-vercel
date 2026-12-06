// @vitest-environment node

import { afterEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import {
  issueOwnerAccessToken,
  readOwnerAccessSession,
  verifyOwnerAccessToken,
} from "@/lib/security/personalAccess";
import { personalOwnerUser } from "@/lib/auth";

const originalSecret = process.env.ORVANTA_OWNER_COOKIE_SECRET;
const originalSupabaseSecret = process.env.SUPABASE_SECRET_KEY;
const originalServiceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;

afterEach(() => {
  if (originalSecret === undefined) delete process.env.ORVANTA_OWNER_COOKIE_SECRET;
  else process.env.ORVANTA_OWNER_COOKIE_SECRET = originalSecret;

  if (originalSupabaseSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
  else process.env.SUPABASE_SECRET_KEY = originalSupabaseSecret;

  if (originalServiceRole === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceRole;
});

describe("personal owner access", () => {
  it("accepts a valid signed device token", async () => {
    process.env.ORVANTA_OWNER_COOKIE_SECRET = "test-owner-cookie-secret-with-at-least-32-characters";
    const now = Date.UTC(2026, 6, 13);
    const token = await issueOwnerAccessToken(now);
    await expect(verifyOwnerAccessToken(token, now + 1_000)).resolves.toBe(true);
  });

  it("rejects tampered tokens", async () => {
    process.env.ORVANTA_OWNER_COOKIE_SECRET = "test-owner-cookie-secret-with-at-least-32-characters";
    const now = Date.UTC(2026, 6, 13);
    const token = await issueOwnerAccessToken(now);
    const tampered = `${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`;
    await expect(verifyOwnerAccessToken(tampered, now + 1_000)).resolves.toBe(false);
  });

  it("rejects expired tokens", async () => {
    process.env.ORVANTA_OWNER_COOKIE_SECRET = "test-owner-cookie-secret-with-at-least-32-characters";
    const now = Date.UTC(2026, 6, 13);
    const token = await issueOwnerAccessToken(now);
    const afterOneYear = now + 366 * 24 * 60 * 60 * 1000;
    await expect(verifyOwnerAccessToken(token, afterOneYear)).resolves.toBe(false);
  });

  it("fails closed when no signing secret is configured", async () => {
    delete process.env.ORVANTA_OWNER_COOKIE_SECRET;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await expect(verifyOwnerAccessToken("invalid")).resolves.toBe(false);
  });

  it("supports the current Supabase secret as the legacy cookie fallback", async () => {
    delete process.env.ORVANTA_OWNER_COOKIE_SECRET;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_SECRET_KEY = "sb_secret_cookie-fallback-test";
    const now = Date.UTC(2026, 6, 13);
    const token = await issueOwnerAccessToken(now);
    await expect(verifyOwnerAccessToken(token, now + 1_000)).resolves.toBe(true);
  });

  it("carries the signed login name and a random session id; two logins never share an id", async () => {
    process.env.ORVANTA_OWNER_COOKIE_SECRET = "test-owner-cookie-secret-with-at-least-32-characters";
    const now = Date.UTC(2026, 6, 13);
    const a = await issueOwnerAccessToken(now, { name: "أحمد ناصر الأحمد" });
    const b = await issueOwnerAccessToken(now, { name: "أحمد ناصر الأحمد" });
    const sa = await readOwnerAccessSession(a, now + 1000);
    const sb = await readOwnerAccessSession(b, now + 1000);
    expect(sa?.name).toBe("أحمد ناصر الأحمد");
    expect(sa?.sid).toMatch(/^[0-9a-f]{32}$/);
    expect(sa?.sid).not.toBe(sb?.sid);
    expect(personalOwnerUser(sa).name).toBe("أحمد ناصر الأحمد");
    expect(personalOwnerUser({ name: "another" }).name).toBe("another");
  });

  it("a name changed inside the cookie breaks the signature", async () => {
    process.env.ORVANTA_OWNER_COOKIE_SECRET = "test-owner-cookie-secret-with-at-least-32-characters";
    const now = Date.UTC(2026, 6, 13);
    const token = await issueOwnerAccessToken(now, { name: "أحمد ناصر الأحمد" });
    const [encoded, signature] = token.split(".");
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    const forged = Buffer.from(JSON.stringify({ ...payload, nm: "someone else" })).toString("base64url");
    await expect(verifyOwnerAccessToken(`${forged}.${signature}`, now + 1000)).resolves.toBe(false);
  });

  it("a cookie issued before the name claim existed still verifies (no one is signed out)", async () => {
    const secret = "test-owner-cookie-secret-with-at-least-32-characters";
    process.env.ORVANTA_OWNER_COOKIE_SECRET = secret;
    const now = Date.UTC(2026, 6, 13);
    const encoded = Buffer.from(JSON.stringify({ sub: "private-owner", exp: Math.floor(now / 1000) + 3600, ver: 1 })).toString("base64url");
    const legacy = `${encoded}.${createHmac("sha256", secret).update(encoded).digest("hex")}`;
    await expect(verifyOwnerAccessToken(legacy, now)).resolves.toBe(true);
    const session = await readOwnerAccessSession(legacy, now);
    expect(session).toMatchObject({ name: null, sid: null });
    // Its issue time is derived from the old 365-day lifetime, so an epoch can still end it.
    expect(session?.iat).toBe(Math.floor(now / 1000) + 3600 - 365 * 86_400);
    expect(personalOwnerUser(session).name).toBeTruthy();
  });

  it("a dedicated cookie secret shorter than 32 characters is refused, not replaced by the database key", async () => {
    process.env.ORVANTA_OWNER_COOKIE_SECRET = "short-secret";
    process.env.SUPABASE_SECRET_KEY = "database-service-key-that-is-long-enough-to-sign-with";
    await expect(issueOwnerAccessToken(Date.UTC(2026, 6, 13))).rejects.toThrow();
  });

  it("a new owner cookie lasts 30 days", async () => {
    process.env.ORVANTA_OWNER_COOKIE_SECRET = "test-owner-cookie-secret-with-at-least-32-characters";
    const now = Date.UTC(2026, 6, 13);
    const token = await issueOwnerAccessToken(now);
    await expect(verifyOwnerAccessToken(token, now + 29 * 86_400_000)).resolves.toBe(true);
    await expect(verifyOwnerAccessToken(token, now + 31 * 86_400_000)).resolves.toBe(false);
  });
});
