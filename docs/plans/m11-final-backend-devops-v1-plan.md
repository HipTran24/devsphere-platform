# DevSphere Week 11 (Milestone 11) — Final Backend & DevOps v1.0 Completion Plan

**Integration Branch:** `feature/m11-backend-v1-release` (base commit `41a9e7882dbed904a738f2a1664aa8bb5683b6cb`)  
**Architecture Lead:** `m11-dev-lead`  
**Execution Model:** 5 scoped Group A worker branches (`m11-oauth-profile`, `m11-project-lifecycle`, `m11-ops-backup-devops`, `m11-ai-golden-evals`, `m11-uat-docs-v1`), integrated cleanly into `feature/m11-backend-v1-release` and verified against all backend, DevOps, AI evaluation, security, UAT, and release gates.

---

## 1. Non-Negotiable Constraints, Exclusions & Invariants

1. **Strict Scope Exclusions (Zero-Diff Freeze)**:
   - `frontend/**` — **NO** modifications.
   - `compose.prod.yaml` — **NO** modifications.
   - `pom.xml` — **NO** modifications (zero new Maven dependencies; all M11 features use JDK 27 + existing Spring Boot / Spring Security / Spring Web / Jackson / Micrometer / JUnit 5 classpath).
   - `src/main/resources/db/migration/V011*` (and all existing `V001..V010` migrations) — **NO** schema changes; maintain **36** PostgreSQL base tables in `public`, **36** JPA `@Entity` classes, and **10** Flyway migrations (`DevsphereApplicationTests#migratesThirtySixTablesAndValidatesEveryJpaEntity` must pass unmodified).
   - `.env` — **NEVER** read, stage, or commit.
   - `*render*` (e.g., `render.yaml` or any Render.com manifest) — **NO** creation or modification.
   - Verification command before final merge approval:
     ```bash
     git diff --name-only 41a9e7882dbed904a738f2a1664aa8bb5683b6cb..HEAD -- \
       frontend/ compose.prod.yaml pom.xml src/main/resources/db/migration/ .env '*render*'
     ```
     Must return empty.

2. **Secret Hygiene & Zero-GitGuardian Gate**:
   - Never read `.env` or embed real/mock secret literals (API `sk-*` tokens, OAuth client secrets, raw Base64 signing/encryption keys, default/demo passwords, PEM private keys, or AWS access key IDs `AKIA...`) in source, tests, scripts, `.env.example`, CI/CD YAML, or docs.
   - `.env.example`, profile properties (`application*.properties`), and scripts may reference environment variable names and `replace-with-*` placeholders only.
   - All OAuth state cookies/tokens, session refresh tokens, and provider client secrets must be redacted in `toString()` / logs (`[REDACTED]`).

3. **Backward-Compatible Constructors & Transaction Hygiene**:
   - Preserve **every** existing public constructor on:
     - `SessionService`:
       - `4-arg` (`JdbcTemplate`, `TransactionTemplate`, `ObjectProvider<PasswordEncoder>`, `SessionTokens`)
       - `5-arg @Autowired` (adds `ObjectProvider<RealtimeSessionRegistry>`)
     - `PublicEndpointRateLimitFilter`:
       - `4-arg` (`DistributedRateLimiter`, `boolean`, `int`, `int`)
       - `5-arg` (adds `boolean trustForwardedFor`)
     - `ProjectService`:
       - `7-arg` (`ProjectRepository`, `ProjectMemberRepository`, `ProjectMemberRoleRepository`, `WorkspaceRepository`, `WorkItemRepository`, `AccessPolicy`, `JdbcTemplate`)
       - `8-arg @Autowired` (adds `ObjectProvider<PostCommitCacheEvictor>`)
     - `ProjectController`:
       - `1-arg` (`ProjectService`)
     - `OperationsAdminService`:
       - `6-arg` (`JobQueue`, `BackgroundJobRepository`, `OutboxDispatcherService`, `QuartzJobManagementService`, `AuditLogService`, `JdbcTemplate`)
       - `7-arg` (adds `ObjectProvider<RealtimeSessionRegistry>`)
       - `8-arg` (adds `ObjectProvider<DevSphereCacheManager>`)
       - `9-arg @Autowired` (adds `ObjectProvider<IntegrationCircuitBreakerRegistry>`)
     - `OperationsAdminController`:
       - `2-arg` (`OperationsAdminService`, `AccessPolicy`)
       - `5-arg @Autowired` (adds `ObjectProvider<DemoSeedDataService>`, `@Value("${devsphere.seed.demo.enabled:false}") boolean`, `Environment`)
     - `AiValidationGate`:
       - `1-arg` (`JdbcTemplate`)
   - Add new optional dependencies via `@Autowired` constructors (or `ObjectProvider<...>`) delegating from legacy constructors so existing unit/integration tests (`ProjectServiceTest`, `AdminServicesUnitTest`, `DemoSeedDataIntegrationTest`, `AiValidationGateTest`, `AiValidationGateEnhancedTest`, `SessionSecurityTest`) remain 100% source- and binary-compatible.
   - **Zero external HTTP/OAuth/SMTP calls inside active DB write transactions.** OAuth provider code/token/profile exchanges in `OAuthProviderClient` must complete **before** opening a `TransactionTemplate` write transaction in `OAuthService` / `SessionService.issueExternalSession`.
   - **Zero positive caching of `AccessPolicy` authorization checks** — tenant/role/account status checks always query live PostgreSQL state.

