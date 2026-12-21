# Team meetings and company policies: bridge reference

Base: `https://candy-agents-v3-vercel.vercel.app`. Headers: `x-agent-bridge-key` (master key, or the employee's own key) and `x-vercel-protection-bypass`. From the shared box use `curl --http1.1`.
`{id}` is the acting employee: sultan, abdulrahman, noura, fahad, sara, khalid, majed, rased, ameen, hares, diwan, **it**, **lama**. A dedicated key only covers its own employee; the master key may speak as any employee. The digest key is refused.

Every POST takes `{ "action": "...", "dryRun": true|false, ...fields }`. `dryRun: true` validates and returns what would happen, and writes nothing.
Every answer is `{ ok, action, dryRun, result, unapplied: [{ field, reason }] }`. A field that was sent but not applied is listed in `unapplied`, never dropped silently.

## Meetings: `/api/bridge/agents/{id}/meetings`

`GET` → `{ meetings: [...] }`. `GET ?id=<meetingId>` → `{ meeting, contributions[], decisions[], names }`.

| action | who | fields |
|---|---|---|
| `create_meeting` | sultan | `title` (3-200), `date?` (YYYY-MM-DD, default today in Riyadh), `location?`, `agenda?[]`, `attendees?[]` (employee ids), `decisions?` (legacy text, stored as the first decision), `minutes?` (full minutes text), `attachments?[{label,url}]`. Idempotent on title + date. |
| `update_meeting` | sultan | `meetingId`, any of `agenda[]`, `attendees[]`, `location`, `summary`, `minutes` |
| `add_contribution` | any employee | `meetingId`, `body`, `agendaItem?` (1-based), `attachments?[{label,url}]`, `agentId?` (sultan only: file it under another employee; the entry notes who recorded it) |
| `add_decision` | sultan | `meetingId`, `body`, `policyDepartment?` |
| `add_attachment` | any employee | `meetingId`, `label`, and **either** `url` (https or a site page such as `/policies/{id}`) **or** `content` (text/markdown, up to 60000 chars) that is stored and shown at `/meetings/{id}/attachments/{attId}`. A box path (`/workspace/...`) is refused with 400 and `unapplied: [{field:"url"}]`; with `content` the path is kept only as a note, never a link. |
| `replace_attachment` | sultan or it | `meetingId`, `attachmentId` or `matchUrl`, and any of `label`, `url`, `content` |
| `remove_attachment` | sultan or it | `meetingId`, `attachmentId` or `matchUrl` |
| `close_meeting` | sultan | `meetingId`, `summary?`, `minutes?`. Also mirrors the meeting into `executive_meeting_minutes` (`{title, attendees[], decisions}`). |

Attachments in `create_meeting` and `add_contribution` are links only; a box path in them comes back in `unapplied` and is not stored. Old path-only attachments show as «ملف غير مرفوع بعد» with no link until replaced.
An employee not in `attendees` who contributes is added to the attendees (`attendeeAdded: true`). A closed meeting takes no contributions or decisions.

```bash
curl --http1.1 -s -H "$H1" -H "$H2" -H 'content-type: application/json' "$BASE/api/bridge/agents/sultan/meetings" \
  -d '{"action":"create_meeting","title":"اجتماع الفريق الكامل","date":"2026-12-05","agenda":["بند 1","بند 2"],"attendees":["it","hares"]}'
curl --http1.1 -s -H "$H1" -H "$H2" -H 'content-type: application/json' "$BASE/api/bridge/agents/it/meetings" \
  -d '{"action":"add_contribution","meetingId":"mtg-...","agendaItem":1,"body":"..."}'
```

## Policies: `/api/bridge/agents/{id}/policies`

`GET` → one row per department `{ department, departmentName, exists, status, version, awaitingChairman, ... }`. `GET ?department=it` → `{ policy, versions[] }`.
Departments: `executive, finance, accounting, marketing, operations, sales, procurement, government-relations, governance, opportunities (راصد), diwan (ريّان), it, design (لمى), general (السياسة العامة للشركة، بلا موظف)`.

| action | who | fields |
|---|---|---|
| `upsert_draft` | any employee | `department`, `title`, `content` (markdown, 30+ chars), `meetingId?`, `note?`. New content makes a new version in status `DRAFT` (an approved version stays in force until the new one is approved). Same content: no new version (a `meetingId` on identical content only links the policy to that meeting). |
| `mark_reviewed` | any employee **other than the author** | `department`, `version` (must be the current one), `note?` |
| `submit_for_approval` | sultan | `department`, `version`. Only a reviewed version. It then shows in «يحتاج إجراء منك» on /office. |

There is **no approve action** on the bridge. `status`, `approvedBy` and similar fields come back in `unapplied`; an `approve` action answers 403. The chairman approves or sends back inside the site (`/policies/{id}`), from his owner session only (`POST /api/company/policies/{id}` is refused for bridge keys, the system key and the scheduler).

Status path: مسودة (DRAFT) → مدققة (REVIEWED) → معتمدة (APPROVED).

## Site pages
`/meetings` (list), `/meetings/{id}` (minutes), `/policies` (one per department), `/policies/{id}`.
Site APIs (owner session): `GET /api/company/meetings`, `GET /api/company/meetings/{id}`, `GET /api/company/policies`, `GET|POST /api/company/policies/{id}`.
