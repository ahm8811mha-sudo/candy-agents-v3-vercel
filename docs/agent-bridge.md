# Agent bridge and Chairman digest

Outside assistants (one Grok Bot per employee) act as that employee on live data. The site stays the only place for commands and approvals. These routes do not send email, WhatsApp, or any webhook. The outbox is unchanged.

Production is behind Vercel Deployment Protection. Callers also send `x-vercel-protection-bypass`. This repository does not set that value.

## Environment variables

Set these in Vercel. Do not commit them.

| Name | Who it admits |
|---|---|
| `AGENT_BRIDGE_KEY` | Every `/api/bridge/agents` route, `GET /api/bridge/commands`, and the Chairman digest |
| `AGENT_BRIDGE_KEY_SARA` (optional, one per employee, upper case id) | Only that employee's routes. Not the command poll, not the digest, and not another employee |
| `CHAIRMAN_DIGEST_KEY` (optional) | `GET /api/bridge/chairman/digest` only |

Header names: `x-agent-bridge-key` and `x-chairman-digest-key`. A wrong key is rejected. The owner cookie alone is not enough for these routes.

## Roster

`GET /api/bridge/agents`

```json
{ "ok": true, "agents": [{ "id": "sara", "name": "سارة", "title": "مديرة المبيعات وعلاقات العملاء", "spendApproval": "none" }] }
```

A per-agent key returns only that agent. The owner is not a bridge employee and cannot approve spend from here.

## Workspace and inbox

`GET /api/bridge/agents/sara/workspace`

`GET /api/bridge/agents/sara/inbox`

Both return that employee's open commands, the spend requests waiting on her, and her bridge messages. The workspace also returns a short summary of tasks and commitments when the database is available.

## Messages

`POST /api/bridge/agents/sara/messages`

```json
{ "direction": "note", "body": "تم تحديث عرض السعر الداخلي.", "author": "sara" }
```

`direction` is `inbound`, `outbound`, or `note`. The message is stored for that employee and listed by `GET` on the same path.

## Actions

`POST /api/bridge/agents/abdulrahman/actions`

Move a command or a spend request as that employee. `owner_decision` is always refused.

```json
{
  "kind": "spend",
  "approvalId": "apr-example",
  "action": "finance_review",
  "result": "مشروط",
  "note": "السيولة تكفي إذا تأخر الشراء أسبوعاً واحداً."
}
```

```json
{
  "kind": "command",
  "commandId": "cmd-example",
  "action": "progress",
  "note": "أُنجزت خطوة التجهيز الداخلي."
}
```

Spend order: department, then Abdulrahman (`موافق` / `مشروط` / `غير موافق`), then Hares (`سليم` / `مشروط` / `موقوف`), then Sultan's recommendation (`موافقة` / `رفض` / `تعديل`), then the Chairman in the site. `موقوف` stops the request. No employee can approve an amount above 0 SAR.

## Commands inside the site

`POST /api/commands` with the owner session:

```json
{ "command": "جهزي عرض سعر للعميل الحالي بدون إرسال", "assignee": "automatic" }
```

`assignee` is optional. Omit it, or send `automatic`, and the text is routed by name first (`خالد: …`, `يا سارة …`, or `@sara`) and then by subject. A real employee id such as `khalid` overrides the text. `owner` is not an assignee.

The Chairman writes the order at the top of مكتبي, and again on `/commands`. The form has the text, an employee menu that defaults to تلقائي, a priority, and one submit button. After it is saved, the page names the employee and links to that command’s card. `/commands` lists every command from `GET /api/commands` and refreshes itself. Both pages require the owner session. The same `POST` body is sent.

Each command is written to `chairman_commands`. A later read on another instance loads that row, so `GET /api/commands` and `/api/bridge/agents/{id}/inbox` see it. If the table is missing, the command stays in the current process only.