4. **Zero-Skipped-Tests Gate**:
   - Zero `@Disabled`, `Assumptions`, `@EnabledIf`, or `@DisabledIf` annotations in `src/test/`.
   - Both Maven Surefire/Failsafe XML reports (`target/surefire-reports/*.xml`, `target/failsafe-reports/*.xml`) and build logs must show **0 failures, 0 errors, and 0 skipped tests** (`total > 0`, `failures == 0`, `errors == 0`, `skipped == 0`, `skipped_elements == 0`).

---

## 2. Group A Worker Topology & Shared-File Coordination

```text
feature/m11-backend-v1-release (plan commit)
  ├── m11-oauth-profile      (feature/m11-oauth-profile)
  ├── m11-project-lifecycle  (feature/m11-project-lifecycle)
  ├── m11-ops-backup-devops  (feature/m11-ops-backup-devops)
  ├── m11-ai-golden-evals    (feature/m11-ai-golden-evals)
  └── m11-uat-docs-v1        (feature/m11-uat-docs-v1)  [integrates after the 4 implementation branches]
```

> **Shared-File Coordination Rules:**
> 1. **`.github/workflows/ci.yml` & `.github/workflows/cd-aws-deploy.yml`**: Owned by `m11-ops-backup-devops` and `m11-ai-golden-evals`.
>    - `m11-ops-backup-devops` adds release/profile/ops-gate checks (e.g. invoking `infra/release/verify-release-v1.sh --ci` or non-docker config/profile assertions).
>    - `m11-ai-golden-evals` adds `python3 -m unittest discover -s tests/ai-evals -v` inside `infra-and-ai-verify` (`ci.yml`) and `verify-gates` (`cd-aws-deploy.yml`).
>    - Each worker edits only its own dedicated step/lines so merging into `feature/m11-backend-v1-release` has zero conflict.
> 2. **`tests/infra/test_infra_configs.py`**: Owned by `m11-ops-backup-devops` and `m11-ai-golden-evals`.
>    - Each worker appends disjoint `unittest` test methods on `InfraConfigTests` without modifying existing test methods or another worker's methods.
> 3. **`infra/release/verify-release-v1.sh`**: Created (`chmod +x`) by `m11-ops-backup-devops` with release-gate scaffolding (Maven verify + zero-skip XML gate, `tests/infra`, `tests/ai`, profile & exclusion checks), then extended/aligned by `m11-uat-docs-v1` (adding `tests/ai-evals`, OpenAPI/docs parity checks, and final v1.0 release verification flags) once the first 4 workers merge.
> 4. **`m11-uat-docs-v1` Merge Order**: `m11-uat-docs-v1` runs against / merges after `m11-oauth-profile`, `m11-project-lifecycle`, `m11-ops-backup-devops`, and `m11-ai-golden-evals` have landed on `feature/m11-backend-v1-release` so `Week11FinalBackendUatIntegrationTest`, OpenAPI specs, `README.md`, and `docs/backend/m11-v1-release-notes.md` reflect the exact integrated APIs and behaviors.

---

## 3. Worker-by-Worker File Scope & Implementation Specifications

### 3.1 `m11-oauth-profile` (`feature/m11-oauth-profile`)

- **Allowed Files**:
  - `src/main/java/com/project/devsphere/identity/application/OAuthProperties.java` (new)
  - `src/main/java/com/project/devsphere/identity/api/OAuthConfiguration.java` (or `identity/application/OAuthConfiguration.java`, new)
  - `src/main/java/com/project/devsphere/identity/infrastructure/OAuthProviderClient.java` (new)
  - `src/main/java/com/project/devsphere/identity/application/OAuthStateStore.java` (new)
  - `src/main/java/com/project/devsphere/identity/infrastructure/persistence/OAuthAccountRepository.java` (existing, add query methods)
  - `src/main/java/com/project/devsphere/identity/application/OAuthException.java` (new)
  - `src/main/java/com/project/devsphere/identity/application/OAuthService.java` (new)
  - `src/main/java/com/project/devsphere/identity/application/UserProfileService.java` (new)
  - `src/main/java/com/project/devsphere/identity/application/SessionService.java` (add `issueExternalSession`)
  - `src/main/java/com/project/devsphere/identity/api/OAuthController.java` (new)
  - `src/main/java/com/project/devsphere/identity/api/UserProfileController.java` (new)
  - `src/main/java/com/project/devsphere/identity/api/SessionSecurityConfiguration.java`
  - `src/main/java/com/project/devsphere/identity/api/PublicEndpointRateLimitFilter.java`
  - `src/main/resources/application.properties`
  - `.env.example`
  - `src/test/java/com/project/devsphere/OAuthAndUserProfileIntegrationTest.java` (new)
