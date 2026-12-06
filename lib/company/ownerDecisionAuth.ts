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

/** Canonical text of effects.amountSAR, matching public.orvanta_owner_decision_amount(). */
export function ownerDecisionAmountText(effects: Record<string, unknown> | null | undefined): string {
  const raw = effects?.amountSAR;
  if (raw === null || raw === undefined || raw === "") return "";
  // A string must be plain decimal digits, exactly as the SQL function accepts it.
  if (typeof raw === "string" && !/^[0-9]+(\.[0-9]+)?$/.test(raw)) return "";
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? String(n) : "";
}

/** v2 payload: the decision text (as SHA-256) and the amount are inside the signature too. */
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
  decisionText: string;
  amount: string;
}): string {
  return [
    "v2",
    input.id,
    input.tenantId,
    input.decidedBy,
    input.decidedOn,
    input.authMethod,
    input.sessionIdHash,
    input.userAgent,
    input.ipAddress,
    input.authenticatedAt,
    createHash("sha256").update(input.decisionText, "utf8").digest("hex"),
    input.amount,
  ].join("\n");
}

export const OWNER_SECRET_MIN_LENGTH = 32;

/** The dedicated decision-signing secret. No fallback to the cookie secret or any other value. */
export function ownerDecisionSecret(): string {
  return (process.env.ORVANTA_OWNER_DECISION_SECRET || "").trim();
}

/** Fails closed: a missing or short (<32) raw secret is never used. */
export function requireOwnerDecisionSecret(raw = ownerDecisionSecret()): string {
  const value = raw.trim();
  if (value.length < OWNER_SECRET_MIN_LENGTH) throw new Error("ORVANTA_OWNER_DECISION_SECRET is missing or shorter than 32 characters");
  return value;
}

export function attestOwnerDecision(payload: string, secret = ownerDecisionSecret()): string {
  return createHmac("sha256", requireOwnerDecisionSecret(secret)).update(payload, "utf8").digest("hex");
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