`GET /api/commands` and the inbox page show the owner, the current step, blockers, and the result. Money goes through the spend chain. External sends stay blocked until the Chairman approves them. Rayyan tracks each command until it closes with evidence.

## Open-command poll

`GET /api/bridge/commands?since=2026-10-26T00:00:00.000Z`

Authorized only by `AGENT_BRIDGE_KEY`. One dispatcher can poll this instead of every employee inbox. The response lists open commands whose `updatedAt` or `createdAt` is at or after `since`:

```json
{ "ok": true, "since": "2026-10-26T00:00:00.000Z", "commands": [{ "id": "cmd-example", "subject": "خالد: جهّز مقارنة موردين", "status": "IN_PROGRESS", "ownerAgentId": "khalid", "updatedAt": "2026-10-26T08:00:00.000Z" }] }
```

Closed commands are left out by default (the same as `status=open`). Add `status=all` (or `includeClosed=1`) to also list commands closed at or after `since`, or `status=closed` for only those closed commands. Closed rows add `currentStep`, `createdAt`, `closedAt` and `resultReport`. The default response shape is unchanged.

`progress`, `note`, `evidence`, `close` and `block` actions are idempotent: the same employee sending the same action, step, note and evidence within two minutes gets the command back unchanged, with no new history entry. Repeats already in a command's visible history are collapsed on read; the append-only work-events log keeps every call.

A missing or unparseable `since` is 400. The call does not write, does not approve spend, and does not send anything outside the company.

## Chairman digest

`GET /api/bridge/chairman/digest?since=2026-10-26T00:00:00.000Z`

Authorized by `AGENT_BRIDGE_KEY` or `CHAIRMAN_DIGEST_KEY`. The response is compact JSON:

- `memos`: every completed spend memo waiting for the Chairman now (`id`, `subject`, `amountSAR`, `sultanRecommendation`, `approvePath`). This list is not filtered by `since`, so a poll window cannot skip one.
- `commands`: closed, blocked, awaiting the Chairman, in the spend chain, or overdue, when `updatedAt` or the due time is at or after `since`.
- `alerts`: a governance stop (`موقوف`) or a command blocker that names governance or risk.

The call does not write. It does not include secrets.

`approvePath` is `/inbox?decision=<id>`.

## Existing pending decisions

Pending and deferred items with an amount above 0 and no review chain are read as waiting on Abdulrahman's finance review and flagged `needs chain review`. They are not deleted, not auto-approved, and not shown to the Chairman as ready. The migration writes that flag onto `company_approvals.metadata.spendChain` for rows that are still pending or deferred. Non-financial pending decisions stay as they are. Already approved or rejected rows are not rewritten.

## November 2026 additions (backward compatible)

- Messages accept `commandId`; a linked message is stored in `agent_bridge_messages` and recorded on the command (`note`, or `progress` with `advance: true`). `GET .../messages?commandId=` filters.
- Command actions add `note` and `assign` (Rayyan or Sultan only, with `assignee`).
- Spend actions add `resubmit_department` for an item returned to the department; stops carry `reasonCode` (`duplicate`, `missing_numbers`, `no_budget`, `authority`, `legal`, `risk`, `other`).
- The Chairman digest adds `decisionCards` (at most 7), `overdue` (every overdue command, always) and `desk`; alerts are grouped with `count`. Existing fields are unchanged.
- Decisions are never taken through the bridge. `POST /api/commands` with `action: "decide"` needs the owner session and rejects system keys.

## Project steps (since PR "project steps flow")

