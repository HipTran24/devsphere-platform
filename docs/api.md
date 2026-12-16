# DevSphere Unified REST & WebSocket API Contract Catalog (v1.0)

DevSphere exposes **35 Spring MVC REST controllers** under `/api/v1` and a **STOMP over WebSocket** endpoint at `/ws`, backed by **15 OpenAPI 3.1.0 specifications** in [`docs/api/`](api/) (plus [`docs/backend/sessions-openapi.yaml`](backend/sessions-openapi.yaml)).

---

## 1. OpenAPI 3.1.0 Specification Index (15 Specs under `docs/api/`)

| Domain | OpenAPI Specification | Primary Scope |
|---|---|---|
| Registration & Verification | [`email-registration.openapi.yaml`](api/email-registration.openapi.yaml) | Public registration, email OTP verification, resend throttling |
| Password Recovery | [`password-recovery.openapi.yaml`](api/password-recovery.openapi.yaml) | Forgot-password OTP, single-use reset grant, password reset |
| Sessions & Token Rotation | [`sessions-openapi.yaml`](backend/sessions-openapi.yaml) | CSRF token issuance, Argon2id login, refresh rotation, logout, `/auth/me` |
| OAuth2, Profile & Admin Console | [`access-administration.openapi.yaml`](api/access-administration.openapi.yaml) | Google/GitHub OAuth2 PKCE, `/users/me*`, admin overview, user status/sessions, webhook & AI governance, audit logs |
| Workspaces & Project Lifecycle | [`workspace-project.openapi.yaml`](api/workspace-project.openapi.yaml) | Workspaces, project creation/update/activate/hold/complete/archive |
| Membership & PM Transfers | [`membership-transfers.openapi.yaml`](api/membership-transfers.openapi.yaml) | Workspace invitations, ownership transfer, project role grants, PM nomination/acceptance |
| Requirements & Backlog DAG | [`requirement-backlog.openapi.yaml`](api/requirement-backlog.openapi.yaml) | Immutable requirement versions, change requests, work items, dependencies, acceptance criteria |
| Sprints & Velocity | [`sprint-progress.openapi.yaml`](api/sprint-progress.openapi.yaml) | Sprint CRUD, backlog assignment, start/close snapshots, sprint progress |
| Developer Capacity | [`developer-capacity.openapi.yaml`](api/developer-capacity.openapi.yaml) | Skills, weekly slots, effective capacity overrides, time-off calendars |
| CP-SAT Solver Proposals | [`solver-proposals.openapi.yaml`](api/solver-proposals.openapi.yaml) | Plan proposals, synchronous/async CP-SAT solve, diagnostics, preview |
| Plan Approval & Baseline | [`plan-approval.openapi.yaml`](api/plan-approval.openapi.yaml) | PM plan approval, independent CLIENT deadline consent, baseline apply |
| GitHub App & Webhooks | [`github-connection.openapi.yaml`](api/github-connection.openapi.yaml) | Repo connection, disconnect/delete, manual sync, HMAC-SHA256 webhook ingress |
| CI Runs & Code Quality | [`code-quality.openapi.yaml`](api/code-quality.openapi.yaml) | CI runs, author-independent human/AI PR code reviews, quality gate |
| Control Tower & Alerts | [`monitoring-openapi.yaml`](api/monitoring-openapi.yaml) | CPM critical path graph, impact analysis, auto-replan, alerts & rules |
| Collaboration, AI & Reports | [`collaboration-reports.openapi.yaml`](api/collaboration-reports.openapi.yaml) | Scoped chat channels/messages, S3 attachments, notifications, AI config/jobs, Client Portal, PDF/XLSX reports |
| Operations & DR Admin | [`operations-admin.openapi.yaml`](api/operations-admin.openapi.yaml) | Resilience breakers, Redis cache stats/evict, outbox/Quartz jobs, backups & retention purge |

---

## 2. Authentication, CSRF, OAuth2 PKCE & WebSocket Security

