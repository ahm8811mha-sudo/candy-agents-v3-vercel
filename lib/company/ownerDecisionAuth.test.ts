import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import {
  attestOwnerDecision,
  ownerDecisionHmacKey,
  hashOwnerSessionToken,
  isVerifiedOwnerDecision,
  ownerDecisionAuthFromRequest,
  ownerDecisionPayload,
} from "./ownerDecisionAuth";
import { OWNER_ACCESS_COOKIE } from "../security/personalAccess";
import type { AuthUser } from "../auth";

const secret = "c038-test-owner-decision-hmac-secret-ok";
const owner: AuthUser = {
  id: "private-owner",
  email: "owner@example.com",
  role: "OWNER",
  name: "أحمد ناصر الأحمد",
  tenantId: "golden-star",
  authMethod: "OWNER_DEVICE",
};

function requestWithCookie(cookie: string, extra: Record<string, string> = {}) {
  return new NextRequest("https://candy-agents-v3-vercel.vercel.app/api/approvals/decisions", {
    method: "POST",
    headers: {
      cookie: `${OWNER_ACCESS_COOKIE}=${cookie}`,
      "user-agent": "Mozilla/5.0 Chairman-UI",
      "x-forwarded-for": "203.0.113.25",
      "content-type": "application/json",
      ...extra,
    },
    body: JSON.stringify({ id: "apr-1", decision: "APPROVED" }),
  });
}

describe("M11 owner-decision auth (T12, T15, T16) and the site UI path", () => {
  it("T12 / UI dry-run: the authenticated owner request yields all five fields, named from the session, with a hash not the cookie", () => {
    const raw = "raw-cookie-token-must-never-be-stored";
    const auth = ownerDecisionAuthFromRequest(requestWithCookie(raw), owner, new Date("2026-12-06T07:41:00.000Z"));
    expect(auth).toEqual({
      decidedBy: "أحمد ناصر الأحمد",
      authMethod: "OWNER_DEVICE",
      sessionIdHash: hashOwnerSessionToken(raw),
      userAgent: "Mozilla/5.0 Chairman-UI",
      ipAddress: "203.0.113.25",
      authenticatedAt: "2026-12-06T07:41:00.000Z",
    });
    expect(auth!.sessionIdHash).toHaveLength(64);
    expect(auth!.sessionIdHash).not.toContain(raw);
    const payload = ownerDecisionPayload({
      id: "od-ui",
      tenantId: "golden-star",
      decidedBy: auth!.decidedBy,
      decidedOn: "2026-12-06",
      authMethod: auth!.authMethod,
      sessionIdHash: auth!.sessionIdHash,
      userAgent: auth!.userAgent,
      ipAddress: auth!.ipAddress,
      authenticatedAt: auth!.authenticatedAt,
    });
    expect(payload).not.toContain(raw);
    expect(payload).not.toContain(OWNER_ACCESS_COOKIE);
    const attestation = attestOwnerDecision(payload, secret);
    expect(attestation).toHaveLength(64);
    expect(attestation).not.toContain(raw);
    expect(isVerifiedOwnerDecision({ ...auth!, authLegacy: false })).toBe(true);
  });

  it("refuses to attest a request with no owner session, an admin system key, or no name", () => {
    const req = requestWithCookie("token");
    expect(ownerDecisionAuthFromRequest(req, null)).toBeNull();
    expect(ownerDecisionAuthFromRequest(req, { ...owner, authMethod: "SYSTEM_KEY" })).toBeNull();
    expect(ownerDecisionAuthFromRequest(req, { ...owner, name: "  " })).toBeNull();
    expect(ownerDecisionAuthFromRequest(new NextRequest("https://x.example/api/approvals/decisions"), owner)).toBeNull();
  });

  it("T15: no constant decided_by (or decidedBy) is written as ahmad, or similar, in current code", () => {
    const root = process.cwd();
    const skipDir = new Set(["node_modules", ".git", ".next", "dist", "coverage", "build"]);
    const skipFile = (name: string) => name.endsWith(".map") || name.endsWith(".test.ts") || name.endsWith(".test.tsx");
    const forbidden = [
      /decided_by\s*[:=]\s*["']ahmad["']/i,
      /decidedBy\s*[:=]\s*["']ahmad["']/i,
      /decided_by\s*[:=]\s*["']أحمد["']/,
      /decidedBy\s*[:=]\s*["']أحمد["']/,
    ];
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (skipDir.has(name)) continue;
        const path = join(dir, name);
        const st = statSync(path);
        if (st.isDirectory()) {
          if (path.endsWith("/supabase/migrations")) {
            for (const file of readdirSync(path)) {
              if (file < "20261206000400" && file.endsWith(".sql")) continue;
              walkFile(join(path, file));
            }
            continue;
          }
          walk(path);
        } else {
          walkFile(path);
        }
      }
    };
    const walkFile = (path: string) => {
      if (skipFile(path.split("/").pop() || "")) return;
      if (!/\.(ts|tsx|js|mjs|sql)$/.test(path)) return;
      const rel = path.slice(root.length + 1);
      if (rel.startsWith("supabase/tests/")) return;
      const text = readFileSync(path, "utf8");
      for (const re of forbidden) {
        if (re.test(text)) hits.push(`${rel} matches ${re}`);
      }
    };
    for (const dir of ["lib", "app", "scripts", "components", "supabase/migrations", "supabase/tests"]) {
      walk(join(root, dir));
    }
    expect(hits).toEqual([]);
  });

  it("derives a 64-hex HMAC key from a short configured secret", () => {
    const short = "short-cookie-secret";
    const key = ownerDecisionHmacKey(short);
    expect(key).toHaveLength(64);
    expect(key).not.toEqual(short);
    const attestation = attestOwnerDecision("v1\ntest", short);
    expect(attestation).toHaveLength(64);
    expect(attestation).not.toEqual(key);
  });

  it("T16: a hashed session id is not the raw cookie or token", () => {
    const raw = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.raw-session";
    const hash = hashOwnerSessionToken(raw);
    expect(hash).not.toEqual(raw);
    expect(hash.includes(raw)).toBe(false);
    expect(hash.includes("eyJ")).toBe(false);
  });
});