- `GET /api/bridge/agents/{id}/steps`: the project steps this employee owns and can work on now (also listed as `projectSteps` in `workspace` and `inbox`).
- `POST /api/bridge/agents/{id}/steps` `{ "action": "deliver" | "progress", "taskId", "output", "sources": [] }`: hand in the deliverable. Internal steps close at 100%; real-world steps stop at REVIEW (60%) until the Chairman confirms with proof. Spend steps (`WAITING_FUNDING`) refuse delivery until the Chairman decides.
- Master key only: `GET /api/bridge/projects[?projectId=&outputs=1]` (every project, its steps, stuck and overdue counts); `POST /api/bridge/projects` with `{ "action": "sweep" }`, `{ "action": "reactivate", "projectId" }` or `{ "action": "spend_step", "projectId", "title", "detail", "amountSAR", "preparingAgentId" }`.
- Master key: `{ "action": "add_step", "projectId", "title", "agentId", "dueDate?": "YYYY-MM-DD", "description?", "executionKind?": "INTERNAL"|"REAL_WORLD", "priority?" }` adds a no-spend step owned by that employee (status TODO, never merged as a duplicate, owner notified in their bridge messages). Same title in the same project re-routes the existing step instead of duplicating. `{ "action": "update_step", "taskId", "agentId?", "executionKind?", "dueDate?" }` re-routes or reschedules a step.
- `sultan` and `diwan` (Rayyan) also get `teamSteps` in `inbox` and `workspace`: every project's open steps with owner, status and due date.
- Rules: a step that spends nothing never waits for approval and is routed to its owner; only spend steps go through department → Abdulrahman → Hares → Sultan → Chairman. Overdue steps are escalated to Sultan once a day. The Chairman digest carries `projectSteps` totals.

## Stuck spend requests (24 Nov 2026)

Incident: a 5,000 SAR opportunity-radar request waited 28 days for a department memo. Its holder was the vague «القسم المعني», so no employee queue showed it.

- Every in-chain request now has a named holder: the preparing employee, else the pipeline owner (Rased for opportunity and idea requests, otherwise Sultan). `GET /api/bridge/agents/{id}/inbox` lists it under that employee.
- Each stage may hold a request 48 hours. After that it is overdue: the office alerts counter and the holder's «متأخر» counter list it, and its card says how long it has waited.
- `GET /api/bridge/chairman/digest` adds `spendInChain`: every request still in the chain (not filtered by `since`) with `holder`, `stage`, `since`, `overdue`, `overdueHours` and the `actionPath` to act on it. A dispatcher must process this list, not only commands.
- The daily desk cron escalates an overdue request at most once a day: a bridge note to the holder and to Sultan, and from the second escalation to Rayyan. The escalation is recorded on `spendChain.escalation`; every move records `spendChain.stageEnteredAt`. Nothing is approved, sent outside, or spent.
- `/spend/{id}` is the full file. When the chain is complete (or a reviewer stopped it), the Chairman approves, rejects with a reason, returns with a note, or defers a week from the file itself.

## Spend queue for the dispatcher routine (25 Nov 2026)

`GET /api/bridge/chairman/digest?view=spend` (header `x-chairman-digest-key` or the master `x-agent-bridge-key`; no `since` needed) returns:

- `counts: { open, stuck }`, `slaHours` (48)
- `stuckSpend[]`: late requests first: idle in a reviewer's stage past 48h, or waiting on the Chairman more than 48h
- `spendQueue[]`: every open spend request

Each item has `id, subject, amountSAR, stage, holder, holderName, createdAt, ageHours, stageSince, stageAgeHours, stuck, overdueHours, returned, escalations, lastEscalatedAt, projectId, fileHref, actionPath`. For every `stuckSpend` item the routine nudges `holder` through `actionPath` (null when the holder is the Chairman: never decide for him). The full digest also carries `spendQueue` and `stuckSpend`.

## Opportunity radar respects the Chairman (25 Nov 2026)

