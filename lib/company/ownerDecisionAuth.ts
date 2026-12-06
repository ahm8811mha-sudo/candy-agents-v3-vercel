/**
 * Proof of a verified owner session attached to every new owner decision (M11).
 * The session token itself is never stored or logged: only an HMAC/SHA-256 hash
 * of it, plus the method, user-agent, IP and time. decided_by is the name on
 * the authenticated session, never a constant.
 */
import { createHash, createHmac } from "node:crypto";
import type { NextRequest } from "next/server";
import { ACCESS_COOKIE, type AuthUser } from "../auth";
import { OWNER_ACCESS_COOKIE } from "../security/personalAccess";

export type OwnerDecisionAuthMethod = "OWNER_DEVICE" | "SUPABASE";

export type OwnerDecisionAuth = {
  decidedBy: string;
  authMethod: OwnerDecisionAuthMethod;
  sessionIdHash: string;
  userAgent: string;
  ipAddress: string;
  authenticatedAt: string;
};

const SESSION_PREFIX = "orvanta-owner-session:";

export function hashOwnerSessionToken(token: string): string {
  return createHash("sha256").update(SESSION_PREFIX + token, "utf8").digest("hex");
}

function bearerToken(req: NextRequest): string {
  const header = req.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1]?.trim() || "";
}

function clientIp(req: NextRequest): string {
  const forwarded = (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() || "";
  const real = (req.headers.get("x-real-ip") || "").trim();
  return (forwarded || real).slice(0, 64);
}

export function ownerDecisionAuthFromRequest(
  req: NextRequest,
  user: AuthUser | null | undefined,
  now = new Date(),
): OwnerDecisionAuth | null {
  if (!user) return null;
  const method = user.authMethod;
  if (method !== "OWNER_DEVICE" && method !== "SUPABASE") return null;
  const decidedBy = (user.name || "").trim();
  if (!decidedBy) return null;
  const token = method === "OWNER_DEVICE"
    ? (req.cookies.get(OWNER_ACCESS_COOKIE)?.value || "")
    : (req.cookies.get(ACCESS_COOKIE)?.value || bearerToken(req));
  if (!token) return null;
  const userAgent = (req.headers.get("user-agent") || "").trim().slice(0, 512);
  const ipAddress = clientIp(req);
  if (!userAgent || !ipAddress) return null;
  return {
    decidedBy,
    authMethod: method,
    sessionIdHash: hashOwnerSessionToken(token),
    userAgent,
    ipAddress,
    authenticatedAt: now.toISOString(),
  };
}

export function ownerDecisionPayload(input: {
  id: string;
  tenantId: string;
  decidedBy: string;
  decidedOn: string;
  authMethod: string;
  sessionIdHash: string;
  userAgent: string;
  ipAddress: string;
  authenticatedAt: string;
}): string {
  return [
    "v1",
    input.id,
    input.tenantId,
    input.decidedBy,
    input.decidedOn,
    input.authMethod,
    input.sessionIdHash,
    input.userAgent,
    input.ipAddress,
    input.authenticatedAt,
  ].join("\n");
}

export function ownerDecisionSecret(): string {
  return (process.env.ORVANTA_OWNER_DECISION_SECRET || process.env.ORVANTA_OWNER_COOKIE_SECRET || "").trim();
}

/** 64-hex HMAC key derived from the configured secret. The raw env value is never
 *  stored or used as the key, so a short cookie secret is still acceptable. */
export function ownerDecisionHmacKey(configured = ownerDecisionSecret()): string {
  const raw = configured.trim();
  if (!raw) throw new Error("owner-decision HMAC secret is not configured");
  return createHash("sha256").update("orvanta-owner-decision-hmac-v1:" + raw, "utf8").digest("hex");
}

export function attestOwnerDecision(payload: string, secret = ownerDecisionSecret()): string {
  return createHmac("sha256", ownerDecisionHmacKey(secret)).update(payload, "utf8").digest("hex");
}

export function isVerifiedOwnerDecision(d: {
  decidedBy?: string | null;
  authMethod?: string | null;
  sessionIdHash?: string | null;
  authenticatedAt?: string | Date | null;
  authLegacy?: boolean | null;
}): boolean {
  if (d.authLegacy) return false;
  if (d.authMethod !== "OWNER_DEVICE" && d.authMethod !== "SUPABASE") return false;
  if (!d.sessionIdHash || !/^[0-9a-f]{64}$/.test(d.sessionIdHash)) return false;
  if (!d.authenticatedAt) return false;
  if (!(d.decidedBy || "").trim()) return false;
  return true;
}