### 2.1 Session & CSRF Flows
- **Login & Refresh Cookies**: `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, and `POST /api/v1/auth/logout` require a double-submit CSRF cookie (`__Host-devsphere-csrf`) and header (`X-XSRF-TOKEN`) obtained from `GET /api/v1/auth/csrf`.
- **Token Issuance**: Login returns a short-lived signed JWT `accessToken` (`Authorization: Bearer <token>`) and sets an `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth` refresh cookie (`__Secure-devsphere-refresh`).
- **Atomic Refresh Rotation & Replay Detection**: `POST /api/v1/auth/refresh` atomically marks `auth_sessions.rotated_at`; replaying a rotated refresh token immediately revokes the entire session family (`401 SESSION_REPLAYED`).
- **Bearer-Authenticated Endpoints**: All `/api/v1/workspaces/**`, `/api/v1/client-portal/**`, `/api/v1/notifications/**`, `/api/v1/users/me/**`, `/api/v1/admin/**`, and `GET /api/v1/auth/github/start` require `Authorization: Bearer <token>`.

### 2.2 OAuth2 PKCE (`S256`) Flows
1. **Google Login (`GET /api/v1/auth/google/start` -> `/api/v1/auth/google/callback`)**:
   - Generates cryptographic `state` + `code_verifier` (`S256` `code_challenge`), stored single-use in Redis/memory (`600s` TTL).
   - Callback validates `state`, exchanges `code` + `code_verifier`, enforces `email_verified = true` (`403 EMAIL_UNVERIFIED`) and `status != LOCKED` (`423 ACCOUNT_LOCKED`), provisions user if new (`newAccount: true`, zero automatic workspace/project roles), sets `__Secure-devsphere-refresh`, and returns `accessToken`.
2. **GitHub Identity Linking (`GET /api/v1/auth/github/start` -> `/api/v1/auth/github/callback`)**:
   - `start` requires an authenticated `Bearer` principal and binds `userId` to the single-use PKCE `state`.
   - Callback links `(provider='GITHUB', provider_subject, provider_login)` into `oauth_accounts` (`409 OAUTH_ACCOUNT_CONFLICT` if already linked elsewhere) and logs `GITHUB_ACCOUNT_LINKED`. Required by PostgreSQL trigger `ds_review_evidence` for human PR review author independence.

### 2.3 Real-Time STOMP over WebSocket (`/ws`)
- **Handshake & Authorization**: `StompJwtChannelInterceptor` validates the `Authorization: Bearer <token>` STOMP `CONNECT` header and enforces subscription authorization on `SUBSCRIBE`:
  - `/topic/workspaces/{workspaceId}/projects/{projectId}/chat/{channelId}`: verifies active project & channel membership (`CLIENT`-only users are denied on internal `TEAM`/`TASK`/`PROJECT`/`PRIVATE` channels).
  - `/topic/workspaces/{workspaceId}/projects/{projectId}/control-tower`: internal roles (`PM`, `DEVELOPER`, `VIEWER`) only; `CLIENT`-only denied.
  - `/user/queue/notifications`: user-scoped personal notification delivery.
- **Live Eviction (`TC-37`)**: Locking a user or revoking sessions disconnects active STOMP sessions post-commit with `CloseStatus.POLICY_VIOLATION` (`1008`).

---

## 3. 3-Tier RBAC Matrix

DevSphere enforces live PostgreSQL authorization via `AccessPolicy` (never cached):

| Tier | Role | Capabilities & Guardrails |
|---|---|---|
| **System** | `ADMIN` | Full `/api/v1/admin/**` access: resource inventory, user status/session eviction, webhook retry, AI usage, outbox/Quartz/cache/resilience/backup/retention ops, audit log export. Does not bypass tenant workspace/project membership unless explicitly granted. |
| **System** | `USER` | Standard authenticated account; gains tenant access only via Workspace/Project membership. |
| **Workspace** | `OWNER` | Manages workspace settings, invitations, ownership transfer, project creation, PM nominations (`pm-assignments`), and project archival (`POST .../archive`). Cannot perform PM-only task/sprint/plan mutations unless also holding active `PM` role. |
| **Workspace** | `MEMBER` | Eligible to be granted Project roles within the workspace. |
| **Project** | `PM` | Single active PM per project. Manages project metadata, activate/hold/complete transitions, role grants for non-PM profiles, requirements, backlog/sprints, capacity, CP-SAT proposals/approval/apply, GitHub repo sync, task acceptance (`DONE`), milestone publish, and report publish. |
| **Project** | `DEVELOPER` | Views project artifacts, updates assigned work items (`TO_DO -> IN_PROGRESS -> IN_REVIEW`), submits author-independent PR code reviews (`CODE_REVIEW`), runs AI jobs, participates in internal chat. |
| **Project** | `CLIENT` | **Zero-Data-Leak Boundary**: Accesses `/api/v1/client-portal/**`, `CLIENT_PM` chat channels, published reports (`visible_to_client = true AND status = 'PUBLISHED'`), milestone acceptance (`ACCEPT`/`CHANGES_REQUESTED`), deadline confirmation, and change requests scoped to their own submissions. Receives `403` on internal backlog, GitHub, CI, code review, alerts, capacity, and admin endpoints. |
| **Project** | `PO` | Drafts and approves requirements and decides Change Requests. |
| **Project** | `BA` | Creates and updates draft requirements. |
| **Project** | `QA` | Reports bugs and verifies acceptance criteria. Final work handoff remains a PM operation. |
| **Project** | `SCRUM_MASTER` | Creates, edits, starts, and closes sprints and manages sprint scope. |
| **Project** | `VIEWER` | Read-only access to internal project views (backlog, sprints, reports, monitoring); denied all mutating operations (`403`). |

---

Project invite payloads accept a `role` and an optional `position` of 1–80 characters after trimming. Invitations apply the selected role and position only after the recipient accepts. Workspace Owners may send named invitations. PM can list and manage all invitations. Workspace Owners without PM can manage their own named invitations. The member API returns active positions keyed by base role.

Client report responses expose the published `content.clientSummary` value as `content.summary`. Direct PDF and XLSX exports enforce the same projection for Client-only accounts and for previews with `clientView=true`. Published reports with no client summary still expose their published period and type. Internal report exports generated before V012 were moved to internal visibility. Client-only accounts receive their own entry from the workspace and project roster endpoints. `GET .../plan-proposals/pending-deadline-reviews` returns the proposal ID and proposed date only for the designated Client on the current project revision.

`GET /api/v1/admin/resources?page=0` returns resource counts and a page of up to 20 workspace inventory entries. Inventory includes workspace name, state, project key and state, active membership count, and last update time. The endpoint requires System Admin and responds with `Cache-Control: no-store`.

## 4. Cross-Cutting Contract Rules

- **RFC 7807 `ProblemDetail`**: All errors return `application/problem+json` with `status`, `title`, `detail`, and machine-readable `code`:
  - Auth/Session: `AUTH_INVALID` (401), `SESSION_REPLAYED` (401), `OAUTH_STATE_INVALID` (401), `EMAIL_UNVERIFIED` (403), `ACCOUNT_LOCKED` (423), `OAUTH_ACCOUNT_CONFLICT` (409), `OAUTH_PROVIDER_ERROR` (502), `OAUTH_NOT_CONFIGURED` (503), `LAST_AUTH_METHOD` (409).
  - Authorization & Quarantine: `ACCESS_DENIED` (403), `CLIENT_RESTRICTED` (403), `CLIENT_ROLE_REQUIRED` (403).
  - Concurrency & State Machines: `VALIDATION_FAILED` (400), `VERSION_CONFLICT` / `PLAN_STALE` (409), `STATE_TRANSITION_INVALID` (409), `CLIENT_DEADLINE_CONFIRMATION_REQUIRED` (409), `ACTIVATION_PRECONDITION_FAILED` (422), `DEPENDENCY_CYCLE_DETECTED` (422).
  - Quality & AI: `QUALITY_GATE_EVIDENCE_MISSING` (422), `REVIEW_AUTHOR_INDEPENDENCE_VIOLATION` (422), `PR_HEAD_SHA_MISMATCH` (422), `AI_UNAVAILABLE` (503).
  - Protection: `RATE_LIMITED` (429 with `Retry-After`).
- **Optimistic Locking**: Mutating endpoints accept `expectedVersion` and check against `projects.version`, `users.version`, `work_items.version`, `sprints.version`, or `plan_proposals.version`.
- **Idempotency & Safe Caching**: Critical PM commands support `Idempotency-Key`; sensitive responses emit `Cache-Control: no-store`.
- **Pagination**: List/admin endpoints accept `page` (`0..10000`), `size` (`1..100`), and whitelisted `sort` parameters (`createdAt,desc`, etc.).

---

## 5. Complete Controller Inventory (35 Controllers)

### 5.1 Identity, OAuth2 & Self-Service Profile (5)
1. `RegistrationController` (`/api/v1/auth`): `POST /register`, `POST /verify-email`, `POST /verification/resend`
2. `SessionController` (`/api/v1/auth`): `GET /csrf`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /me`, `GET /sessions`, `DELETE /sessions/{familyId}`
3. `OAuthController` (`/api/v1/auth`): `GET /google/start`, `GET /google/callback`, `GET /github/start`, `GET /github/callback`
4. `PasswordRecoveryController` (`/api/v1/auth`): `POST /forgot-password`, `POST /forgot-password/verify`, `POST /reset-password`
5. `UserProfileController` (`/api/v1/users/me`): `GET`, `PATCH`, `GET /sessions`, `DELETE /sessions/{familyId}`, `DELETE /github`

### 5.2 Workspaces, Projects & Role Governance (4)
6. `WorkspaceController` (`/api/v1/workspaces`): `POST`, `GET`, `GET /{workspaceId}`, `PATCH /{workspaceId}`, `GET /{workspaceId}/setup`
7. `WorkspaceMembershipController` (`/api/v1/workspaces`): `POST /{workspaceId}/invitations`, `GET /{workspaceId}/invitations`, `DELETE /{workspaceId}/invitations/{invitationId}`, `POST /invitations/accept`, `POST /invitations/decline`, `GET /{workspaceId}/members`, `DELETE /{workspaceId}/members/{userId}`, `POST /{workspaceId}/transfer-ownership`
8. `ProjectController` (`/api/v1/workspaces/{workspaceId}/projects`): `POST`, `GET`, `GET /{projectId}`, `PATCH /{projectId}`, `POST /{projectId}/activate`, `POST /{projectId}/hold`, `POST /{projectId}/complete`, `POST /{projectId}/archive`
9. `ProjectRoleController` (`/api/v1/workspaces/{workspaceId}/projects/{projectId}`): `GET /members`, `POST /members`, `DELETE /members/{userId}/roles/{role}`, `DELETE /members/{userId}`, `POST /pm-assignments`, `GET /pm-assignments/current`, `POST /pm-assignments/{assignmentId}/accept`, `POST /pm-assignments/{assignmentId}/decline`

### 5.3 Requirements, Backlog DAG & Sprints (6)
10. `RequirementController` (`.../requirements`): `POST`, `GET`, `GET /{requirementId}`, `PATCH /{requirementId}`, `POST /{requirementId}/approve`
11. `ChangeRequestController` (`.../change-requests`): `POST`, `GET`, `POST /{crId}/decision`
12. `WorkItemController` (`...`): `POST /work-items`, `GET /work-items`, `GET /work-items/{workItemId}`, `PATCH /work-items/{workItemId}`, `DELETE /work-items/{workItemId}`, `PATCH /work-items/{workItemId}/assign`, `PATCH /work-items/{workItemId}/status`, `POST /work-items/{workItemId}/accept`, `POST /work-items/{workItemId}/reject`, `PATCH /work-items/{workItemId}/blocked`, `GET /backlog`
13. `DependencyController` (`.../dependencies`): `POST`, `GET`, `DELETE /{dependencyId}`
14. `AcceptanceCriterionController` (`...`): `POST /work-items/{workItemId}/criteria`, `GET /work-items/{workItemId}/criteria`, `PATCH /criteria/{criterionId}/verify`, `DELETE /criteria/{criterionId}`
15. `SprintController` (`.../sprints`): `POST`, `GET`, `GET /{sprintId}`, `PATCH /{sprintId}`, `POST /{sprintId}/start`, `POST /{sprintId}/close`, `POST /{sprintId}/items`, `DELETE /{sprintId}/items`, `GET /{sprintId}/progress`

### 5.4 Capacity, CP-SAT Solver & Plan Approval (2)
16. `ResourceCapacityController` (`...`): `PUT /resources`, `POST /resources/{developerId}/effective-changes`, `POST /time-off`, `GET /resources`, `GET /resources/{developerId}/calendar`
17. `PlanProposalController` (`.../plan-proposals`): `POST`, `POST /{proposalId}/solve`, `POST /{proposalId}/solve-async`, `GET /{proposalId}`, `GET /{proposalId}/diagnostics`, `GET`, `GET /{proposalId}/preview`, `POST /{proposalId}/approve`, `GET /{proposalId}/deadline-consent`, `POST /{proposalId}/deadline-confirmation`, `POST /{proposalId}/apply`

### 5.5 GitHub Integration & Code Quality (5)
18. `GitHubRepositoryController` (`.../github`): `POST /repositories`, `GET /repositories`, `POST /repositories/{repositoryId}/disconnect`, `DELETE /repositories/{repositoryId}`, `POST /repositories/{repositoryId}/sync`, `GET /activities`
19. `GitHubWebhookController` (`/api/v1/github`): `POST /webhook` (HMAC-SHA256 verified)
20. `CiRunController` (`.../ci-runs`): `POST`, `GET`, `GET /{ciRunId}`
21. `CodeReviewController` (`.../code-reviews`): `POST`, `GET`, `GET /{reviewId}`
22. `QualityGateController` (`.../work-items/{workItemId}/quality-gate`): `GET`

### 5.6 Monitoring, Control Tower, Collaboration, AI & Reporting (9)
23. `ControlTowerController` (`...`): `GET /control-tower/graph`, `POST /impact-analyses`, `POST /reschedule`, `GET /alert-rules`, `PATCH /alert-rules`, `POST /alerts/evaluate`, `POST /alerts/detect`, `POST /work-items/{workItemId}/evaluate-progress`
24. `AlertController` (`.../alerts`): `GET`, `GET /{alertId}`, `PATCH /{alertId}/status`, `GET /{alertId}/history`
25. `ChatController` (`.../chat/channels`): `POST`, `GET`, `POST /{channelId}/members`, `POST /{channelId}/messages`, `GET /{channelId}/messages`
26. `AttachmentController` (`.../attachments`): `POST /upload-request`, `POST /{attachmentId}/confirm`, `GET /{attachmentId}/download`
27. `NotificationController` (`/api/v1/notifications`): `GET`, `PATCH /{id}/read`, `POST /read-all`
28. `WorkspaceAiConfigController` (`/api/v1/workspaces/{workspaceId}/ai/config`): `GET`, `PUT /connections`, `PUT /routes`, `PUT /privacy`
29. `AiJobController` (`.../ai/jobs`): `POST`, `GET`, `GET /{jobId}`, `POST /{jobId}/complete`, `POST /{jobId}/execute`
30. `ClientPortalController` (`/api/v1/client-portal/...` & `.../milestones/{milestoneId}/publish`): `GET /overview`, `GET /milestones`, `POST /milestones/{milestoneId}/review`, `PATCH /milestones/{milestoneId}/publish`
31. `ReportController` (`.../reports`): `POST`, `GET`, `GET /{reportId}`, `POST /{reportId}/approve`, `POST /{reportId}/publish`, `GET /{reportId}/export`, `POST /{reportId}/export-attachment`

### 5.7 System Administration & Operations (4)
32. `AccountAdministrationController` (`/api/v1/admin`): `GET /users`, `GET /users/{userId}`, `GET /users/{userId}/sessions`, `POST /users/{userId}/sessions/revoke`, `GET /overview`, `PATCH /users/{userId}/status`, `GET /audit-logs`, `GET /audit-logs/summary`, `GET /audit-logs/export`

`GET /api/v1/admin/audit-logs/summary` trả về `totalEvents`, `actions` và `daily`. Mỗi phần tử trong `daily` có `date` theo UTC và `count`. Kết quả bao gồm các ngày có số đếm 0 trong khoảng truy vấn và được sắp xếp theo ngày tăng dần.
33. `AdminWebhookController` (`/api/v1/admin/webhooks`): `GET`, `GET /stats`, `POST /{eventId}/retry`
34. `AdminAiGovernanceController` (`/api/v1/admin/ai`): `GET /usage`
35. `OperationsAdminController` (`/api/v1/admin/operations`): `GET /health`, `GET /realtime`, `GET /cache/stats`, `POST /cache/evict`, `GET /resilience`, `POST /resilience/{name}/reset`, `GET /jobs`, `POST /jobs/{jobId}/retry`, `POST /jobs/{jobId}/requeue`, `POST /jobs/dispatch`, `GET /outbox/stats`, `GET /quartz/triggers`, `POST /quartz/triggers/{jobName}/trigger`, `GET /backups`, `POST /backups/verify`, `POST /maintenance/purge-expired`, `POST /seed-demo`