- **Exclusions**: `pom.xml`, `frontend/**`, `compose.prod.yaml`, `src/main/resources/db/migration/**`, `application-{local,staging,prod}.properties`, `Project*`, `OperationsAdmin*`, `Ai*`, `.github/**`, `infra/**`, `docs/**`.
- **Specifications**:
  1. **Security Chain & Rate Limit Wiring (`SessionSecurityConfiguration`, `PublicEndpointRateLimitFilter`)**:
     - Fix existing `BEARER_ENDPOINTS` gap: include `/api/v1/notifications/**`, `/api/v1/users/me/**`, and `GET /api/v1/auth/github/start` (and `GET /api/v1/users/me`) in `BEARER_ENDPOINTS` so `SessionBearerAuthenticationFilter` authenticates Bearer tokens on those paths instead of hitting `.requestMatchers("/api/**").denyAll()`.
     - Wire CSRF ignoring matchers as appropriate for Bearer-authenticated mutating endpoints (`/api/v1/notifications/**`, `/api/v1/users/me/**`) while preserving CSRF enforcement on cookie-based auth flows (`/api/v1/auth/login`, `/refresh`, `/logout`).
     - Permit public OAuth handshake endpoints in `authorizeHttpRequests`:
       - `GET /api/v1/auth/google/start` (`permitAll`)
       - `GET /api/v1/auth/google/callback` (`permitAll`)
       - `GET /api/v1/auth/github/callback` (`permitAll`)
       - `GET /api/v1/auth/github/start` (`authenticated` via `BEARER_ENDPOINTS` — used by logged-in users to link their GitHub identity into `oauth_accounts` so `V006` `ds_review_evidence` allows Human PR `PASS` reviews!).
     - Extend `PublicEndpointRateLimitFilter` `AUTH_PUBLIC_ENDPOINTS` to rate-limit `/api/v1/auth/google/start`, `/api/v1/auth/google/callback`, and `/api/v1/auth/github/callback` (`GET`) against brute-force/callback flooding, preserving both `4-arg` and `5-arg` constructors.
  2. **OAuth2 Configuration, State Store & SSRF-Safe Client (`OAuthProperties`, `OAuthConfiguration`, `OAuthStateStore`, `OAuthProviderClient`, `OAuthException`)**:
     - `OAuthProperties` (`@ConfigurationProperties(prefix = "devsphere.auth.oauth")`): provider enablement, client IDs/secrets (via env placeholders only), redirect URIs, authorize/token/userinfo endpoints, `allowLoopback` (`false` by default in prod, configurable for WireMock/MockWebServer tests), and state TTL.
     - `OAuthStateStore`: cryptographic PKCE/state + nonce store (Redis-backed when enabled via `RedisRespClient` with bounded in-memory fallback, single-use `consume()` preventing replay, short TTL e.g. 10 minutes). For GitHub account-linking (`GET /api/v1/auth/github/start`), bind the authenticated `userId` into the signed/stored state payload.
     - `OAuthProviderClient`: JDK `HttpClient` with strict timeouts (`connectTimeout`, `requestTimeout`), bounded response size, and SSRF URL validation (rejecting non-HTTPS / loopback / private IP ranges unless `allowLoopback` is explicitly enabled for local test stubs). Never embed real client secrets in code.
  3. **OAuth2 Flows & External Session Issuance (`OAuthService`, `OAuthAccountRepository`, `OAuthController`, `SessionService.issueExternalSession`)**:
     - `OAuthAccountRepository`: add lookup methods (`findByProviderAndProviderSubject`, `findByUserIdAndProvider`, `findAllByUserId`) mapped to `oauth_accounts` (`V001`: `UNIQUE (provider, provider_subject)`, `UNIQUE (user_id, provider)`).
     - **Google Login/Signup (`GET /api/v1/auth/google/start`, `GET /api/v1/auth/google/callback`)**:
       - `start`: generates state + PKCE challenge, stores state, returns/redirects to Google authorization URL (`302` or JSON redirect URL per query/header contract; document clearly).
       - `callback`: validates `state`, exchanges code for token/profile **outside** any DB transaction, enforces verified email & active account status (`LOCKED` -> `423 ACCOUNT_LOCKED`), finds or creates `User` (`status = 'ACTIVE'`, `email_verified_at = now()`) + `OAuthAccount(provider = GOOGLE)` (rejecting conflicting linkage with `409`), and calls `SessionService.issueExternalSession(userId)` to issue a real `auth_sessions` row + JWT access token + `__Secure-devsphere-refresh` HttpOnly cookie (`Cache-Control: no-store`).
     - **GitHub Identity Linkage (`GET /api/v1/auth/github/start`, `GET /api/v1/auth/github/callback`)**:
       - `start`: requires authenticated Bearer principal (`AccessPolicy#requireAuthenticatedUser`), binds `principal.userId()` to state, initiates GitHub OAuth authorize flow.
       - `callback`: consumes state + verifies bound `userId`, exchanges code for GitHub user profile (`id` as `provider_subject`, `login` as `provider_login`) outside DB TX, rejects if that GitHub `provider_subject` is already linked to a different user (`409`), and upserts/links `OAuthAccount(provider = GITHUB, providerSubject, providerLogin)` so `V006` `ds_review_evidence` recognises the user's GitHub identity.
     - `SessionService.issueExternalSession(UUID userId)`: preserves `4-arg` and `5-arg @Autowired` constructors; locks user row (`SELECT status FROM users WHERE id = ? FOR UPDATE`), validates `ACTIVE` status (never bypassing `LOCKED`/`PENDING`), inserts `auth_sessions` with generated refresh family + digest, and returns `Attempt(SUCCESS, issuedAccess, rawRefresh, refreshExpiresAt)`.
  4. **User Profile Endpoints (`UserProfileService`, `UserProfileController`)**:
     - `GET /api/v1/users/me`: returns authenticated user profile (`userId`, `email`, `displayName`, `avatarKey`, `systemRole`, `status`, `emailVerifiedAt`, linked `oauthAccounts` summary `[provider, providerLogin, linkedAt]` — never secrets).
     - `PATCH /api/v1/users/me`: updates `displayName` / `avatarKey` with optimistic locking / validation (`Cache-Control: no-store`).
     - `DELETE /api/v1/users/me/oauth/{provider}` (or unlink endpoint under `/api/v1/users/me/**`): safely unlinks `GOOGLE`/`GITHUB` if user still has another auth method (`password_hash` or another linked OAuth provider), preventing account lockout.
  5. **Config & Integration Tests (`application.properties`, `.env.example`, `OAuthAndUserProfileIntegrationTest`)**:
     - Add `devsphere.auth.oauth.*` placeholders to `application.properties` and document env vars in `.env.example` (empty/placeholder values only, zero secret literals).
     - `OAuthAndUserProfileIntegrationTest`: Testcontainers PostgreSQL + local stub HTTP server (`allow-loopback=true` test property) testing Google OAuth login/account creation + session cookie/JWT, locked-account rejection (`423`), replay/expired state rejection, authenticated GitHub OAuth linkage storing `provider_login`, `GET/PATCH /api/v1/users/me`, `GET /api/v1/notifications` returning `200` for Bearer user, and rate limiting.

