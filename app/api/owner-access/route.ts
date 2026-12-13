import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  OWNER_ACCESS_COOKIE,
  OWNER_ACCESS_MAX_AGE_SECONDS,
  issueOwnerAccessSession,
  readOwnerAccessSession,
  sha256Hex,
} from "@/lib/security/personalAccess";
import { deviceFingerprint } from "@/lib/security/ownerSessionAudit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ATTEMPT_LIMIT = 8;
const WINDOW_SECONDS = 30 * 60;
const localAttempts = new Map<string, { count: number; resetAt: number }>();

function secureCookie() {
  return process.env.NODE_ENV === "production" && process.env.ORVANTA_COOKIE_SECURE !== "false";
}

/** The owner link code is ORVANTA_OWNER_ACCESS_KEY alone; API_SECRET_KEY (a system key) is never accepted as it. */
function configuredOwnerCode() {
  return process.env.ORVANTA_OWNER_ACCESS_KEY || "";
}

function clientIp(req: NextRequest) {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
}

async function checkRateLimit(req: NextRequest) {
  const identity = await sha256Hex(`owner-access:${clientIp(req)}`);
  const supabase = getSupabaseAdmin();

  if (supabase) {
    const { data, error } = await supabase.rpc("orvanta_check_rate_limit", {
      p_key: identity,
      p_window_seconds: WINDOW_SECONDS,
      p_limit: ATTEMPT_LIMIT,
    });
    if (!error && data && typeof data === "object") {
      const payload = data as { allowed?: unknown; reset_at?: unknown };
      if (typeof payload.allowed === "boolean") {
        return {
          allowed: payload.allowed,
          resetAt: new Date(String(payload.reset_at || Date.now() + WINDOW_SECONDS * 1000)).getTime(),
        };
      }
    }
  }

  const now = Date.now();
  const existing = localAttempts.get(identity);
  if (!existing || existing.resetAt <= now) {
    const resetAt = now + WINDOW_SECONDS * 1000;
    localAttempts.set(identity, { count: 1, resetAt });
    return { allowed: true, resetAt };
  }
  existing.count += 1;
  return { allowed: existing.count <= ATTEMPT_LIMIT, resetAt: existing.resetAt };
}

function clearAccess(response: NextResponse) {
  response.cookies.set(OWNER_ACCESS_COOKIE, "", {
    httpOnly: true,
    secure: secureCookie(),
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function POST(req: NextRequest) {
  const expectedCode = configuredOwnerCode();
  if (!expectedCode) {
    return NextResponse.json(
      { ok: false, error: "حماية النسخة الخاصة غير مهيأة. أضف ORVANTA_OWNER_ACCESS_KEY في Vercel." },
      { status: 503 }
    );
  }

  // The codex branch's stricter parsing is kept: a non-string `code` is treated
  // as absent rather than coerced.
  const body: unknown = await req.json().catch(() => null);
  const code = body && typeof body === "object" && "code" in body && typeof body.code === "string"
    ? body.code.trim()
    : "";
  // Match the configured code regardless of its strength. A minimum length here
  // protected nothing — an attacker posts straight to this endpoint, and brute
  // force is stopped by the rate limit below. Its only real effect was to lock
  // the owner out whenever the configured code was shorter than the rule, with
  // an error claiming the code was wrong when it was in fact correct. Strength
  // is reported where it belongs: the readiness gate warns about a weak code.
  // The upper bound stays, purely so an oversized body is rejected before it is
  // hashed.
  if (!code || code.length > 128) {
    return NextResponse.json({ ok: false, error: "رمز الوصول غير صحيح." }, { status: 401 });
  }

  const [suppliedHash, expectedHash] = await Promise.all([
    sha256Hex(code),
    sha256Hex(expectedCode),
  ]);
  if (suppliedHash !== expectedHash) {
    // Count failed guesses only. Successful owner unlocks must not consume the
    // brute-force budget (browser suites and legitimate multi-device use can
    // otherwise lock out a correct code from a shared IP).
    const rateLimit = await checkRateLimit(req);
    if (!rateLimit.allowed) {
      const retryAfter = Math.max(1, Math.ceil((rateLimit.resetAt - Date.now()) / 1000));
      // The wait was already computed for the retry-after header and then
      // thrown away, leaving the owner staring at "try later" with no idea
      // whether that meant a minute or an hour. Say it.
      const minutes = Math.ceil(retryAfter / 60);
      return NextResponse.json(
        {
          ok: false,
          error: minutes <= 1
            ? "تم إيقاف المحاولات مؤقتاً بعد عدة محاولات خاطئة. أعد المحاولة بعد أقل من دقيقة."
            : `تم إيقاف المحاولات مؤقتاً بعد عدة محاولات خاطئة. أعد المحاولة بعد ${minutes} دقيقة.`,
          retryAfterSeconds: retryAfter,
        },
        { status: 429, headers: { "retry-after": String(retryAfter) } }
      );
    }
    return NextResponse.json({ ok: false, error: "رمز الوصول غير صحيح." }, { status: 401 });
  }

  const session = await issueOwnerAccessSession();
  // Every issuance is logged (time, IP hash, user-agent hash, device fingerprint; no raw IP or user-agent) and flagged against what was
  // seen before. With a database configured, no cookie is issued unless it was logged.
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { error } = await supabase.rpc("orvanta_log_owner_cookie_issuance", {
      p_sid: session.sid,
      p_expires_at: new Date(session.exp * 1000).toISOString(),
      p_ip: clientIp(req),
      p_user_agent: req.headers.get("user-agent") || "",
      p_device_fingerprint: await deviceFingerprint(req.headers),
    });
    if (error) {
      return NextResponse.json({ ok: false, error: "تعذر تسجيل الجلسة. أعد المحاولة بعد قليل." }, { status: 503 });
    }
  }

  const response = NextResponse.json({ ok: true, authenticated: true, personalMode: true });
  response.cookies.set(OWNER_ACCESS_COOKIE, session.token, {
    httpOnly: true,
    secure: secureCookie(),
    sameSite: "lax",
    path: "/",
    maxAge: OWNER_ACCESS_MAX_AGE_SECONDS,
  });
  return response;
}

export async function DELETE(req: NextRequest) {
  // Signing out also revokes this session id on the server, so a copy of the cookie stops working.
  const session = await readOwnerAccessSession(req.cookies.get(OWNER_ACCESS_COOKIE)?.value);
  if (session?.sid) {
    await getSupabaseAdmin()?.rpc("orvanta_revoke_owner_sessions", { p_sid: session.sid, p_reason: "signed out" });
  }
  const response = NextResponse.json({ ok: true });
  clearAccess(response);
  return response;
}