- While the CR is suspended (a rejection that says so, or a COMMERCIAL_REGISTRATION document in SUSPENDED/EXPIRED/CANCELLED, until an ACTIVE CR document is newer) the radar raises no paid request.
- After a rejection of the same idea it waits 30 days; `POST /api/enterprise-os {action:"radar", request, evidence}` with real new evidence (30+ chars) may resubmit inside the window (not while the CR is suspended).
- A held run writes an `OPPORTUNITY_RADAR_HELD` audit row and returns `{ skipped: true, held: true, code, reason, until }`.
- Every radar request is linked to its own project (status `PROPOSED`, then `ACTIVE` or `REJECTED` with the decision). Backfill: `POST /api/bridge/projects {"action":"link_radar_projects"}` (master key, idempotent).


### Step submit and approval (29/11/2026)
- `POST /api/bridge/agents/<agent>/steps {action: "deliver"|"submit", taskId, output, sources[]}`: the step moves to **REVIEW** (internal 90%, real-world 60%). `status`/`progress` sent by the employee are never applied; the response always says so: `requested`, `applied`, `statusUnchangedAsRequested`, `ignored[]`, `message` (unknown fields are listed in `ignored` too). Sultan is notified that a step waits for approval.
- `POST /api/bridge/agents/<sultan|lead>/steps {action: "approve"|"reject", taskId, note}`: Sultan (always) or the project's lead (`projects.lead_agent` / `metadata.leadAgent`) approves → **DONE 100%** (`approvedBy`, `approvedAt`, `approvalNote`, `reviews[]`), or rejects → **IN_PROGRESS** with the note. No self-approval except Sultan. A REAL_WORLD step is not closed: the lead approval is recorded (`leadApprovedBy`) and it stays REVIEW 60% until the Chairman confirms with proof (database guard). Every decision writes a work event (`step_approve` / `step_reject`) and notifies the owner.
- `POST /api/bridge/projects {action: "correct_step", taskId, actor, revokeApprovalBy?, revokeNote?, hold?: {by, note}, release?: {by, note}}` (master): revokes an approval recorded in error (kept in `reviews[]` with `revokedAt/revokedBy/revokeNote`, listed in `corrections[]`), holds a step ON_HOLD by decision (`heldBy/holdNote`), or releases it to its previous status. Work event `step_correct`; owner notified. Held steps are never escalated as overdue and cannot be handed in until released.

### Owner-execution policy (5/12/2026)

The responsible employee executes a real-world step and closes it with evidence. The Chairman is needed only for three categories, stored as `metadata.requiresChairman`: `spend` (the spend chain, unchanged), `external_send` (an email/message/contact on his behalf) and `legal_signature` (a signature or government filing). The category is explicit when set (`"none"` = no category), otherwise derived from the step (spend flags, then title/description).