---

### 3.2 `m11-project-lifecycle` (`feature/m11-project-lifecycle`)

- **Allowed Files**:
  - `src/main/java/com/project/devsphere/project/api/dto/HoldProjectRequest.java` (new)
  - `src/main/java/com/project/devsphere/project/api/dto/CompleteProjectRequest.java` (new)
  - `src/main/java/com/project/devsphere/project/api/dto/ArchiveProjectRequest.java` (new)
  - `src/main/java/com/project/devsphere/project/application/ProjectService.java`
  - `src/main/java/com/project/devsphere/project/api/ProjectController.java`
  - `src/test/java/com/project/devsphere/ProjectLifecycleAndLockedPmIntegrationTest.java` (new)
- **Exclusions**: `pom.xml`, `frontend/**`, `compose.prod.yaml`, `src/main/resources/db/migration/**`, `Project.java`, `ProjectRoleService.java`, `AccountAdministration*`, `Session*`, `Operations*`, `docs/**`.
- **Specifications**:
  1. **Lifecycle Request DTOs (`HoldProjectRequest`, `CompleteProjectRequest`, `ArchiveProjectRequest`)**:
     - Record DTOs carrying optional `Long expectedVersion` (and optional `String reason` where helpful for audit metadata, validated for length/non-secret hygiene).
  2. **Read-Only Transaction Hygiene & Lifecycle Transitions (`ProjectService`)**:
     - Preserve `7-arg` and `8-arg @Autowired` constructors unchanged.
     - Add `@Transactional(readOnly = true)` `listProjectResponses(SessionService.Principal principal, UUID workspaceId)` and `getProjectResponse(SessionService.Principal principal, UUID workspaceId, UUID projectId)` (wrapping `listProjects`/`getProject` + `toResponse` cleanly inside a read-only transaction so Hibernate avoids extra version-check queries).
     - Implement `holdProject`, `completeProject`, and `archiveProject` respecting **authority separation (`OWNER` vs `PM`)** and **`V006` triggers**:
       - **Authority & Allowed Transitions**:
         - `holdProject` (`ACTIVE` -> `ON_HOLD`): permitted for active `PM` **or** workspace `OWNER` (`AccessPolicy`: check `requireProjectRole(..., PM)` or `requireWorkspaceOwner(...)`, verifying project belongs to `workspaceId`). Note: `ds_user_lock()` in `V006` also moves `ACTIVE` projects to `ON_HOLD` when the PM user is locked.
         - `completeProject` (`ACTIVE` -> `COMPLETED`, or `ON_HOLD` -> `COMPLETED` per spec): guarded by `PM` or `OWNER` (document exact role rule clearly: `PM` or `OWNER` — verify no open `ACTIVE` sprints / unresolved completion blockers if required by domain invariants, or cleanly transition while respecting `V006` `ds_project_invariants()`, `ds_touch_version()`, and `ds_audit_change()`).
         - `archiveProject` (`COMPLETED` / `ON_HOLD` / `PLANNING` -> `ARCHIVED`, rejecting direct `ACTIVE -> ARCHIVED` unless held/completed first, or explicit `409/422`): guarded by workspace `OWNER` (`accessPolicy.requireWorkspaceOwner(principal, workspaceId)`), because archiving a project is a workspace-level lifecycle termination owned by `OWNER` (while `PM` manages active execution). Reject `PM`-only non-owner callers with `403 ACCESS_DENIED`.
       - **Optimistic Locking & `V006` Compatibility**:
         - Enforce `expectedVersion` check (`WorkspaceProjectException.planStale(...)` HTTP `409` on mismatch).
         - Call `setAuditActor(principal.userId())` (`SELECT set_config('devsphere.actor_id', ?, true)`) before updating `projects` so `V006` `ds_audit_change()` records the real `actor_id` in `audit_logs`.
         - Note `V006` `ds_project_invariants()` (`ACTIVE` project requires 1 eligible `PM`): when a `PM` user is `LOCKED` via `AccountAdministrationService`, `V006` `ds_user_lock()` puts `ACTIVE` projects into `ON_HOLD` and revokes `auth_sessions`; recovery (`Part H5`) requires the workspace `OWNER` to nominate a new `PM` via `ProjectRoleController` (`ds_propose_pm_assignment`), the candidate to accept (`ds_accept_pm_assignment`), and the new `PM` (or `OWNER` -> new `PM`) to reactivate the project (`POST .../activate`). Ensure `holdProject`, `completeProject`, `archiveProject`, and `activateProject` interoperate seamlessly with `V006` triggers and call `evictProjectCaches(projectId)`.
       - Reject invalid state transitions (e.g., mutating `ARCHIVED` project, completing `PLANNING` project) with `WorkspaceProjectException.invalidStateTransition(...)` (`409`) or `activationPreconditionFailed(...)` (`422`).
  3. **Controller Endpoints (`ProjectController`)**:
     - Update `listProjects` and `getProject` to call `projectService.listProjectResponses(...)` / `projectService.getProjectResponse(...)`.
     - Add:
       - `POST /api/v1/workspaces/{workspaceId}/projects/{projectId}/hold`
       - `POST /api/v1/workspaces/{workspaceId}/projects/{projectId}/complete`
       - `POST /api/v1/workspaces/{workspaceId}/projects/{projectId}/archive`
     - All endpoints return `CacheControl.noStore()` and preserve existing RFC 7807 `ProblemDetail` exception handlers.
  4. **Integration Tests (`ProjectLifecycleAndLockedPmIntegrationTest`)**:
     - Testcontainers PostgreSQL test covering:
       - Full lifecycle transitions (`PLANNING -> ACTIVE -> ON_HOLD -> ACTIVE -> COMPLETED -> ARCHIVED`) + invalid transition rejections + optimistic lock conflicts (`409 PLAN_STALE`).
       - Strict RBAC matrix: `OWNER` vs `PM` vs `DEVELOPER` vs `CLIENT` vs cross-tenant user (`403 ACCESS_DENIED`).
       - **Part H5 Locked-PM Handover Recovery**: active project with locked PM -> `V006` `ds_user_lock()` transitions project to `ON_HOLD` and revokes PM sessions -> `activateProject` fails until valid PM exists -> `OWNER` nominates replacement `PM` -> replacement `PM` accepts -> replacement `PM` reactivates project (`ON_HOLD -> ACTIVE`) -> project completes (`COMPLETED`) and `OWNER` archives (`ARCHIVED`).

