import { createHmac } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import {
  attestOwnerDecision,
  ownerDecisionAmountText,
  requireOwnerDecisionSecret,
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
      decisionText: "اعتمدت ميزانية 5000",
      amount: "5000",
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

  // Mutation-style: every credential is present and valid, so only the method decides. Remove the
  // method check from ownerDecisionAuthFromRequest and a bridge or system key would be attested.
  it("T13: a non-owner method is refused even with a valid cookie, user-agent and IP; each missing credential also refuses", () => {
    const complete = () => requestWithCookie("token");
    expect(ownerDecisionAuthFromRequest(complete(), owner)).not.toBeNull();
    for (const authMethod of ["SYSTEM_KEY", "BRIDGE_KEY", "AGENT_BRIDGE", "BEARER", "", undefined]) {
      expect(ownerDecisionAuthFromRequest(complete(), { ...owner, authMethod } as unknown as AuthUser), String(authMethod)).toBeNull();
    }
    const withoutUa = new NextRequest("https://x.example/api/approvals/decisions", { headers: { cookie: `${OWNER_ACCESS_COOKIE}=token`, "x-forwarded-for": "203.0.113.25" } });
    const withoutIp = new NextRequest("https://x.example/api/approvals/decisions", { headers: { cookie: `${OWNER_ACCESS_COOKIE}=token`, "user-agent": "UA" } });
    expect(ownerDecisionAuthFromRequest(withoutUa, owner)).toBeNull();
    expect(ownerDecisionAuthFromRequest(withoutIp, owner)).toBeNull();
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

  const saved = { decision: process.env.ORVANTA_OWNER_DECISION_SECRET, cookie: process.env.ORVANTA_OWNER_COOKIE_SECRET };
  afterEach(() => {
    if (saved.decision === undefined) delete process.env.ORVANTA_OWNER_DECISION_SECRET; else process.env.ORVANTA_OWNER_DECISION_SECRET = saved.decision;
    if (saved.cookie === undefined) delete process.env.ORVANTA_OWNER_COOKIE_SECRET; else process.env.ORVANTA_OWNER_COOKIE_SECRET = saved.cookie;
  });

  it("uses only the dedicated decision secret: no cookie-secret fallback, no derivation, fails closed under 32", () => {
    process.env.ORVANTA_OWNER_COOKIE_SECRET = "a-long-cookie-secret-value-of-more-than-32-chars";
    delete process.env.ORVANTA_OWNER_DECISION_SECRET;
    expect(() => attestOwnerDecision("v2\ntest")).toThrow(/ORVANTA_OWNER_DECISION_SECRET/);
    expect(() => attestOwnerDecision("v2\ntest", "short-secret")).toThrow(/32/);
    expect(() => requireOwnerDecisionSecret("   ")).toThrow();
    process.env.ORVANTA_OWNER_DECISION_SECRET = secret;
    const attestation = attestOwnerDecision("v2\ntest");
    // The raw secret is the HMAC key itself.
    expect(attestation).toBe(createHmac("sha256", secret).update("v2\ntest", "utf8").digest("hex"));
    expect(attestation).not.toBe(attestOwnerDecision("v2\ntest", process.env.ORVANTA_OWNER_COOKIE_SECRET));
  });

  it("the source holds no cookie-secret fallback or key derivation for decisions", () => {
    const source = readFileSync("lib/company/ownerDecisionAuth.ts", "utf8");
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).not.toContain("ORVANTA_OWNER_COOKIE_SECRET");
    expect(code).not.toContain("orvanta-owner-decision-hmac-v1");
    const script = readFileSync("scripts/release-migrations.mjs", "utf8");
    const scriptCode = script.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(scriptCode).not.toContain("orvanta-owner-decision-hmac-v1");
    expect(scriptCode).not.toMatch(/createHash/);
  });

  it("v2 payload binds the decision text and amount, and matches the fixed cross-implementation vector", () => {
    const base = {
      id: "od-vector", tenantId: "orvanta-vector", decidedBy: "أحمد ناصر الأحمد", decidedOn: "2026-12-06",
      authMethod: "OWNER_DEVICE", sessionIdHash: "ab".repeat(32), userAgent: "Mozilla/5.0 Vector", ipAddress: "203.0.113.7",
      authenticatedAt: "2026-12-06T07:41:00.000Z", decisionText: "اعتمدت ميزانية 5000", amount: "5000",
    };
    // The same vector is asserted against the SQL function in supabase/tests/c043_financial_gate_regression.sql.
    expect(attestOwnerDecision(ownerDecisionPayload(base), secret)).toBe("b92e2eee2b660cfb1570e01c6da3c286e72eb1b1c3d31dcdb0311a7b9700c2b3");
    expect(attestOwnerDecision(ownerDecisionPayload({ ...base, decisionText: "اعتمدت ميزانية 9000" }), secret)).not.toBe("b92e2eee2b660cfb1570e01c6da3c286e72eb1b1c3d31dcdb0311a7b9700c2b3");
    expect(attestOwnerDecision(ownerDecisionPayload({ ...base, amount: "9000" }), secret)).not.toBe("b92e2eee2b660cfb1570e01c6da3c286e72eb1b1c3d31dcdb0311a7b9700c2b3");
  });

  it("amount text is canonical and strict", () => {
    expect(ownerDecisionAmountText({ amountSAR: 5000 })).toBe("5000");
    expect(ownerDecisionAmountText({ amountSAR: "1500.50" })).toBe("1500.5");
    expect(ownerDecisionAmountText({ amountSAR: " 5000" })).toBe("");
    expect(ownerDecisionAmountText({ amountSAR: -5 })).toBe("");
    expect(ownerDecisionAmountText({})).toBe("");
    expect(ownerDecisionAmountText(null)).toBe("");
  });

  it("T16: a hashed session id is not the raw cookie or token", () => {
    const raw = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.raw-session";
    const hash = hashOwnerSessionToken(raw);
    expect(hash).not.toEqual(raw);
    expect(hash.includes(raw)).toBe(false);
    expect(hash.includes("eyJ")).toBe(false);
  });
});
