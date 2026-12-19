import { calculateFinancials } from "./accountingSystem";
import { evaluateBusiness } from "./businessBrain";
import { evaluateGovernedAction, logDecision, seedGovernanceOS } from "./governanceOS";
import { seedGovernmentRelationsOS } from "./governmentRelations";
import { getSupabaseAdmin, DatabaseNotConfiguredError } from "./supabase";
import { toLegacyDecisionAuditRow } from "./company/audit";
import { AUTHORITY_MATRIX } from "./company/governance";

type AccountSeed = {
  code: string;
  name: string;
  type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
  normal_balance: "DEBIT" | "CREDIT";
};

const accounts: AccountSeed[] = [
  { code: "1000", name: "Cash and bank", type: "ASSET", normal_balance: "DEBIT" },
  { code: "1100", name: "Accounts receivable", type: "ASSET", normal_balance: "DEBIT" },
  { code: "1200", name: "Inventory", type: "ASSET", normal_balance: "DEBIT" },
  { code: "2000", name: "Accounts payable", type: "LIABILITY", normal_balance: "CREDIT" },
  { code: "2100", name: "Tax payable", type: "LIABILITY", normal_balance: "CREDIT" },
  { code: "3000", name: "Owner equity", type: "EQUITY", normal_balance: "CREDIT" },
  { code: "4000", name: "Product revenue", type: "REVENUE", normal_balance: "CREDIT" },
  { code: "4100", name: "Service revenue", type: "REVENUE", normal_balance: "CREDIT" },
  { code: "5000", name: "Cost of goods sold", type: "EXPENSE", normal_balance: "DEBIT" },
  { code: "5100", name: "Marketing expense", type: "EXPENSE", normal_balance: "DEBIT" },
  { code: "5200", name: "Operations expense", type: "EXPENSE", normal_balance: "DEBIT" },
];

const marketingChannels = [
  { id: "google_ads", name: "Google Ads", funnel_stage: "DEMAND_CAPTURE", status: "READY_FOR_CONNECTION" },
  { id: "meta_ads", name: "Meta Ads", funnel_stage: "DEMAND_CREATION", status: "READY_FOR_CONNECTION" },
  { id: "tiktok_ads", name: "TikTok Ads", funnel_stage: "AWARENESS", status: "READY_FOR_CONNECTION" },
  { id: "seo_content", name: "SEO and content", funnel_stage: "ORGANIC_GROWTH", status: "ACTIVE" },
  { id: "email_whatsapp", name: "Email and WhatsApp", funnel_stage: "RETENTION", status: "READY_FOR_CONNECTION" },
];

const ceoCadence = [
  {
    item_type: "OPERATING_RHYTHM",
    title: "Daily executive standup",
    owner_role: "رئيس الديوان التنفيذي",
    priority: "HIGH",
    cadence: "DAILY",
    notes: "Review blockers, approvals, cash position, active campaigns, and supply risks.",
  },
  {
    item_type: "BUSINESS_REVIEW",
    title: "Weekly CEO business review",
    owner_role: "CEO Office",
    priority: "HIGH",
    cadence: "WEEKLY",
    notes: "Review KPIs, budget variance, project delivery, opportunities, and next capital allocation.",
  },
  {
    item_type: "BOARD_PACK",
    title: "Monthly investor and board pack",
    owner_role: "CEO Office",
    priority: "MEDIUM",
    cadence: "MONTHLY",
    notes: "Prepare finance report, marketing ROI, operations status, risks, and investment decisions.",
  },
];