---

### 3.3 `m11-ops-backup-devops` (`feature/m11-ops-backup-devops`)

- **Allowed Files**:
  - `src/main/java/com/project/devsphere/operations/api/dto/BackupStatusResponse.java` (new)
  - `src/main/java/com/project/devsphere/operations/api/dto/RetentionPurgeResponse.java` (new)
  - `src/main/java/com/project/devsphere/operations/application/OperationsAdminService.java`
  - `src/main/java/com/project/devsphere/operations/api/OperationsAdminController.java`
  - `src/main/resources/application-local.properties` (new)
  - `src/main/resources/application-staging.properties` (new)
  - `src/main/resources/application-prod.properties`
  - `infra/release/verify-release-v1.sh` (new, `chmod +x`)
  - `.github/workflows/ci.yml` (release/profile/ops gate steps only)
  - `.github/workflows/cd-aws-deploy.yml` (release/profile/ops gate steps only)
  - `tests/infra/test_infra_configs.py` (backup/retention/profiles/release-script test methods only)
  - `src/test/java/com/project/devsphere/BackupAdminAndRetentionIntegrationTest.java` (new)
- **Exclusions**: `pom.xml`, `frontend/**`, `compose.prod.yaml`, `src/main/resources/db/migration/**`, `application.properties`, `.env.example`, `OAuth*`, `Project*`, `tests/ai-evals/**`, `docs/**`.
- **Specifications**:
  1. **Operations Admin Backup & Retention DTOs (`BackupStatusResponse`, `RetentionPurgeResponse`)**:
     - `BackupStatusResponse`: backup directory configured flag, latest backup filename (no sensitive host secrets), latest backup timestamp, age in seconds, max allowed age hours, SHA-256 checksum presence, `.meta.json` metadata presence/validity, table count / health status (`HEALTHY`/`STALE`/`MISSING`/`UNCONFIGURED`), and `capturedAt`.
     - `RetentionPurgeResponse`: retention window days applied, dry-run flag, per-table deleted row counts (`authSessionsDeleted`, `authTokensDeleted`, `backgroundJobsDeleted`, `notificationsDeleted`, `githubEventsDeleted`), explicit confirmation of preserved immutable tables (`audit_logs`, `schedule_versions`, `schedule_entries`), and `executedAt`.
  2. **Operations Admin Service & Controller (`OperationsAdminService`, `OperationsAdminController`)**:
     - **Preserve all legacy constructors** on `OperationsAdminService` (`6-arg`, `7-arg`, `8-arg`, `9-arg @Autowired`) and `OperationsAdminController` (`2-arg`, `5-arg @Autowired`). Inject optional backup properties (`devsphere.backup.directory`, `devsphere.backup.max-age-hours`) cleanly (via setter `@Autowired(required = false)` or `@Value` in an `@Autowired` constructor / `Environment` lookup without breaking existing constructors).
     - `GET /api/v1/admin/operations/backups`: guarded by `ROLE_ADMIN` + `AccessPolicy#requireSystemAdmin`, `Cache-Control: no-store`. Inspects configured backup directory & latest `BACKUP_CHECK` job state in `background_jobs` + live table count without executing arbitrary shell commands.
     - `POST /api/v1/admin/operations/backups/verify`: guarded by `ROLE_ADMIN` + `AccessPolicy#requireSystemAdmin`, `Cache-Control: no-store`. Executes/enqueues synchronous or bounded verification (validating DB readiness, table count `>= 36`, backup artifact presence/freshness/checksums when configured, recording `BACKUP_VERIFIED` audit log entry, and returning `BackupStatusResponse`).
     - `POST /api/v1/admin/operations/maintenance/purge-expired`: guarded by `ROLE_ADMIN` + `AccessPolicy#requireSystemAdmin`, `Cache-Control: no-store`, accepts optional query/body parameters (`retentionDays` bounded e.g. `>= 7 && <= 3650`, `dryRun` boolean).
       - Purges **only** expired/ephemeral records older than cutoff (e.g., expired/revoked `auth_sessions` past expiry, used/expired `auth_tokens`, completed/failed `background_jobs` past retention, read `notifications` past retention, processed `github_events` past retention).
       - **STRICTLY PRESERVES** `audit_logs`, `schedule_versions`, and `schedule_entries` (all protected by `V006` `ds_immutable()` triggers — never issue `DELETE` on these tables!).
       - Records `MAINTENANCE_RETENTION_PURGED` in `audit_logs`.
  3. **Environment Profiles (`application-local.properties`, `application-staging.properties`, `application-prod.properties`)**:
     - `application-local.properties`: safe local dev defaults (`devsphere.auth.oauth.allow-loopback=true` or local overrides, zero secrets).
     - `application-staging.properties`: staging profile aligning production-like SSRF/Actuator security (`devsphere.auth.oauth.allow-loopback=false`, `devsphere.ai.allow-loopback-self-host=false`, `devsphere.github.app.allow-loopback-api=false`, `devsphere.seed.demo.enabled=false`).
     - `application-prod.properties`: add `devsphere.auth.oauth.allow-loopback=false` alongside existing `devsphere.ai.allow-loopback-self-host=false` and `devsphere.github.app.allow-loopback-api=false`.
  4. **Release Gate Script (`infra/release/verify-release-v1.sh`, `chmod +x`)**:
     - Executable bash script (`set -euo pipefail`) implementing repeatable v1.0 release verification: checks JDK 27 / Maven `./mvnw -B verify` + zero-skip XML gate, `python3 -m unittest discover -s tests/infra -v`, `tests/ai`, exclusion diff checks, profile invariants (`allow-loopback=false` in prod/staging), and secret-hygiene scan (`bash -n` clean).
  5. **CI/CD, Infra Tests & Integration Tests**:
     - Update `.github/workflows/ci.yml` and `.github/workflows/cd-aws-deploy.yml` (disjoint steps) to validate `application-{local,staging,prod}.properties` and run `infra/release/verify-release-v1.sh` static/config verification checks.
     - Add disjoint `unittest` methods in `tests/infra/test_infra_configs.py` verifying `application-{local,staging,prod}.properties` (`devsphere.auth.oauth.allow-loopback=false` in staging & prod), `infra/release/verify-release-v1.sh` executable + syntax + gate checks, and CI/CD workflow updates.
     - Add `BackupAdminAndRetentionIntegrationTest`: verifies `GET /backups`, `POST /backups/verify`, `POST /maintenance/purge-expired` (`dryRun=true` vs `dryRun=false`), RBAC (`401`/`403` for non-admin), `Cache-Control: no-store`, audit log recording, expired session/token/job deletion, and **100% preservation of `audit_logs`, `schedule_versions`, and `schedule_entries`**.

