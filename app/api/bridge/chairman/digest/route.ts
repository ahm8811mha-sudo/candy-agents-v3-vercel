import { NextRequest, NextResponse } from "next/server";
import { buildChairmanDigest } from "@/lib/company/chairmanDigest";
import { hydrateChairmanCommands } from "@/lib/company/chairmanCommands";
import { hydrateCompany } from "@/lib/company/hydrate";
import { listApprovals } from "@/lib/approvals";
import { buildSpendQueue } from "@/lib/company/spendQueue";
import { SPEND_STAGE_SLA_HOURS } from "@/lib/company/spendChain";
import { projectStepsReport } from "@/lib/company/projectSteps";
import { AGENT_BRIDGE_HEADER, CHAIRMAN_DIGEST_HEADER, authorizeBridgeHeaders } from "@/lib/security/agentBridgeAuth";

export const dynamic = "force-dynamic";

/** Read-only poll for an external assistant. GET never writes. */
export async function GET(req: NextRequest) {
  const access = authorizeBridgeHeaders({
    pathname: req.nextUrl.pathname,
    agentBridgeKey: req.headers.get(AGENT_BRIDGE_HEADER),
    chairmanDigestKey: req.headers.get(CHAIRMAN_DIGEST_HEADER),
  });
  if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });
  const since = req.nextUrl.searchParams.get("since") || "";
  try {
    // Read approvals and ideas from the DB here too; never trust a cold instance's memory.
    await Promise.all([hydrateChairmanCommands(), hydrateCompany()]);
    // ?view=spend: only the spend queue (no `since` needed), for the dispatcher routine.
    if (req.nextUrl.searchParams.get("view") === "spend") {
      const spendQueue = buildSpendQueue(listApprovals());
      const stuckSpend = spendQueue.filter((item) => item.stuck);
      return NextResponse.json({
        ok: true, generatedAt: new Date().toISOString(), slaHours: SPEND_STAGE_SLA_HOURS,
        counts: { open: spendQueue.length, stuck: stuckSpend.length },
        stuckSpend, spendQueue,
      }, { headers: { "cache-control": "no-store" } });
    }
    // ?view=office: the /office dashboard model (read-only), so its numbers can be checked against this digest.
    if (req.nextUrl.searchParams.get("view") === "office") {
      const { loadOfficeDashboard } = await import("@/lib/company/officeDashboardServer");
      const { getTenantId } = await import("@/lib/tenant");
      return NextResponse.json({ ok: true, ...(await loadOfficeDashboard(getTenantId())) }, { headers: { "cache-control": "no-store" } });
    }
    // ?view=closure: proof of the owner's 6/12 order (C-044): approved totals 0, nothing financial
    // or work-related open, the 13 policies untouched, the APPROVED-needs-an-approver rule on every
    // status table, the intake kill switch on. Read-only.
    if (req.nextUrl.searchParams.get("view") === "closure") {
      const { closureReport } = await import("@/lib/company/ownerCloseAll");
      return NextResponse.json(await closureReport(), { headers: { "cache-control": "no-store" } });
    }
    // ?view=decisions: the owner's recorded decisions (verbatim text, date, source) and the company start date, so they can be checked without trusting anyone's word.
    if (req.nextUrl.searchParams.get("view") === "decisions") {
      const { listOwnerDecisions, companyStartDate } = await import("@/lib/company/ownerDecisions");
      const [decisions, startDate] = await Promise.all([listOwnerDecisions(100), companyStartDate()]);
      return NextResponse.json({ ok: true, generatedAt: new Date().toISOString(), companyStartDate: startDate, ownerDecisions: decisions }, { headers: { "cache-control": "no-store" } });
    }
    const digest = buildChairmanDigest(since);
    const { listOwnerDecisions, companyStartDate } = await import("@/lib/company/ownerDecisions");
    const ownerDecisions = await listOwnerDecisions(10).catch(() => []);
    const startDate = await companyStartDate().catch(() => null);
    // Project steps count too: a digest that saw only commands read "0 overdue"
    // while project #5 had 13 late steps.
    const steps = await projectStepsReport().then((report) => report.totals).catch(() => null);
    return NextResponse.json({ ...digest, projectSteps: steps, companyStartDate: startDate, ownerDecisions });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "تعذر بناء الملخص." }, { status: 500 });
  }
}
