export const OWNER_ACCESS_COOKIE = "orvanta_owner_access";
export const OWNER_ACCESS_SUBJECT = "private-owner";
export const OWNER_ACCESS_VERSION = 1;
// New sign-ins last 30 days. A cookie issued earlier keeps the expiry it was signed with (nobody is signed out).
export const OWNER_ACCESS_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export const OWNER_SECRET_MIN_LENGTH = 32;

type OwnerAccessPayload = {
  sub: typeof OWNER_ACCESS_SUBJECT;
  exp: number;
  ver: typeof OWNER_ACCESS_VERSION;
  /** Issued-at (seconds). Cookies issued before this claim derive it from exp minus the old 365-day lifetime. */
  iat?: number;
  /** Display name carried by the signed session (set at login). */
  nm?: string;
  /** Random id of this login, so two sessions never share one. */
  sid?: string;
};

/** The name the owner signs in as; read once at login and then carried by the signed cookie. */
export type OwnerAccessSession = { name: string | null; sid: string | null; iat: number; exp: number };

export function ownerLoginName() {
  return process.env.ORVANTA_OWNER_NAME?.trim() || "أحمد ناصر الأحمد";
}

/**
 * The cookie signing secret, on its raw value. A dedicated secret shorter than
 * 32 characters is refused (fail closed) and never silently replaced by the
 * database key.
 */
function signingSecret() {
  const dedicated = process.env.ORVANTA_OWNER_COOKIE_SECRET?.trim();
  if (dedicated !== undefined && dedicated !== "") return dedicated.length >= OWNER_SECRET_MIN_LENGTH ? dedicated : "";
  return process.env.SUPABASE_SECRET_KEY
    || process.env.SUPABASE_SERVICE_ROLE_KEY
    || "";
}

export function isOwnerAccessConfigured() {
  return Boolean(signingSecret());
}

/**
 * True only when the cookie is signed with its own dedicated secret. Falling
 * back to the Supabase server secret works but couples session security to the
 * database key — production readiness reports it as a failure.
 */
export function hasDedicatedCookieSecret() {
  return (process.env.ORVANTA_OWNER_COOKIE_SECRET?.trim().length || 0) >= OWNER_SECRET_MIN_LENGTH;
}

function encodeBase64Url(input: string) {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(input: string) {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hmac(value: string) {
  const secret = signingSecret();
  if (!secret) throw new Error("ORVANTA owner cookie signing secret is not configured.");

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return toHex(new Uint8Array(signature));
}

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return mismatch === 0;
}

/** Lifetime of a cookie issued before the 30-day rule; used only to derive the issue time of such a cookie. */
export const LEGACY_OWNER_ACCESS_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export async function issueOwnerAccessSession(now = Date.now(), identity: { name?: string } = {}) {
  const sid = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const iat = Math.floor(now / 1000);
  const payload: OwnerAccessPayload = {
    sub: OWNER_ACCESS_SUBJECT,
    iat,
    exp: iat + OWNER_ACCESS_MAX_AGE_SECONDS,
    ver: OWNER_ACCESS_VERSION,
    nm: (identity.name || ownerLoginName()).slice(0, 80),
    sid,
  };
  const encoded = encodeBase64Url(JSON.stringify(payload));
  return { token: `${encoded}.${await hmac(encoded)}`, sid, iat, exp: payload.exp };
}

export async function issueOwnerAccessToken(now = Date.now(), identity: { name?: string } = {}) {
  return (await issueOwnerAccessSession(now, identity)).token;
}

/** The verified session behind a cookie, or null. Cookies issued before the name claim existed still verify. */
export async function readOwnerAccessSession(token: string | null | undefined, now = Date.now()): Promise<OwnerAccessSession | null> {
  if (!token || !isOwnerAccessConfigured()) return null;
  const [encoded, signature, extra] = token.split(".");
  if (!encoded || !signature || extra) return null;

  const expected = await hmac(encoded);
  if (!constantTimeEqual(signature, expected)) return null;

  try {
    const payload = JSON.parse(decodeBase64Url(encoded)) as Partial<OwnerAccessPayload>;
    const valid = payload.sub === OWNER_ACCESS_SUBJECT
      && payload.ver === OWNER_ACCESS_VERSION
      && typeof payload.exp === "number"
      && payload.exp > Math.floor(now / 1000);
    if (!valid) return null;
    const exp = payload.exp as number;
    const iat = typeof payload.iat === "number" ? payload.iat : exp - LEGACY_OWNER_ACCESS_MAX_AGE_SECONDS;
    return {
      name: typeof payload.nm === "string" && payload.nm.trim() ? payload.nm.trim().slice(0, 80) : null,
      sid: typeof payload.sid === "string" && payload.sid ? payload.sid : null,
      iat,
      exp,
    };
  } catch {
    return null;
  }
}

export async function verifyOwnerAccessToken(token: string | null | undefined, now = Date.now()) {
  return (await readOwnerAccessSession(token, now)) !== null;
}

export async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return toHex(new Uint8Array(digest));
}