---

### 3.4 `m11-ai-golden-evals` (`feature/m11-ai-golden-evals`)

- **Allowed Files**:
  - `tests/ai-evals/__init__.py` (new)
  - `tests/ai-evals/golden_dataset.json` (new)
  - `tests/ai-evals/test_ai_golden_evals.py` (new)
  - `src/test/java/com/project/devsphere/AiGoldenEvalSuiteIntegrationTest.java` (new)
  - `.github/workflows/ci.yml` (AI golden evals CI step only)
  - `.github/workflows/cd-aws-deploy.yml` (AI golden evals CD gate step only)
  - `tests/infra/test_infra_configs.py` (AI golden evals CI/CD & dataset assertion methods only)
- **Exclusions**: `pom.xml`, `frontend/**`, `compose.prod.yaml`, `src/main/resources/db/migration/**`, all `src/main/java/**` production code (unless explicitly approved; evaluation suite tests existing `AiValidationGate` and `AiJobService` contract as-is!), `docs/**`.
- **Specifications**:
  1. **Golden Dataset (`tests/ai-evals/golden_dataset.json`)**:
     - Contains **>= 20 curated evaluation cases** spanning **all 8 `AiJob.JobType` values**:
       1. `REQUIREMENT_PLAN` (valid plan, non-positive estimate rejection, dependency cycle rejection, hallucinated UUID rejection)
       2. `PUSH_REVIEW` (valid findings within `diffFiles`/line bounds, out-of-bounds line number / unknown file rejection)
       3. `PR_REVIEW` (valid findings, out-of-diff file path rejection, hallucinated work-item UUID rejection)
       4. `PROGRESS_EXPLAIN` (valid grounded explanation, hallucinated UUID rejection)
       5. `ALERT_EXPLAIN` (valid grounded alert explanation, empty/malformed output rejection)
       6. `CHAT_ANSWER` (valid grounded chat response, hallucinated entity UUID rejection)
       7. `REPORT_SUMMARY` (valid ground-truth `metrics` match, mismatched metric -> `NEEDS_REVIEW` rejection)
       8. `AI_CRITIQUE` (valid critique output, hallucinated reference rejection)
     - Each case specifies `id`, `jobType`, `expectedValid`, `expectedValidationStatus` (`VALID`, `INVALID`, `NEEDS_REVIEW`), `inputRefs`, `outputJson`, `seedRequirements` (entities/metrics needed in PostgreSQL), and `expectedErrorSubstring` (when invalid). Zero secret literals in dataset fixtures.
  2. **Python Golden Dataset Schema & Structural Suite (`tests/ai-evals/__init__.py`, `tests/ai-evals/test_ai_golden_evals.py`)**:
     - Standard-library `unittest` suite validating `golden_dataset.json`:
       - Parses cleanly, contains `>= 20` unique case IDs, covers all 8 `AiJob.JobType`s (`REQUIREMENT_PLAN`, `PUSH_REVIEW`, `PR_REVIEW`, `PROGRESS_EXPLAIN`, `ALERT_EXPLAIN`, `CHAT_ANSWER`, `REPORT_SUMMARY`, `AI_CRITIQUE`).
       - Includes both positive (`VALID`) and negative/adversarial (`INVALID` / `NEEDS_REVIEW`) cases for hallucinated UUIDs, dependency cycles, non-positive estimates, out-of-bounds diff findings, and report metric mismatches.
       - Zero secret patterns in `golden_dataset.json`.
  3. **Java Live PostgreSQL Golden Eval Integration Test (`AiGoldenEvalSuiteIntegrationTest`)**:
     - Loads `tests/ai-evals/golden_dataset.json` directly against live Testcontainers PostgreSQL + `AiValidationGate` + `AiJobService` (`1-arg` `AiValidationGate` contract preserved!).
     - Seeds real workspace, project, work items, milestones, alerts, sprints, and members into PostgreSQL per case, executes every golden dataset case through `AiValidationGate#validate(...)` (and `AiJobService#createJob(...)` / `completeJob(...)`), and asserts 100% accuracy (`expectedValid`, `expectedValidationStatus`, and `validationReport` fields) across all >= 20 cases and all 8 `AiJob.JobType`s.
  4. **CI/CD & Infra Test Wiring**:
     - Add `python3 -m unittest discover -s tests/ai-evals -v` to `infra-and-ai-verify` in `.github/workflows/ci.yml` and `verify-gates` in `.github/workflows/cd-aws-deploy.yml`.
     - Add disjoint `unittest` method(s) in `tests/infra/test_infra_configs.py` verifying `tests/ai-evals/golden_dataset.json` (>= 20 cases, all 8 job types) and CI/CD execution of `tests/ai-evals`.

