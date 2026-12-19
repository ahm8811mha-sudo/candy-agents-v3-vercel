import { effectivePolicy } from "@/lib/company/policySchedule";
import { NextRequest, NextResponse } from "next/server";
import { getMeetingsStore } from "@/lib/company/meetingsStore";
import { policyActionSchemas, policyList, runPolicyAction, unappliedFields, type PolicyAction } from "@/lib/company/policies";
import { policyIdFor } from "@/lib/company/policyDepartments";
import { authorizeEmployee, bridgeError } from "@/lib/company/meetingsBridge";
import { getTenantId } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/** GET: one policy per department (status, version), or one policy with content and versions (?department=). */
export async function GET(req: NextRequest, context: { params: Promise<{ agentKey: string }> }) {
  const { agentKey } = await context.params;
  const denied = authorizeEmployee(req, agentKey);
  if (denied) return denied;
  try {
    const store = getMeetingsStore();
    const tenant = getTenantId();
    const department = req.nextUrl.searchParams.get("department");
    if (department) {
      const id = policyIdFor(tenant, department);
      const policy = await store.getPolicy(tenant, id);
      if (!policy) return NextResponse.json({ ok: false, error: "لا توجد سياسة لهذه الإدارة بعد." }, { status: 404 });
      const versions = await store.listVersions(tenant, id);
      return NextResponse.json({ ok: true, policy, effective: effectivePolicy(policy,versions), versions });
    }
    return NextResponse.json({ ok: true, policies: await policyList(store, tenant) });
  } catch (error) { return bridgeError(error); }
}

/**
 * POST {action, dryRun?, ...fields}. Actions: upsert_draft, mark_reviewed, submit_for_approval.
 * There is no approve action: the final approval is the chairman's, inside the site.
 * Unknown or approval-related fields come back in `unapplied` with the reason.
 */
export async function POST(req: NextRequest, context: { params: Promise<{ agentKey: string }> }) {
  const { agentKey } = await context.params;
  const denied = authorizeEmployee(req, agentKey);
  if (denied) return denied;
  try {
    const raw = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(raw.action || "") as PolicyAction;
    if (!Object.prototype.hasOwnProperty.call(policyActionSchemas, action)) {
      const approving = /approv|اعتماد/i.test(String(raw.action || ""));
      return NextResponse.json({ ok: false, error: approving ? "الاعتماد النهائي لرئيس مجلس الإدارة وحده من داخل الموقع؛ لا يوجد إجراء اعتماد في الجسر." : `إجراء غير معروف. المتاح: ${Object.keys(policyActionSchemas).join("، ")}.` }, { status: approving ? 403 : 400 });
    }
    const dryRun = raw.dryRun === true;
    const out = await runPolicyAction({ store: getMeetingsStore(), tenant: getTenantId(), dryRun }, agentKey, action, raw);
    const unapplied = [...unappliedFields(Object.fromEntries(Object.entries(raw).filter(([k]) => k !== "action" && k !== "dryRun")), Object.keys(policyActionSchemas[action].shape)), ...out.unapplied];
    return NextResponse.json({ ok: true, action, dryRun, result: out.result, unapplied });
  } catch (error) { return bridgeError(error); }
}
