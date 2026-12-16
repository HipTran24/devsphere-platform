# Gantt backend

The Gantt backend runs with the Spring profile `gantt`. Configure a dedicated database with
`SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, and `SPRING_DATASOURCE_PASSWORD`.
The profile initializes the tables in `src/main/resources/gantt/schema.sql`.

Set `NEXT_PUBLIC_GANTT_BACKEND_PROJECT` to the one project slug to connect, and set the Next.js
server's `GANTT_BACKEND_URL` to Spring's origin. Leave the project setting unset to keep using the
browser demo. Enabling it does not copy or replace the demo workspace, tasks, Sprint 3, or Baseline.

Provision the backend project, its active memberships and work item IDs, and the initial version
and entries in the dedicated database before enabling the frontend connection. The frontend still
uses the existing project data for Scrum metadata. The backend supplies schedule dates, freeze
state, version history, the pinned Baseline, and milestone links for those work item IDs.
Milestones are project-scoped. Browser demo milestones are left in their original project storage.

The API uses an authenticated servlet principal and checks its project membership in the database.
For a separate local fixture, set `DEVSPHERE_GANTT_FIXTURE_PROJECT`, `DEVSPHERE_GANTT_FIXTURE_SUBJECT`,
and `DEVSPHERE_GANTT_FIXTURE_PASSWORD` on Spring. These enable HTTP Basic for that fixture project
only. The browser's demo identity does not grant backend access.

A verified local import can also use `DEVSPHERE_LOCAL_GANTT_CONFIG` in the frontend development
environment. The configuration file is server-only and identifies the local origin, imported
project, approved PM, loopback backend and browser connection token. The existing project page
uses this connection only in the linked browser. The original Backlog and Sprint data remain
in browser storage. Remove the local configuration setting to return to the original browser
schedule; recent backend edits remain in the imported database.

## Schedule contract

- `GET /api/projects/{project}/gantt` returns the current revision and schedule. PMs also receive
  version history, the pinned Baseline and the project forecast. The forecast follows the approved
  planned starts and dependencies and is marked partial when part of the schedule is excluded.
  Each new version stores its Planned finish, Forecast finish and partial flag at creation.
  Versions created before this feature have no saved forecast.
- `PATCH /api/projects/{project}/gantt/tasks/{taskId}/schedule` takes `expectedRevision`,
  `plannedStart`, and `plannedEnd`. A successful change writes the task's dates, a new snapshot,
  and its audit record together. An unchanged request leaves the revision untouched.
- A stale revision returns `409` with the latest snapshot. Move/Edit refresh from it. A frozen
  or closed task also returns `409`, with the reason and current snapshot.
- `PATCH /api/projects/{project}/gantt/tasks/{taskId}/freeze` takes `expectedRevision` and `frozen`.
  A state change advances the revision, snapshots the frozen flags, and adds a control audit entry.
- `PATCH /api/projects/{project}/gantt/baseline` takes `expectedRevision` and `version`. It pins a
  scheduled version once, advances the revision and adds an audit entry without rewriting the
  version or changing its dates.
- `PATCH /api/projects/{project}/gantt/milestones` takes `expectedRevision`, optional `milestoneId`,
  `name`, `description`, `dueDate`, `taskIds`, and `confirmTransfers`. Only the PM can save.
  The project revision protects both the milestone fields and links, including transfers.
  Milestone edits advance the revision without creating a schedule version. GET and write
  responses include the due date and a separate forecast derived from the task schedules.
  The forecast stays incomplete while any linked task lacks planned dates.
- `PATCH /api/projects/{project}/gantt/work-items` takes `expectedRevision`, changed Task,
  Bug and Subtask metadata from Backlog or Board and optional `deletedIds`. This PM-only
  operation updates title, key, Sprint, assignee and Done state. Explicit deletion hides the item
  from the current schedule and forecast. Sending the same item ID again restores its saved dates,
  freeze flag and milestone links. Items omitted from a batch are left in place.
  Assignment changes, deletions and restorations add a version and audit entries. Other metadata
  changes advance the revision alone. An unchanged request leaves the revision untouched.
  The connected browser reconciles its latest Backlog when Gantt opens or connectivity returns.
- PM snapshots include the saved predecessor IDs by work item. Work item sync accepts an optional
  `dependencyIds` list. Omitting it preserves the saved links. New dependencies across a batch are
  checked together for same-project references, self-dependencies and cycles before any writes.
- `POST /api/projects/{project}/gantt/critical-path` takes `expectedRevision` and the current project
  `itemIds`. It calculates calendar-day slack and critical links for the current schedule without
  saving changes. The result carries its revision and version and reports excluded components
  with missing dates, unavailable predecessors, dependency cycles, or conflicting frozen dates.
  Move and Edit use the same endpoint with an optional `proposed` object containing `taskId`,
  `plannedStart` and `plannedEnd`. The preview honors planned starts and finish-to-start links,
  compares both scenarios at the same revision, and reports the task's slack and downstream
  milestone forecasts. It does not save or move any work item.
- PMs can keep one schedule proposal draft per project. `GET /schedule-proposal` returns the draft
  and current revision. `POST /schedule-proposal/preview` and `PATCH /schedule-proposal` compare
  the supplied task dates together. Both check the project revision and draft token, and only
  PATCH persists the comparison. `PATCH /schedule-proposal/discard` removes that draft by token.
  Preview, save and discard leave the official schedule intact. PM confirmation sends the saved
  token, expected revision and UUID `Idempotency-Key` to `PATCH /schedule-proposal/apply`. The transaction validates the
  draft, rechecks affected dependency links and locks, applies only proposed dates, writes one
  PROPOSAL version and a `gantt_proposal_audit` entry per task, and consumes the draft. Conflicts
  return 409 without partial writes. An exact retry returns the original apply result without
  creating another version or audit entry. The pinned Baseline stays on its original version.
- From an active Control Tower alert, the PM can call `POST /schedule-proposal/optimize`
  with the current revision, alert task ID, project-local planning date and Backlog effort,
  Sprint dates and available hours for the affected tasks. The API plans the alert task and
  its open downstream work, preserves assignees and Sprints, and keeps Done and frozen work
  fixed. It searches Monday–Friday dates within each Sprint, distributes available hours across
  those days, and avoids overlapping another booking for the same assignee. This bounded
  scheduler produces a feasible draft when it finds a slot in its planning order.
  A successful response saves a draft for comparison and confirmation through the same Apply
  transaction. The PM can discard and recalculate it. Existing drafts and stale revisions return
  409. Missing inputs, conflicts and schedules with no date changes are explained in 422 responses.
  The endpoint runs only on a PM request.
- Connected Control Tower projects use `GET /control-tower/alerts` for stored alerts and
  `POST /control-tower/alerts/refresh` to scan the server's current Work Items before reading.
  The project lock serializes scans and alert writes. `PATCH /control-tower/alerts/{id}/status`
  validates PM membership, the next lifecycle status, active Developer assignment, and the
  alert revision. A stale action returns 409 with the current alert. Each successful transition
  adds a history event with the authenticated actor, timestamp, owner and note in the same transaction.
- Work Item sync accepts an optional `alertInput` containing `dueDate`, `blockedReason`, and
  the edit timestamp `editedAt` in milliseconds. An omitted input preserves the server values.
  While opening Control Tower, the connected browser can initialize inputs for previously synced
  Work Items that lack them. Updated inputs are scanned on Work Item sync, and alerts are scanned
  again when the PM opens or refreshes the alert list. Input updates follow the connected PM
  Backlog sync. The project timezone is initialized from the project settings, with UTC as the
  default. Alerts distinguish a cleared condition from a
  resolved workflow and keep a link to the earlier episode if it recurs after resolution.
- PMs submit milestones and read review history at `GET/PATCH /milestones/{id}/review`.
  Submission snapshots the name, description, dates, handoff note, explicitly selected linked
  task keys and titles, and optional HTTP(S) delivery links. Later edits remain internal until a
  new round is submitted. Project clients use `GET /client-milestones`
  and `PATCH /client-milestones/{id}/review` for Accept or Request changes. The latter requires
  a comment. Decisions require a UUID `Idempotency-Key`; an exact replay returns the original
  receipt, while reusing the key with different content returns 409. Each new write checks the
  review event number and records its actor and time without updating the schedule. The client
  response includes only the latest publication, receipt and earlier client decisions without
  actor identities or internal information. Access requires active project client membership.
- An isolated Gantt fixture can enable a separate Client principal with
  `DEVSPHERE_GANTT_FIXTURE_CLIENT_SUBJECT` and `DEVSPHERE_GANTT_FIXTURE_CLIENT_PASSWORD`.
  It still requires active Client membership in the fixture project.

### Project reports

- PMs list project reports with `GET /reports` and save with `PUT /reports`. Use a client-generated
  UUID, revision `0` for creation and the current revision for edits. Only drafts can be edited.
- `POST /reports/{id}/approve` and `POST /reports/{id}/publish` require the current revision.
  Publication requires approval, and conflicting changes return `409` with the latest report.
- A shared publication can include `forecast: { beforeVersion, afterVersion }`. The backend reads
  both Forecast dates from the selected project versions and stores their dates, partial flags and
  difference with the publication.
- Sharing is off by default. To share a publication, supply `visibleToClient: true` and a written
  `clientSummary`. `GET /client-reports` requires active Client membership and returns only the
  type, period, Client summary, optional shared Forecast and publication time of shared, published
  reports, plus the report ID.
- `GET /reports/{id}/exports/{pdf|xlsx}` downloads a published report for an active PM.
  `GET /client-reports/{id}/exports/{pdf|xlsx}` downloads the shared projection for an active Client.
  The server checks access and generates the attachment from the saved publication each time.
  Internal facts and PM notes remain in the PM response.

Run the isolated API test with `mvnw.cmd -Dtest=GanttApiTests test` on the configured project JDK.
The test starts an H2 database and verifies a concurrent conflict, historical dates, and audit.
