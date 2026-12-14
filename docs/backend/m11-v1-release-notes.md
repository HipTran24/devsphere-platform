# DevSphere Milestone 11 & Backend/DevOps v1.0 Release Notes

**Release Scope:** Full Backend & DevOps v1.0 Completion — OAuth2 PKCE & Self-Service Profile (`feature/m11-oauth-profile`), Project Lifecycle State Machine & Emergency Locked-PM Handover (`feature/m11-project-lifecycle`), Backup/Retention Admin Ops & Environment Profiles (`feature/m11-ops-backup-devops`), AI Validation Gate Golden Evaluation Suite (`feature/m11-ai-golden-evals`), and Final Multi-Role Backend UAT & Spec G5 Documentation (`feature/m11-uat-docs-v1`).

---

## 1. Milestone 11 Capabilities Delivered

### 1.1 OAuth2 PKCE (`S256`) & Self-Service User Profile (`OAuthController`, `UserProfileController`)
- **Google OAuth2 PKCE Login (`GET /api/v1/auth/google/start`, `/callback`)**:
  - Single-use Redis/in-memory `OAuthStateStore` (`600s` TTL) with `S256` PKCE challenge/verifier verification.
  - Enforces verified email (`403 EMAIL_UNVERIFIED`), active status (`423 ACCOUNT_LOCKED`), subject conflict detection (`409 OAUTH_ACCOUNT_CONFLICT`), and zero automatic workspace/project privileges.
  - Issues `__Secure-devsphere-refresh` (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/api/v1/auth`) and short-lived Bearer access token with `Cache-Control: no-store`.
- **GitHub Identity Linking (`GET /api/v1/auth/github/start`, `/callback`)**:
  - Authenticated Bearer linking persisted into `oauth_accounts` (`GITHUB_ACCOUNT_LINKED` audit log), powering independent human PR code review enforcement via PostgreSQL `V006` `ds_review_evidence`.
- **User Profile & Session Self-Service (`/api/v1/users/me*`)**:
  - `GET /api/v1/users/me`, `PATCH /api/v1/users/me` (`expectedVersion` optimistic locking, safe `avatarKey` validation), `GET /api/v1/users/me/sessions`, `DELETE /api/v1/users/me/sessions/{familyId}`, and `DELETE /api/v1/users/me/github` (rejects unlinking the sole authentication method with `409 LAST_AUTH_METHOD`).
- **SSRF & Rate-Limit Protection**: Rejects private/loopback/metadata endpoints when `allow-loopback=false` (enforced in `staging` and `prod` profiles) and enforces `HttpClient.Redirect.NEVER` plus public IP rate limiting.

### 1.2 Project Lifecycle State Machine & `Part H5` Emergency Locked-PM Recovery (`ProjectController`, `ProjectService`)
- **Explicit Lifecycle Endpoints**:
  - `POST /api/v1/workspaces/{workspaceId}/projects/{projectId}/hold` (`ACTIVE -> ON_HOLD`, `PM` role, reason `1..500` chars, idempotent).
  - `POST /api/v1/workspaces/{workspaceId}/projects/{projectId}/complete` (`ACTIVE -> COMPLETED`, `PM` role, `confirmation=true`, zero `ACTIVE` sprints guard, idempotent).
  - `POST /api/v1/workspaces/{workspaceId}/projects/{projectId}/archive` (`COMPLETED`/`ON_HOLD` -> `ARCHIVED`, Workspace `OWNER` role, `confirmation=true`, idempotent).
  - All transitions enforce `expectedVersion` (`409 PLAN_STALE`), post-commit cache eviction (`PostCommitCacheEvictor`), and `audit_logs` entries (`PROJECT_ON_HOLD`, `PROJECT_COMPLETED`, `PROJECT_ARCHIVED`).
- **`Part H5` Emergency Locked-PM Handover**:
  - Locking an active PM via `PATCH /api/v1/admin/users/{userId}/status` triggers PostgreSQL `ds_user_lock`, automatically transitioning `ACTIVE` projects to `ON_HOLD` and revoking active sessions.
  - Workspace `OWNER` (without PM mutation authority) nominates a replacement PM via `POST .../pm-assignments`, the candidate accepts (`POST .../pm-assignments/{id}/accept`), and the replacement PM reactivates `ON_HOLD -> ACTIVE`.

### 1.3 Backup Readiness, Retention Purge, Environment Profiles & Release Gate
- **Admin Backup & Retention Endpoints (`OperationsAdminController`)**:
  - `GET /api/v1/admin/operations/backups`: Reports `UNCONFIGURED | MISSING | HEALTHY | STALE`, `tableCount`, `databaseSizeBytes`, and redacted artifact metadata without leaking host filesystem paths or secrets.
  - `POST /api/v1/admin/operations/backups/verify`: Enqueues and synchronously dispatches `BACKUP_CHECK` with `BACKUP_CHECK_TRIGGERED` audit logging.
  - `POST /api/v1/admin/operations/maintenance/purge-expired`: Purges expired/old `auth_sessions`, `auth_tokens`, terminal `background_jobs`, and `DONE` `github_events` in bounded batches while preserving 100% of `audit_logs` (`OPERATIONS_RETENTION_PURGED`).
- **Environment Profiles**: Standardized `application-local.properties`, `application-staging.properties`, and `application-prod.properties` (zero hardcoded secrets).
- **Release Readiness Gate (`infra/release/verify-release-v1.sh`)**: Verifies governance files, `docs/database.md`, `docs/api.md`, `tests/ai-evals/golden_dataset.json`, `V001..V010` migrations, 36 `@Entity` classes, 0 `@Disabled` tests, Docker non-root UID `10001`, Nginx `/ws` & `/actuator/` hardening, 14 Prometheus alert rules, valid `infra/**/*.json`, executable `infra/**/*.sh`, and zero secret patterns.

### 1.4 AI Validation Gate Golden Evaluation Suite (`tests/ai-evals/`)
- Added `tests/ai-evals/golden_dataset.json` (deterministic regression dataset covering all 8 `AiJob.JobType` values, `VALID`, `INVALID`, `NEEDS_REVIEW`, hallucinated UUIDs, dependency cycles, negative estimates, out-of-bounds diff findings, missing schemas, metric mismatches, and prompt-injection cases).
- Verified in both Java (`AiGoldenEvalSuiteIntegrationTest` against live PostgreSQL 18.7) and Python (`tests/ai-evals/test_ai_golden_evals.py`).

### 1.5 Spec G5 Canonical Documentation & Final Multi-Role UAT
- Created [`docs/database.md`](../database.md) (36-table PostgreSQL 18.7 reference, `A2..A6`, `V001..V010`, triggers, `devsphere_app` privilege separation) and [`docs/api.md`](../api.md) (unified 35-controller REST `/api/v1` + STOMP `/ws` contract catalog linking all 15 OpenAPI YAML specs).
- Updated OpenAPI specs (`access-administration.openapi.yaml`, `workspace-project.openapi.yaml`, `operations-admin.openapi.yaml`), `README.md`, `docs/architecture.md`, `docs/deployment.md`, and `docs/demo-guide.md`.
- Implemented `Week11FinalBackendUatIntegrationTest` exercising the full multi-role (`ADMIN`, `OWNER`, `PM`, `DEVELOPER` author, `DEVELOPER` independent reviewer, `CLIENT`, `VIEWER`) v1.0 acceptance journey over live HTTP, PostgreSQL 18.7, and Redis.

---

## 2. Backend & DevOps v1.0 Release Summary & Invariants
- **35 Spring MVC REST Controllers** + **STOMP `/ws`** + **15 OpenAPI 3.1.0 Specs** (`docs/api/`).
- **36 PostgreSQL 18.7 Base Tables**, **36 JPA `@Entity` Classes**, **10 Flyway Migrations (`V001..V010`)**, and least-privilege `devsphere_app` runtime separation.
- **Zero-Skip Quality Policy**: Zero `@Disabled` annotations, zero skipped tests, zero hardcoded secrets/keys/passwords, and untouched `pom.xml`, `frontend/**`, `compose.prod.yaml`, and `src/main/resources/db/migration/`.
