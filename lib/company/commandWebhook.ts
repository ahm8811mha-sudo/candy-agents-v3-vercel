import { createHmac } from "node:crypto";

export const ORVANTA_WEBHOOK_SIGNATURE_HEADER = "x-orvanta-webhook-signature";

export type CommandCreatedWebhookPayload = {
  event: "chairman.command.created";
  commandId: string;
  owner: string;
  collaborators: string[];
  createdAt: string;
};

export type ProjectStudyApprovedWebhookPayload = {
  event: "project.study.approved";
  projectId: string;
  projectName: string;
  approvedBy: string;
  approvedAt: string;
};

export type ProjectRevisionRequestedWebhookPayload = {
  event: "project.revision.requested";
  projectId: string;
  projectName: string;
  revisionId: string;
  targetAgentId: string;
  copyAgentId: "diwan";
  instruction: string;
  createdAt: string;
};

export type OrvantaWebhookPayload =
  | CommandCreatedWebhookPayload
  | ProjectStudyApprovedWebhookPayload
  | ProjectRevisionRequestedWebhookPayload;

export type CommandWebhookResult =
  | { sent: true; status: number }
  | { sent: false; reason: "not_configured" | "http_error" | "network_error"; status?: number };

export type WebhookDispatchOptions = {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  timestampSeconds?: number;
};

/**
 * Stripe-style HMAC-SHA256 signature:
 *   t=<unix_seconds>,v1=<hex HMAC-SHA256 of "${t}.${rawBody}">
 */
export function signCommandWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSeconds = Math.floor(Date.now() / 1000),
): string {
  const t = Math.floor(timestampSeconds);
  const v1 = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

/**
 * Generic best-effort signed webhook dispatcher for Orvanta real-time events
 * (chairman commands, project study approvals, directed revision requests).
 * Gracefully no-ops when env vars are absent and never throws.
 */
export async function dispatchOrvantaWebhookEvent(
  payload: OrvantaWebhookPayload,
  options: WebhookDispatchOptions = {},
): Promise<CommandWebhookResult> {
  const env = options.env ?? process.env;
  const url = (env.ORVANTA_COMMAND_WEBHOOK_URL || "").trim();
  const secret = (env.ORVANTA_COMMAND_WEBHOOK_SECRET || "").trim();

  if (!url || !secret) {
    return { sent: false, reason: "not_configured" };
  }

  const rawBody = JSON.stringify(payload);
  const signature = signCommandWebhookPayload(rawBody, secret, options.timestampSeconds);
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 4000;

  try {
    const res = await fetchFn(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [ORVANTA_WEBHOOK_SIGNATURE_HEADER]: signature,
      },
      body: rawBody,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.warn(`[commandWebhook] webhook responded with HTTP ${res.status} for event ${payload.event}`);
      return { sent: false, reason: "http_error", status: res.status };
    }
    return { sent: true, status: res.status };
  } catch (error) {
    const msg = error instanceof Error ? error.message : "unknown_error";
    console.warn(`[commandWebhook] webhook dispatch failed for event ${payload.event}: ${msg}`);
    return { sent: false, reason: "network_error" };
  }
}

/**
 * Best-effort instant webhook trigger when a Chairman command is created.
 */
export async function dispatchCommandCreatedWebhook(
  input: {
    commandId: string;
    owner: string;
    collaborators: string[];
    createdAt: string;
  },
  options: WebhookDispatchOptions = {},
): Promise<CommandWebhookResult> {
  return dispatchOrvantaWebhookEvent(
    {
      event: "chairman.command.created",
      commandId: input.commandId,
      owner: input.owner,
      collaborators: Array.isArray(input.collaborators) ? input.collaborators : [],
      createdAt: input.createdAt,
    },
    options,
  );
}

/**
 * Instant signed webhook when the Owner approves a project study to enter execution.
 */
export async function dispatchProjectStudyApprovedWebhook(
  input: {
    projectId: string;
    projectName: string;
    approvedBy: string;
    approvedAt: string;
  },
  options: WebhookDispatchOptions = {},
): Promise<CommandWebhookResult> {
  return dispatchOrvantaWebhookEvent(
    {
      event: "project.study.approved",
      ...input,
    },
    options,
  );
}

/**
 * Instant signed webhook when the Owner requests a directed revision from an employee
 * (automatically cc'ing Rayyan / diwan).
 */
export async function dispatchProjectRevisionRequestedWebhook(
  input: {
    projectId: string;
    projectName: string;
    revisionId: string;
    targetAgentId: string;
    instruction: string;
    createdAt: string;
  },
  options: WebhookDispatchOptions = {},
): Promise<CommandWebhookResult> {
  return dispatchOrvantaWebhookEvent(
    {
      event: "project.revision.requested",
      copyAgentId: "diwan",
      ...input,
    },
    options,
  );
}