---

### 3.5 `m11-uat-docs-v1` (`feature/m11-uat-docs-v1`)

- **Allowed Files**:
  - `src/test/java/com/project/devsphere/Week11FinalBackendUatIntegrationTest.java` (new)
  - `docs/database.md` (new)
  - `docs/api.md` (new)
  - `docs/backend/m11-v1-release-notes.md` (new)
  - `docs/api/operations-admin.openapi.yaml`
  - `docs/api/workspace-project.openapi.yaml`
  - `docs/backend/sessions-openapi.yaml`
  - `docs/architecture.md`
  - `docs/deployment.md`
  - `docs/demo-guide.md`
  - `README.md`
  - `infra/release/verify-release-v1.sh` (final alignment with AI evals & docs/OpenAPI checks)
- **Exclusions**: `pom.xml`, `frontend/**`, `compose.prod.yaml`, `src/main/resources/db/migration/**`, `src/main/java/**`, `tests/ai-evals/**`, `.env`, `*render*`.
- **Specifications**:
  1. **End-to-End 7-Role UAT Suite (`Week11FinalBackendUatIntegrationTest`)**:
     - Testcontainers PostgreSQL + mock/stub local OAuth & AI/GitHub endpoints verifying all **7 roles** (`SYSTEM_ADMIN`, `WORKSPACE_OWNER`, `PM`, `DEVELOPER` [author], `DEVELOPER` [independent reviewer], `CLIENT`, `VIEWER`) end-to-end across M1–M11 flows:
       - Google OAuth2 login & `GET/PATCH /api/v1/users/me` profile check.
       - Workspace creation (`OWNER`), project creation, invitation & multi-role onboarding (`PM`, 2 `DEVELOPER`s, `CLIENT`, `VIEWER`).
       - Requirements, work items, sprint activation, GitHub repo connection & PR activity for Developer A (`author`).
       - **Real `V006` `ds_review_evidence` Human PR Review**: Independent Developer B links GitHub OAuth identity via `/api/v1/auth/github/start` -> `/callback` (`oauth_accounts` `provider = 'GITHUB'`), then submits Human PR `PASS` review (proving `ds_review_evidence` rejects unlinked or author-self-review and passes independent linked reviewer).
       - **Notifications HTTP 200**: Verify `GET /api/v1/notifications`, `PATCH /{id}/read`, and `POST /read-all` return HTTP `200` with Bearer auth (`SessionSecurityConfiguration` fix verified).
       - **Part H5 Locked-PM Recovery**: `SYSTEM_ADMIN` locks active `PM` -> `V006` `ds_user_lock()` transitions project to `ON_HOLD` and revokes PM sessions -> `OWNER` nominates replacement `PM` -> replacement `PM` accepts -> project reactivated (`ACTIVE`).
       - **Project Completion & Archival**: `ACTIVE -> COMPLETED -> ARCHIVED` (verifying `OWNER` vs `PM` authority and immutable archived state).
       - **Admin Backup & Retention**: `SYSTEM_ADMIN` calls `GET /api/v1/admin/operations/backups`, `POST /backups/verify`, and `POST /maintenance/purge-expired` confirming expired session/token cleanup and full preservation of `audit_logs`, `schedule_versions`, and `schedule_entries`.
  2. **Unified Architecture, Database, API & Release Documentation**:
     - `docs/database.md`: authoritative single-entry database guide summarizing the 36 tables, 10 Flyway migrations (`V001..V010`), `V006` triggers (`ds_user_lock`, `ds_review_evidence`, `ds_immutable`, `ds_project_invariants`, `ds_proposal_guard`, `ds_deadline_guard`), GiST constraints, and links to `docs/database/data-dictionary.md`, `decisions.md`, and ER diagrams.
     - `docs/api.md`: authoritative API index linking all OpenAPI 3.1.0 specs (`docs/api/*.openapi.yaml` and `docs/backend/sessions-openapi.yaml`), auth/CSRF/Bearer rules, OAuth2 endpoints, project lifecycle endpoints, and admin backup/retention/resilience endpoints.
     - Update OpenAPI specs (`docs/backend/sessions-openapi.yaml` for OAuth2 + `/users/me*`, `docs/api/workspace-project.openapi.yaml` for `/hold`, `/complete`, `/archive`, `docs/api/operations-admin.openapi.yaml` for `/backups`, `/backups/verify`, `/maintenance/purge-expired`) so every new M11 endpoint and `ProblemDetail` response is documented.
     - Update `docs/architecture.md`, `docs/deployment.md`, `docs/demo-guide.md`, and `README.md` to reflect Milestone 11 v1.0 completion, all 7 roles, OAuth2/profile, project lifecycle, backup/retention admin, AI golden evals, and final test counts observed at verification time.
     - Author `docs/backend/m11-v1-release-notes.md` summarizing Milestone 11 v1.0 release capabilities, SLAs, security/schema invariants, and verified gate outputs.
     - Align `infra/release/verify-release-v1.sh` to include `tests/ai-evals` and verify presence of `docs/database.md`, `docs/api.md`, `docs/backend/m11-v1-release-notes.md`, and updated OpenAPI specs.