const commercialStrategy = {
  id: "company_thesis",
  focus: "شركة تجارة مدعومة بالذكاء الاصطناعي، تركز على فرص تجارة إلكترونية متحقق منها، وتجارب بيع صغيرة، وتجارب منتجات وخدمات بعائد قابل للقياس.",
  investment_thesis:
    "ابدأ بتجارب صغيرة متحقق منها، ولا توسّع إلا بعد إثبات هامش المساهمة وتكلفة اكتساب العميل والقدرة التشغيلية.",
  capital_rules: {
    pilot_budget_ratio: 0.15,
    self_execution_ceiling: AUTHORITY_MATRIX.find((rule) => rule.tier === "T0")!.maxSAR,
    ceo_ceiling: 0,
    owner_ceiling: AUTHORITY_MATRIX.find((rule) => rule.tier === "T2")!.maxSAR,
    stop_loss_rule: "أوقف الصرف إذا تجاوزت تكلفة اكتساب العميل المستهدف أو نزل الهامش الإجمالي عن 30%.",
  },
  target_markets: ["التجارة الإلكترونية في السعودية", "الهدايا", "منتجات التجميل والعناية", "خدمات الذكاء الاصطناعي"],
};

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function dateAfterDays(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function newId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function getEnterpriseStatus() {
  const supabase = getSupabaseAdmin();
  const financials = await calculateFinancials();
  const intelligence = evaluateBusiness("تشغيل يومي للشركة", financials);

  if (!supabase) {
    return {
      financials,
      intelligence,
      accounts: [],
      journalEntries: [],
      ceoItems: [],
      marketingChannels: [],
      marketingCampaigns: [],
      opportunityRuns: [],
      strategy: commercialStrategy,
      configured: false,
    };
  }

  const [accountRows, journalRows, ceoRows, channelRows, campaignRows, radarRows, strategyRows, auditRows] =
    await Promise.all([
      supabase.from("accounting_accounts").select("*").order("code", { ascending: true }),
      supabase.from("accounting_journal_entries").select("*").order("created_at", { ascending: false }).limit(10),
      supabase.from("ceo_office_items").select("*").order("created_at", { ascending: false }).limit(20),
      supabase.from("marketing_channels").select("*").order("name", { ascending: true }),
      supabase.from("marketing_campaigns").select("*").order("created_at", { ascending: false }).limit(10),
      supabase.from("opportunity_radar_runs").select("*").order("created_at", { ascending: false }).limit(10),
      supabase.from("company_strategy").select("*").limit(1),
      supabase.from("audit_log").select("*").order("created_at", { ascending: false }).limit(10),
    ]);

  for (const result of [accountRows, journalRows, ceoRows, channelRows, campaignRows, radarRows, strategyRows, auditRows]) {
    if (result.error) throw result.error;
  }

  return {
    financials,
    intelligence,
    accounts: accountRows.data || [],
    journalEntries: journalRows.data || [],
    ceoItems: ceoRows.data || [],
    marketingChannels: channelRows.data || [],
    marketingCampaigns: campaignRows.data || [],
    opportunityRuns: radarRows.data || [],
    strategy: strategyRows.data?.[0] || commercialStrategy,
    audits: (auditRows.data || []).map(toLegacyDecisionAuditRow),
    configured: true,
  };
}

export async function seedEnterpriseOperatingSystem() {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new DatabaseNotConfiguredError("Supabase is not configured.");
  await seedGovernanceOS();
  await seedGovernmentRelationsOS();

  const { error: accountError } = await supabase.from("accounting_accounts").upsert(
    accounts.map((account) => ({ ...account, is_system: true })),
    { onConflict: "code" }
  );
  if (accountError) throw accountError;

  const { error: channelError } = await supabase.from("marketing_channels").upsert(marketingChannels, {
    onConflict: "id",
  });
  if (channelError) throw channelError;

  const { error: strategyError } = await supabase.from("company_strategy").upsert(commercialStrategy, {
    onConflict: "id",
  });
  if (strategyError) throw strategyError;

  const { error: ceoError } = await supabase.from("ceo_office_items").upsert(
    ceoCadence.map((item) => ({
      id: item.item_type.toLowerCase(),
      ...item,
      status: "ACTIVE",
      metadata: { source: "enterprise_os_seed" },
    })),
    { onConflict: "id" }
  );
  if (ceoError) throw ceoError;

  return getEnterpriseStatus();
}

export async function runOpportunityRadar(source = "MANUAL", request = "", evidence = "") {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new DatabaseNotConfiguredError("Supabase is not configured.");
  // Owner order 6/12/2026 (C-044): no new radar proposals or projects while the company starts empty.
  const { intakeStopped } = await import("./company/intakeFreeze");
  const stop = await intakeStopped("opportunity_radar");
  if (stop.stopped) return { skipped: true, stopped: true, reason: stop.reason || "Stopped by the owner's order.", run: null };
  await seedEnterpriseOperatingSystem();

  if (source === "DAILY_CRON") {
    const existing = await supabase
      .from("opportunity_radar_runs")
      .select("id, created_at")
      .gte("created_at", `${todayIso()}T00:00:00.000Z`)
      .limit(1);
    if (existing.error) throw existing.error;
    if (existing.data?.length) {
      return { skipped: true, reason: "Radar already ran today.", run: existing.data[0] };
    }
  }

  const status = await getEnterpriseStatus();
  const requestText = request.trim() || "Proactive opportunity request from the company opportunity radar.";
  const requestedBudget = Math.max(5000, Math.round(Math.max(status.financials.profit, 10000) * 0.2));
  const pilotMarketingBudget = Math.max(1500, Math.round(requestedBudget * 0.25));
  const isCashPositive = status.financials.profit > 0;
  const candidates = [
    {
      title: "تجربة تجارة مرنة لمنتجات الهدايا والعناية",
      profitability: isCashPositive ? 82 : 58,
      risk: status.intelligence.riskLevel === "HIGH" ? 45 : 22,
      capacity: isCashPositive ? 75 : 55,
      channel: "meta_ads",
    },
    {
      title: "باقة خدمات مدعومة بالذكاء الاصطناعي لفرق التجارة الصغيرة",
      profitability: 74,
      risk: 30,
      capacity: 80,
      channel: "seo_content",
    },
    {
      title: "تحقق عضوي من الطلب قبل أي توسع مدفوع",
      profitability: isCashPositive ? 60 : 72,
      risk: 18,
      capacity: 88,
      channel: "seo_content",
    },
  ].map((candidate) => ({
    ...candidate,
    score: Math.round(candidate.profitability * 0.45 + (100 - candidate.risk) * 0.3 + candidate.capacity * 0.25),
  }));
  const best = candidates.sort((a, b) => b.score - a.score)[0];
  const opportunityWindowDays = best.channel === "seo_content" ? 21 : 14;
  const executionDurationDays = best.channel === "seo_content" ? 30 : 21;
  const operationsBudget = Math.max(1000, Math.round(requestedBudget * 0.2));
  const procurementBudget = Math.max(1000, Math.round(requestedBudget * 0.3));
  const creativeBudget = Math.max(750, Math.round(requestedBudget * 0.15));
  const contingencyBudget = Math.max(0, requestedBudget - pilotMarketingBudget - operationsBudget - procurementBudget - creativeBudget);
  const budgetBreakdown = {
    marketing: pilotMarketingBudget,
    operations: operationsBudget,
    procurement_or_fulfillment: procurementBudget,
    creative_and_technology: creativeBudget,
    contingency: contingencyBudget,
    total: requestedBudget,
  };
  const financeReview = {
    department: "Financial Center / CFO",
    reviewer_role: "CFO",
    budget_available: null,
    allocated_budget: requestedBudget,
    budget_breakdown: budgetBreakdown,
    budget_to_current_profit_ratio: status.financials.profit > 0 ? requestedBudget / status.financials.profit : null,
    expected_roi_percent: null,
    financial_risk: status.intelligence.riskLevel,
    decision: "PENDING_FINANCE_REVIEW",
    basis: "Assumptions for study only. No approved budget.",
    conditions: [
      "Do not spend beyond the allocated pilot budget.",
      "Stop spend if CAC exceeds target by 25%.",
      "Return to CEO if actual spend reaches 70% before clear demand evidence.",
    ],
  };
  const marketingReview = {
    department: "Marketing Center",
    reviewer_role: "Marketing Director",
    channel: best.channel,
    target_audience: "Saudi e-commerce customers interested in practical gifts, care products, and validated offers.",
    offer: "Limited pilot offer designed to validate demand before operational expansion.",
    pilot_budget: pilotMarketingBudget,
    opportunity_window_days: opportunityWindowDays,
    execution_duration_days: executionDurationDays,
    kpis: {
      cac_target: Math.max(35, Math.round(pilotMarketingBudget / 55)),
      roas_target: isCashPositive ? 2 : 1.3,
      conversion_rate_target: isCashPositive ? 0.03 : 0.018,
      first_review_after_hours: 72,
    },
    recommendation: "Run a controlled validation campaign, measure demand, then send evidence back to CEO.",
  };
  const ceoDecision = {
    department: "CEO Office",
    final_decision_owner: "OWNER",
    final_decision: "PENDING_CEO_REVIEW",
    required_reviews: ["Financial Center / CFO", "Marketing Center"],
    decision_rule: "Finance, governance and CEO recommendation precede the owner decision.",
    next_ceo_action: "Review the opportunity package, CFO conditions, and marketing validation plan before recommending a decision.",
    decision_due_date: dateAfterDays(1),
  };
  const opportunity = {
    request: requestText,
    title: best.title,
    opportunity_name: best.title,
    thesis: status.strategy?.investment_thesis || commercialStrategy.investment_thesis,
    budget: requestedBudget,
    allocated_budget: requestedBudget,
    budget_breakdown: budgetBreakdown,
    pilot_marketing_budget: pilotMarketingBudget,
    expected_roi: null,
    risk: status.intelligence.riskLevel,
    opportunity_score: best.score,
    opportunity_window_days: opportunityWindowDays,
    execution_duration_days: executionDurationDays,
    opportunity_window: `${opportunityWindowDays} days to validate demand and timing.`,
    execution_duration: `${executionDurationDays} days to complete pilot execution and produce CEO evidence.`,
    starts_at: todayIso(),
    execution_due_date: dateAfterDays(executionDurationDays),
    commercial_fit:
      "Fits the company direction: AI-assisted commerce, small validated tests, and expansion only after margin/CAC/operations are proven.",
    marketing_tests: [
      "One offer page or sales message",
      "One paid or organic channel test",
      "CAC and conversion check after 72 hours",
      "CEO review after 7 days",
    ],
    financial_gate: "Owner decision required before any commitment",
    finance_review: financeReview,
    marketing_review: marketingReview,
    ceo_decision: ceoDecision,
    decision_path: "Department -> Finance -> Governance -> CEO recommendation -> Owner",
    next_step: "Finance and then governance review the file before the CEO recommends a decision to the owner.",
  };

  // Respect the Chairman: no paid request while the CR is suspended, and no
  // re-raising a rejected idea inside the cooldown without new evidence.
  const { hydrateApprovals, listApprovals } = await import("./approvals");
  const { radarSpendGuard } = await import("./company/radarGuard");
  await hydrateApprovals();
  const crDocs = await supabase.from("gov_documents").select("*").eq("document_type", "COMMERCIAL_REGISTRATION").limit(20);
  const guard = radarSpendGuard({
    approvals: listApprovals(undefined, { includeArchived: true }),
    idea: best.title,
    amountSAR: requestedBudget,
    evidence,
    crDocuments: crDocs.error ? [] : (crDocs.data || []),
  });
  if (!guard.allowed) {
    await logDecision({
      decisionType: "OPPORTUNITY_RADAR_HELD",
      entityType: "opportunity_radar_runs",
      entityId: guard.basedOn || "radar",
      actorRole: "محلل الفرص",
      action: `لم يُرفع طلب صرف ${requestedBudget} ر.س لفكرة «${best.title}»: ${guard.reason}`,
      amount: 0,
      riskLevel: status.intelligence.riskLevel,
      approvalStatus: "NOT_RAISED",
      metadata: { code: guard.code, until: guard.until, basedOn: guard.basedOn, source, idea: best.title, requestedBudget },
    }).catch(() => undefined);
    return { skipped: true, held: true, code: guard.code, reason: guard.reason, until: guard.until, basedOn: guard.basedOn, idea: best.title, requestedBudget };
  }

  // A radar score is an assumption. Route it through the same study, legal and
  // governance checks before creating a pilot, marketing draft or spend request.
  const { readIdeasCritical, submitIdeaCritical, normalizeIdeaTitle } = await import("./company/ideas");
  const { radarStudyReady } = await import("./company/opportunityPolicy");
  const { getTenantId } = await import("./tenant");
  const tenant = getTenantId();
  const key = "radar:" + normalizeIdeaTitle(best.title);
  const existing = (await readIdeasCritical(tenant)).find(i => i.aggregate?.generationKey === key || normalizeIdeaTitle(i.title) === normalizeIdeaTitle(best.title));
  if (!existing || existing.aggregate?.generationKey !== key || !radarStudyReady(existing, best.title)) {
    const { createHash } = await import("node:crypto");
    const idea = existing || await submitIdeaCritical({
      id: "idea-radar-" + createHash("sha256").update(tenant + "/" + key).digest("hex").slice(0,32),
      title: best.title, hypothesis: requestText + " · تقدير أولي للمراجعة فقط " + requestedBudget + " ر.س",
      source:"TEAM", proposedBy:"rased", generationKey:key, budgetSAR:0, horizonDays:executionDurationDays,
      study:{ kind:"COMMERCIAL", demandEvidence:evidence.slice(0,3000) },
    },tenant,"rased");
    return { skipped:true, held:true, code:"STUDY_REQUIRED", ideaId:idea.id, run:null,
      reason:"لم يُفتح طلب صرف. يلزم اعتماد دراسة مستقلة بعد الفحص النظامي والحوكمة. لا تُفتح الملفات المغلقة تلقائياً." };
  }
  const reviewedOpportunity = { ...opportunity, studyIdeaId:existing.id, scoreBasis:"افتراض", budgetBasis:"تقدير" };
  const { data: run, error: runError } = await supabase
    .from("opportunity_radar_runs")
    .insert({
      source,
      status: "PENDING_CEO_REVIEW",
      signal_summary: `${best.title}: allocated budget ${requestedBudget} SAR, opportunity window ${opportunityWindowDays} days, execution ${executionDurationDays} days. Awaiting CEO after CFO and Marketing review.`,
      recommended_opportunity: reviewedOpportunity,
      request_text: requestText,
      allocated_budget: requestedBudget,
      opportunity_window_days: opportunityWindowDays,
      execution_duration_days: executionDurationDays,
      finance_review: financeReview,
      marketing_review: marketingReview,
      ceo_decision: ceoDecision,
      cfo_required: true,
      ceo_required: true,
    })
    .select()
    .single();
  if (runError) throw runError;

  const scoreRows = candidates.map((candidate) => ({
    radar_run_id: run.id,
    opportunity_title: candidate.title,
    profitability_score: candidate.profitability,
    risk_score: candidate.risk,
    capacity_score: candidate.capacity,
    total_score: candidate.score,
    recommendation:
      candidate.title === best.title
        ? "Recommended for the next pilot cycle."
        : "Keep in watchlist until better margin or capacity signal appears.",
    metadata: { channel: candidate.channel, source },
  }));
  const { error: scoreError } = await supabase.from("opportunity_scores").insert(scoreRows);
  if (scoreError) throw scoreError;

  const { data: campaign, error: campaignError } = await supabase
    .from("marketing_campaigns")
    .insert({
      name: `${opportunity.title} - Radar draft`,
      product_name: opportunity.title,
      target_audience: marketingReview.target_audience,
      offer: marketingReview.offer,
      channel_id: best.channel,
      budget: pilotMarketingBudget,
      status: "PENDING_GOVERNANCE",
      cost_center_id: "cc-radar",
      kpis: {
        cac_target: Math.max(35, Math.round(pilotMarketingBudget / 55)),
        roas_target: isCashPositive ? 2 : 1.3,
        conversion_rate_target: isCashPositive ? 0.03 : 0.018,
        opportunity_window_days: opportunityWindowDays,
        execution_duration_days: executionDurationDays,
        test_duration_days: Math.min(7, opportunityWindowDays),
        stop_loss: "Pause if CAC exceeds target by 25% or ROAS stays below target after 72 hours.",
      },
    })
    .select()
    .single();
  if (campaignError) throw campaignError;

  const governance = await evaluateGovernedAction({
    title: `تجربة رادار الفرص: ${opportunity.title}`,
    entityType: "opportunity_radar_runs",
    entityId: run.id,
    amount: requestedBudget,
    riskLevel: status.intelligence.riskLevel,
    actorRole: "محلل الفرص",
    metadata: { actionKind: "OPPORTUNITY_RADAR_PILOT", campaignId: campaign.id, opportunity: reviewedOpportunity, studyIdeaId:existing.id },
  });
  // Every radar request belongs to a project: a proposal record that follows the decision.
  let projectId: string | null = null;
  {
    const { ensureRadarProject } = await import("./company/radarProject");
    const ensured = await ensureRadarProject({
      runId: run.id,
      title: opportunity.title,
      amountSAR: requestedBudget,
      request: `${opportunity.next_step} الميزانية المطلوبة ${requestedBudget} ر.س.`,
      approvalStatus: governance.allowedToExecute ? "APPROVED" : "PENDING",
      riskLevel: status.intelligence.riskLevel,
    }).catch(() => null);
    projectId = ensured?.projectId || null;
    if (projectId && governance.approval) {
      const { writeApprovalCritical } = await import("./approvals");
      await writeApprovalCritical({ ...governance.approval, metadata: { ...(governance.approval.metadata || {}), projectId } }).catch(() => undefined);
    }
  }
  const campaignStatus = governance.allowedToExecute ? "RADAR_DRAFT" : "PENDING_APPROVAL";
  const { error: campaignStatusError } = await supabase
    .from("marketing_campaigns")
    .update({ status: campaignStatus })
    .eq("id", campaign.id);
  if (campaignStatusError) throw campaignStatusError;
  const { error: runStatusError } = await supabase
    .from("opportunity_radar_runs")
    .update({ status: governance.allowedToExecute ? "APPROVED_FOR_PILOT" : "PENDING_CEO_REVIEW" })
    .eq("id", run.id);
  if (runStatusError) throw runStatusError;

  const { error: ceoError } = await supabase.from("ceo_office_items").insert({
    id: newId("ceo-item"),
    item_type: "OPPORTUNITY_REVIEW",
    title: opportunity.title,
    owner_role: "CEO Office",
    status: "PENDING",
    priority: status.intelligence.riskLevel === "HIGH" ? "URGENT" : "HIGH",
    due_at: new Date(Date.now() + 86400000).toISOString(),
    notes: `${opportunity.next_step} Budget: ${requestedBudget} SAR. Window: ${opportunityWindowDays} days. Execution: ${executionDurationDays} days.`,
    metadata: { radar_run_id: run.id, campaign_id: campaign.id, project_id: projectId, governance, opportunity, financeReview, marketingReview, ceoDecision },
  });
  if (ceoError) throw ceoError;

  const { error: actionError } = await supabase.from("business_actions").insert({
    action_type: "PROACTIVE_OPPORTUNITY_REVIEW",
    title: "Review proactive opportunity radar proposal",
    description: `${opportunity.next_step} Owner decision required after finance, governance and CEO recommendation.`,
    status: governance.allowedToExecute ? "QUEUED" : "WAITING_APPROVAL",
    execution_mode: "INTERNAL",
    provider: "CEO Office + CFO + Marketing",
    requires_approval: governance.requiresApproval,
    approval_status: governance.approvalStatus,
    payload: { radar_run_id: run.id, campaign_id: campaign.id, governance, opportunity, financeReview, marketingReview, ceoDecision },
  });
  if (actionError) throw actionError;

  await logDecision({
    decisionType: "OPPORTUNITY_RADAR_CREATED",
    entityType: "marketing_campaigns",
    entityId: campaign.id,
    actorRole: "محلل الفرص",
    action: `Created radar-linked campaign draft for ${opportunity.title}`,
    amount: pilotMarketingBudget,
    riskLevel: status.intelligence.riskLevel,
    approvalStatus: governance.approvalStatus,
    metadata: { radar_run_id: run.id, campaign_id: campaign.id, opportunity, financeReview, marketingReview, ceoDecision },
  });

  return { skipped: false, run, campaign, projectId, governance, candidates, opportunity, financeReview, marketingReview, ceoDecision };
}
