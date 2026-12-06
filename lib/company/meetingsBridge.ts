/** Shared plumbing for the per-employee bridge routes: meetings and policies. */
import { NextRequest, NextResponse } from "next/server";
import { AGENT_BRIDGE_HEADER, CHAIRMAN_DIGEST_HEADER, authorizeBridgeHeaders } from "../security/agentBridgeAuth";
import { isEmployee, RuleError, type Unapplied } from "./meetings";
import { StorageUnavailableError } from "./meetingsStore";
import type { AuthUser } from "../auth";

/** The employee behind the key: a dedicated key only covers its own employee; the master key may speak as any employee. */
export function authorizeEmployee(req: NextRequest, agentKey: string): NextResponse | null {
  const access = authorizeBridgeHeaders({
    pathname: req.nextUrl.pathname,
    agentBridgeKey: req.headers.get(AGENT_BRIDGE_HEADER),
    chairmanDigestKey: req.headers.get(CHAIRMAN_DIGEST_HEADER),
  });
  if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });
  if (access.scope === "digest") return NextResponse.json({ ok: false, error: "المفتاح غير مقبول لهذا المسار." }, { status: 401 });
  if (access.scope === "agent" && access.agentId !== agentKey) return NextResponse.json({ ok: false, error: "المفتاح لا يغطي هذا الموظف." }, { status: 403 });
  if (!isEmployee(agentKey)) return NextResponse.json({ ok: false, error: "موظف غير معروف." }, { status: 404 });
  return null;
}

export function bridgeError(error: unknown): NextResponse {
  if (error instanceof RuleError) return NextResponse.json({ ok: false, error: error.message, unapplied: error.unapplied }, { status: error.status });
  if (error instanceof StorageUnavailableError) return NextResponse.json({ ok: false, error: error.message }, { status: 503 });
  return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "تعذر تنفيذ الطلب." }, { status: 500 });
}

export function unknownKeys(raw: Record<string, unknown>, allowed: string[]): Unapplied[] {
  return Object.keys(raw).filter((k) => ![...allowed, "action", "dryRun"].includes(k)).map((field) => ({ field, reason: "حقل غير معروف لهذا الإجراء ولم يُطبّق." }));
}

/** Only the chairman's own signed-in session: never a bridge key, the system key or the scheduler. */
export function isChairmanSession(actor: Pick<AuthUser, "role" | "authMethod">): boolean {
  return actor.role === "OWNER" && (actor.authMethod === "OWNER_DEVICE" || actor.authMethod === "SUPABASE");
}