---

## 4. Acceptance Criteria & Mandatory Release Verification Gates

### Functional & Security SLAs
- **OAuth2 & Profile Security**: PKCE/state single-use protection, SSRF URL guard (`allow-loopback=false` in `staging`/`prod`), zero leaked tokens/secrets in logs/responses, `GET /api/v1/notifications` returns `200` for valid Bearer tokens, and GitHub OAuth linkage satisfies `V006` `ds_review_evidence`.
- **Project Lifecycle & Part H5**: `hold`, `complete`, `archive` enforce `OWNER` vs `PM` separation, optimistic locking (`409 PLAN_STALE`), `devsphere.actor_id` audit attribution, and seamless locked-PM handover recovery.
- **Backup & Retention Admin**: `GET /backups`, `POST /backups/verify`, and `POST /maintenance/purge-expired` require `ROLE_ADMIN`, emit `Cache-Control: no-store`, record `audit_logs`, and **never** delete from `audit_logs`, `schedule_versions`, or `schedule_entries`.
- **AI Golden Evals**: `>= 20` cases covering all **8** `AiJob.JobType`s pass 100% in both Python (`tests/ai-evals`) and live PostgreSQL Java integration tests (`AiGoldenEvalSuiteIntegrationTest`).

### Mandatory Verification Commands (Run Before Final Approval)
1. **Backend Full Verify (JDK 27, Local Maven Repo, Ephemeral Signing Key)**:
   ```bash
   AUTH_SESSION_SIGNING_KEY="$(openssl rand -base64 32 | tr -d '\n')" \
   JAVA_HOME=/Users/ProM2/Documents/devsphere/.tools/jdk-27/Contents/Home \
   ./mvnw -B -Dmaven.repo.local=/Users/ProM2/Documents/devsphere/.tools/m2/repository verify
   ```
   - Inspect `target/surefire-reports/*.xml` and `target/failsafe-reports/*.xml`: **0 failures, 0 errors, 0 `<skipped` tags**.
   - Confirm `DevsphereApplicationTests#migratesThirtySixTablesAndValidatesEveryJpaEntity` passes.
   - Confirm zero `@Disabled`, `Assumptions`, `@EnabledIf`, `@DisabledIf` in `src/test/`.
2. **Infrastructure, AI Workflow & AI Golden Eval Tests**:
   ```bash
   python3 -m unittest discover -s tests/infra -v
   python3 -m unittest discover -s tests/ai -v
   python3 -m unittest discover -s tests/ai-evals -v
   ```
3. **v1.0 Release Gate Script**:
   ```bash
   ./infra/release/verify-release-v1.sh
   ```
4. **Frontend & E2E Checks (`AGENTS.md`, Unmodified Scope)**:
   ```bash
   npm --prefix frontend test
   npm --prefix frontend run lint
   npm --prefix frontend run build
   npm --prefix frontend run test:e2e -- --forbid-only
   ```
   *(Note: Frontend E2E uses mock authentication per `AGENTS.md`.)*
5. **Secret Hygiene & Exclusion Gate**:
   - Zero hardcoded API tokens, OAuth client secrets, Base64 keys, default/demo passwords, PEM private keys, or AWS access key IDs in committed files (Zero-GitGuardian gate).
   - `git diff --name-only 41a9e7882dbed904a738f2a1664aa8bb5683b6cb..HEAD -- frontend/ compose.prod.yaml pom.xml src/main/resources/db/migration/ .env '*render*'` is empty.