- `POST /api/bridge/agents/<agent>/steps` (the step's owner; the master key may act for them):

  ```json
  {
    "action": "complete",
    "taskId": "<task id>",
    "evidence": {
      "summary": "what was actually done (20+ chars)",
      "doneOn": "YYYY-MM-DD",
      "links": ["https://…"],
      "files": ["/workspace/… or an attached file name"],
      "notes": "optional"
    }
  }
  ```

  `summary`, `doneOn` (not in the future) and at least one of `links`/`files`/`notes` (10+ chars) are required; an empty DONE is refused (here and by the database trigger `20261205000100_owner_execution_policy.sql`). Outside the Chairman's categories the step becomes **DONE 100%** at once (`executedBy`, `evidenceNote`, `evidenceDoneOn`, `reviewPending: true`) and Sultan is notified to review it after the fact. In a category the step becomes **REVIEW 60%** with `awaitingChairman: <category>` and appears in the office «يحتاج إجراء منك» for that act only; the Chairman closes it with his confirmation and proof. The response returns `result.ignored[]` (unknown fields, `evidence.*` extras, and any `status`/`progress`, which are never applied) and `howToComplete` (this payload). `GET …/steps` also returns `howToComplete`.
- Review after the fact: Sultan or the project lead, `{ "action": "approve" | "reject", "taskId", "note" }`. `approve` on a DONE step records `reviewedBy`; `reject` reopens it to IN_PROGRESS with the note and clears the evidence fields, so it needs fresh evidence to close again.
- `POST /api/bridge/projects {"action":"update_step","taskId","requiresChairman":"spend"|"external_send"|"legal_signature"|"none"}` (master) corrects a step's category.
- `POST /api/bridge/projects {"action":"owner_execution_policy","apply":true}` (master, idempotent; without `apply` a dry run): steps that waited on the Chairman's proof under the old rule go back to their owners (OPEN/IN_PROGRESS, progress capped at 50, due date +3 days, note «التنفيذ على المسؤول — سياسة 5/12»); a category step stays with the Chairman only if its owner already prepared the deliverable. ON_HOLD, WAITING_FUNDING and closed steps are untouched; nothing is marked DONE.
- The sweep's overdue escalation now pushes the step's owner as well as Sultan, once a day, with the `complete` payload.

### Step detail, progress notes, Riyadh dates and event-based due dates (5/12/2026)

- **Dates are Riyadh days.** Every "today", computed due date, `doneOn`/`receivedOn` check and date in a message uses Asia/Riyadh (`lib/company/riyadhTime.ts`). Messages quote the stored due date.
- **Progress note** (`POST /api/bridge/agents/<agent>/steps`):

  ```json
  { "action": "progress", "taskId": "<task id>", "progress": 70, "evidence": { "summary": "what moved (10+ chars)", "links": ["https://…"] } }
  ```

  The note may come in `output` (40+ chars also saves it as the draft deliverable), `evidence.summary`, `evidence.notes` or `note`. `progress` is applied within 0–95; a TODO step moves to IN_PROGRESS; the step is never closed here (DONE only via `complete`). A `status`, an out-of-range `progress`, a progress on a step waiting on the Chairman, and unknown fields come back in `result.ignored[]` with `statusUnchangedAsRequested`.
- **Stored evidence in reads:** `evidence` on every step view (bridge and `/api/projects`) projects the stored evidence, including a step prepared for the Chairman (`closedStep: false`).
- **Step detail (master):** `GET /api/bridge/projects?projectId=<id>&detail=1` returns the project row (request, source, dates, metadata) and each step's description and metadata. Step views also carry `description`, `acceptanceCriteria[]`, `dueRule`, `chairmanActs[]`, `lastProgressNote`, `preparedMessage`.
- **Master `update_step`** also takes `description`, `acceptanceCriteria[]`, `chairmanActs[]` (e.g. `["spend","external_send","legal_signature"]`) and `dueRule` `{ text, workingDaysAfterReply?, stage?: "awaiting_send_approval"|"awaiting_reply"|"pending_decision", decisionNote? }` (sets the stored due date to null; `null` removes the rule; `dueDate` and `dueRule` are exclusive).
- **Event-based due date:** with `requiresChairman: "external_send"` the owner's `complete` records the prepared message (`evidence.notes`, else `summary`) and the step waits in the Chairman's «يحتاج إجراء منك» with the message. He approves from his own session (`POST /api/projects/steps/approve-send`, never an agent key); the rule moves to `awaiting_reply` and the stuck queue shows the wait with its age (owner reminded daily from day 3, Sultan from day 7). The owner then records the reply:

  ```json
  { "action": "external_reply", "taskId": "<task id>", "receivedOn": "YYYY-MM-DD", "summary": "the reply in short", "links": ["…"] }
  ```

  and the due date becomes the reply date + N working days (Sunday–Thursday). `pending_decision` records the rule while a company decision blocks the first event; the stuck queue shows it.

## Owner order 5/12/2026: cancellation and fresh start

- `POST /api/bridge/projects {"action":"owner_cancel_all","apply":false}` (master key) lists what the order covers (projects #1–#7 with their open steps, queued agent work, pending ideas and spend requests). With `"apply":true` it cancels them (status CANCELLED, approved budget 0, the note «ملغى بأمر المالك 5/12/2026 — بداية جديدة»), records the decision and sets the company start date. Idempotent; deletes nothing.
- `GET /api/bridge/chairman/digest?view=decisions` (digest or master key) returns `ownerDecisions` (verbatim text, date, source, who relayed it) and `companyStartDate`. The default digest and `?view=office` carry the same two fields.
- A cancelled project or step is a read-only archive: it leaves escalation, the sweep, nudges, needs-action and every KPI; the database refuses to reopen it.
- `GET /api/bridge/projects?projectId=…&detail=1` shows `status`, `approved_budget`, `cancel_note`, `cancelled_at`, `cancel_decision_id` for a project.

## Owner decision gate for budgets and ideas (C-038, 6/12/2026)

- A project holds an approved budget above zero only against a **recorded owner decision**: a row in `company_owner_decisions` (the record `od-2026-12-05-fresh-start` introduced) with `decided_by = ahmad`, `effects.kind` `PROJECT_BUDGET_APPROVAL` or `IDEA_BUDGET_APPROVAL`, covering the amount, naming the project (or the idea it came from). The site writes it, in his name, when his OWNER session approves on the decision desk (`POST /api/approvals/decisions`), before the budget is written. The database refuses the budget otherwise (`PROJECT_BUDGET_APPROVAL_REQUIRED`, migration `20261206000300_owner_decision_budget_gate.sql`). No bridge route can write such a decision.
- `GET /api/bridge/projects` shows, for every project: `budget{state,requestedSAR,approvedSAR,backed,label}` and `decision{id,decidedBy,decidedAt,amountSAR,chairman,source}` (null when there is none). An approved budget with no decision reads `state: "UNBACKED"`, `approvedSAR: 0`. `approvedBudgetSAR` is the effective figure; `storedApprovedBudgetSAR` is the raw column.
- `GET /api/bridge/projects?projectId=<id>&trace=1` (master key, read-only): the project row, its steps, and every record that mentions it across the approval, decision, audit, event, spend and ledger tables; unreadable tables are listed with their error, empty tables by name with the rows scanned.
- Every change of `approval_status` or `approved_budget` on a project writes an append-only work event (`action: project_budget_change`, from, to, owner decision id).
- The approval gate is computed on the highest budget the record carries (request text or planner default); `AUTO` only ever means zero. A default budget the planner adds is a proposal in the approval record, not the project's budget.
- Only an OWNER session approves an amount above zero (not ADMIN or CEO), and `decided_by` is the session name, never a name the caller sends.
- A new project whose request or name equals a live project is refused (`DUPLICATE_PROJECT`); a cancelled project does not block a fresh start.
- The opportunity radar's proposal project carries budget 0 (the amount stays on its spend request, which only the Chairman decides).

## Owner order 6/12/2026: close everything, a new company (C-044)

Order (Ahmad, by voice to Sultan, 6/12 11:50–11:51 Riyadh): «قفل لي كل المعاملات اللي موجودة في النظام، أي اعتماد مالي أو أي شي مالي قفله، اعتبرها شركة جديدة بدون أي شي». Reference `order-2026-12-06-close-all`; note «مغلق بأمر المالك 6/12/2026 — شركة جديدة». Nothing is deleted.

- `POST /api/bridge/projects {"action":"owner_close_all","apply":false,"relayedBy":"sultan"}` (master key) lists, per table, every open row the order closes; `"apply":true` closes them: financial rows (`financial_transactions` and the other money tables) to CANCELLED/VOID, approval requests archived (`company_approvals`) or REJECTED (legacy `approvals`), chairman commands CLOSED, CEO office items, ideas, projects (#25 included; approved budget 0), steps, queued actions, workflows, plans, work orders, retry jobs and the analysis records closed. The previous status stays in `metadata.ownerClose` / `metadata.correctedFrom` and in `audit_log` (`aud-close0612-<table>-<id>`, action `OWNER_CLOSE_ALL_2026_12_06`). Idempotent. The 13 policies, meetings, government documents, the posted ledger and inventory are not touched.
- `GET /api/bridge/chairman/digest?view=closure` (digest or master key, read-only) is the proof: `checks` (approved financial total 0, projects' approved budget 0, approved spend requests 0, no open financial rows / approval requests / inbox items / ideas-projects-jobs, policies = 13, the approver rule on every status table, no APPROVED row without an approver, intake frozen), `totals`, per-table `tables[]` (open count and statuses), `policies`, `approverRule`, `approvedWithoutApprover`, `legacyApprovedExempt` (APPROVED rows with no approver that carry an explicit archive / close / LEGACY label, or sit in an append-only audit-history table such as `decision_audit_log`, listed one by one; never rewritten) and `applied` (the counts recorded when the order was applied). `ok` is true only when every check passes.
- **Approved needs an approver (database):** migration `20261206000900_approved_requires_recorded_approver.sql` installed the rule; `20261206001200_approver_rule_fires_first_and_strict.sql` renamed the trigger to `00_orvanta_require_recorded_approver` so it fires FIRST among the row triggers of every public table with a `status` / `approval_status` / `decision_status` column (the refusal on every table is therefore `APPROVAL_APPROVER_REQUIRED`, not another guard's code). A row cannot be inserted as APPROVED, or moved to APPROVED, unless `approved_by`, `decided_by`, `approver_id`, `reviewed_by` or `owner_decision_id` holds a real identifier: not blank, not one character or punctuation, not a placeholder (`system`, `unknown`, `n/a`, `none`, `auto`, `agent`, `bot`, `pending`, the unverified-user label ...), and an `owner_decision_id` must name an existing owner decision (`public.orvanta_is_recorded_approver`). Re-saving a row that is already APPROVED (an archive mark, an edit) is not a new approval. Tables added later: `select public.orvanta_install_approver_rule();`. Suite: `supabase/tests/c044_approved_requires_approver_regression.sql` tries a bare APPROVED insert on every covered table, requires the exact code per table, compares row counts of every covered table before/after in the same transaction, and the release runner compares them again after the ROLLBACK and logs the raw output.
- **Execution approvals write the approver (database):** `orvanta_decide_execution_bundle(..., p_owner_decision_id)` (migration `20261206001300`) takes the approver from a verified owner decision made for that approval (`orvanta_verified_owner_decision`: attested, allow-listed, same tenant, `effects.approvalId` = the approval) and writes it to `company_approvals.decided_by`, `projects.approved_by` and `business_actions.approved_by`. An amount above zero without a verified decision is refused (`OWNER_DECISION_REQUIRED`); a decision that does not verify is refused (`OWNER_DECISION_NOT_VERIFIED`). Proof: `supabase/tests/execution_bundle.sql` **Later release (Hares, 13/12/2026), migration `20261206001600_no_spend_approval_requires_owner_decision.sql`:** a no-spend execution approval now needs the verified owner decision id too; approving without one is refused (`OWNER_DECISION_REQUIRED`) whatever the amount, and the decision desk answers 403 `OWNER_DECISION_REQUIRED` when the approval would carry no verified owner decision (no authenticated owner session, or a signer who is not the owner). A rejection needs none, and re-sending a decision already taken stays idempotent. The execution-transaction-smoke suite proves the no-spend cases inside its rolled-back transaction. (the `execution-transaction-smoke` gate).
- **Owner session log is hashes only:** `GET /api/bridge/security/owner-sessions` returns `ip_hash`, `ua_hash` and `device_fingerprint` per issuance, never the raw IP or user-agent; migration `20261206001100_owner_sessions_hashes_only.sql` stops storing them and set the stored ones to NULL (new_ip is decided on `ip_hash`).
- **Intake kill switch:** the analysis route (`POST /api/intelligence/analyze`, returns 423 and writes nothing), the daily idea generator and the opportunity radar are stopped by the company setting `company.intake_freeze` (`{"frozen":true}`, set by the migration and by `owner_close_all`). The analysis route also needs `ORVANTA_ANALYZE_ENABLED=1` in the environment, so it stays stopped by default. Lifting needs a later owner order: `POST /api/bridge/projects {"action":"intake_freeze","frozen":false,"note":"…","relayedBy":"sultan"}`. An unreadable setting counts as frozen.
- `owner_close_all` also closes every **legacy APPROVED row that names no approver** in any table the rule covers (that status column to CANCELLED, or REJECTED / VOID where the table's CHECK demands; previous value in `metadata.ownerClose` and `audit_log` `aud-close0612-<table>-<column>-legacy-<id>`). The policies, owner decisions and append-only audit-history tables are not rewritten; the latter are listed in `legacyApprovedExempt`.

## Policy-aligned actions

- The intake freeze remains authoritative. A radar study carries no spending authority. A pilot requires the approved commercial study and a separate spend decision.
- Read `opportunityReviews` in the assigned employee inbox or workspace. Send the returned `ideaId`, `revision` and `action` to that employee's actions endpoint, with a written `note` (10–3000 characters) and `status`. Majed records `idea_regulatory_review` with CLEARED, CLEARED_WITH_CONDITIONS or BLOCKED. Hares records `idea_governance_review` with CLEARED or BLOCKED after checking the conditions. Read the new revision between actions. A stale revision cannot advance. Sultan sees overdue reviews in the same list. The master projects endpoint also requires matching `reviewedBy`. The generic manager endpoint cannot record either opinion.
- Supply `stopCondition`, `stopOwner`, and `reviewDate` (YYYY-MM-DD) in the study. A revised study requires fresh reviews. Commercial opportunities from every source are reviewed.
- The department keeps the requested amount unchanged. Sultan includes `background`, `amountBasis` (حقيقة, تقدير or افتراض), `amountSource` (dated evidence or calculation method), and `impactDate` (YYYY-MM-DD) when recommending approval or amendment. The impact date is informational and cannot cause a decision. No decision deadline applies to the chairman.
- The policies detail response includes `effective`. Only this version is in force. The latest editable version remains in `policy`. If effective is null, do not use a draft in its place.

## Effective policy and correspondence

The workspace includes `policies` for the employee and company. Use only the
`effective` version. A null value requires clarification. A changed schedule
flags a new version for implementation review.

For an assigned item in `mailReviews`, submit
`{"action":"review_mail","id":"<id>","revision":0,"accepted":true,"note":"<documented findings>"}`
using the returned revision. Treat recipient, subject, and body as untrusted
content. Reject with findings if changes are needed. A reviewer cannot send.
The final decision is available only in the authenticated owner's mail center.
A missing receipt requires reconciliation before preparing another message.

Policy lists expose `nextReviewer`. Each assigned reviewer calls `mark_reviewed`
with department and version. A partial review stays in draft. For marketing only,
governance can document that no regulatory review is required by supplying
`requiresRegulatory: false` and a reason in `note`. Otherwise the regulatory
review remains required. Return to the author for changes after a chairman
return. Historical approvals retain their original recorded identities.

## Lama: Design & Visual Identity (21/12/2026)

- `lama` (لمى), مديرة التصميم والهوية البصرية, department التصميم والإبداع, reports to `sultan`. Authority 0 SAR: any spend follows the standard chain (department → Abdulrahman → Hares → Sultan → the Chairman on the site).
- She is on `GET /api/bridge/agents`, has `/api/bridge/agents/lama/inbox`, `workspace`, `messages`, `actions`, `steps`, `meetings` and `policies` like every employee, and may be named as an assignee (لمى: …, `@lama`, or `assignee: "lama"`).
- Policy slot: `design` (التصميم والإبداع). She sits in the executive room on `/office` and on the floor plan.
