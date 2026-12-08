# DevSphere Week 9 (Milestone 9) — Admin Console, Redis Cache, CP-SAT Optimization & Security Hardening Plan

**Branch:** `feature/m9-backend-release` (base commit `99e078d` on `origin/main`, incorporating all Week 8 backend features)  
**Lead:** `m9-dev-lead`  
**Execution Model:** Sequential 5-branch chained implementation (`workspace: "inherit"`), followed by `--no-ff` integration into `feature/m9-backend-release` and independent QA/Security verification.

---

## 1. Non-Negotiable Constraints & Invariants

1. **Strict Scope Exclusions**:
   - **ZERO** edits under `frontend/**`.
   - **ZERO** edits to `compose.prod.yaml`.
   - **ZERO** Render.com files (`render.yaml` or any Render deployment manifests).
   - Verified via `git diff --name-only 99e078d..HEAD -- frontend/ compose.prod.yaml pom.xml src/main/resources/db/migration/` returning strictly empty.
2. **Database Schema, JPA Entity & Classpath Freeze**:
   - Keep **exactly 36** PostgreSQL base tables in `public` (excluding `flyway_schema_history`).
   - Keep **exactly 36** JPA `@Entity` classes in Hibernate's metamodel.
   - Keep **exactly 10** Flyway migrations (`V001..V010`).
   - **Do NOT modify `pom.xml`** (no new Maven dependencies; Spring Boot 4.1.2, OR-Tools `9.11.4210`, Spring Cache abstractions from `spring-context`, and JDK 27 standard sockets/APIs are already on the classpath).
   - `DevsphereApplicationTests#migratesThirtySixTablesAndValidatesEveryJpaEntity` must pass unmodified.
3. **PostgreSQL Secret-Free JSONB Guard (`V006`) & Secret Hygiene**:
   - Never read `.env`. Never hardcode secrets (`sk-*`, base64 keys, `Password123!`, raw signing keys, or Redis passwords) in code, tests, or docs.
   - Never persist secret-named JSON keys (`password`, `passwordHash`, `apiKey`, `accessToken`, `refreshToken`, `secret`, `privateKey`, `clientSecret`) into any PostgreSQL `jsonb` column guarded by `ds_json_has_secret`.
4. **Backward-Compatible Constructors & Transaction Hygiene**:
   - Preserve every existing public constructor on `AccountAdministrationService`, `AccountAdministrationController`, `OperationsAdminController`, `OperationsAdminService`, `RealtimeSessionRegistry`, `WebhookRetryJobHandler`, `CpmAnalyzer`, `WorkItemService`, `DependencyService`, `PlanProposalService`, `DefaultSchedulingSolver`, `SchedulingSolver`, `LoginAttemptLimiter`, and `SessionService` via `@Autowired` full constructors + delegating legacy constructors or `ObjectProvider<...>`.
   - **Zero external I/O (HTTP/Redis/SMTP) inside active `@Transactional` or `TransactionTemplate` write blocks.** Cache evictions and WebSocket disconnects triggered by DB mutations must execute in `TransactionSynchronization.afterCommit()` when transaction synchronization is active.
   - **Zero positive caching of `AccessPolicy` authorization decisions** — RBAC and session checks must always reflect live PostgreSQL state.
5. **Verification Command & Tooling**:
   - Run all Maven builds/tests sandboxed using local JDK 27 and local Maven repository with an ephemeral session signing key:
     ```bash
     AUTH_SESSION_SIGNING_KEY="$(openssl rand -base64 32 | tr -d '\n')" \
     JAVA_HOME=/Users/ProM2/Documents/devsphere/.tools/jdk-27/Contents/Home \
     ./mvnw -B -Dmaven.repo.local=/Users/ProM2/Documents/devsphere/.tools/m2/repository verify
     ```
   - Inspect Surefire/Failsafe XML reports and logs to confirm **0 failures, 0 errors, and 0 skipped tests** (no `@Disabled`, no `Assumptions`, no skipped required checks).

---

## 2. Chained Branch Topology

```text
feature/m9-backend-release (plan commit)
  └── feature/m9-admin-console        (Coder 1: Admin Console, Session Eviction & Webhook Dead-Letter Ops)
        └── feature/m9-redis-cache    (Coder 2: Classpath-Frozen RESP Redis Cache & Distributed Rate Limiter)
              └── feature/m9-cpsat-db-perf  (Coder 3: CP-SAT Optimization, CPM Cache & DB Query Performance)
                    └── feature/m9-sec-multitenant (Coder 4: Multi-Tenant Isolation & Security Hardening)
                          └── feature/m9-ops-docs-e2e (Coder 5: Ops Docs, OpenAPI, Telemetry & M9 E2E Suite)
                                └── git merge --no-ff -> feature/m9-backend-release
```

---

## 3. Inspected Integration Points (Week 8 Baseline)

| Component | Exact Path | Key Integration Role in Week 9 |
|---|---|---|
| `AccountAdministrationService` | `src/main/java/com/project/devsphere/administration/application/AccountAdministrationService.java` | Admin user search/status updates (`pg_advisory_xact_lock`, deterministic row locking) & audit log query/export; extend with user detail, system overview, and admin session revocation. |
| `AccountAdministrationController` | `src/main/java/com/project/devsphere/administration/api/AccountAdministrationController.java` | `/api/v1/admin/**` REST endpoints guarded by `AccessPolicy#requireSystemAdmin` with `Cache-Control: no-store`. |
| `OperationsAdminController` | `src/main/java/com/project/devsphere/operations/api/OperationsAdminController.java` | `/api/v1/admin/operations/**` console endpoints (legacy 2-arg constructor + `@Autowired` 5-arg constructor). |
| `RealtimeSessionRegistry` | `src/main/java/com/project/devsphere/realtime/application/RealtimeSessionRegistry.java` | Tracks `liveWebSocketSessions`, `sessionsById`, `sessionIdsByUser`, `sessionIdsByAuthSession`; enforces `maxSessionsPerUser`; exposes `disconnectAuthSession` & `disconnectUserFromWorkspace`. |
| `WebhookRetryJobHandler` | `src/main/java/com/project/devsphere/operations/application/handlers/WebhookRetryJobHandler.java` | Reprocesses `WEBHOOK_RETRY` jobs in `background_jobs` with `MAX_EVENT_ATTEMPTS = 5` and `NonRetryableJobException`. |
| `CpmAnalyzer` | `src/main/java/com/project/devsphere/monitoring/application/CpmAnalyzer.java` | Loads `work_items` & `work_item_dependencies` via `JdbcTemplate`, runs Kahn topological sort + forward/backward slack passes (`analyzeProject`). |
| `WorkItemService` | `src/main/java/com/project/devsphere/workitem/application/WorkItemService.java` | CRUD, assignment, status transitions, and soft delete on `work_items`; triggers CPM/project cache invalidation on commit and enforces workspace/project bounds. |
| `DependencyService` | `src/main/java/com/project/devsphere/workitem/application/DependencyService.java` | DAG dependency management on `work_item_dependencies`; triggers CPM/project cache invalidation on commit. |
| `PlanProposalService` | `src/main/java/com/project/devsphere/planning/application/PlanProposalService.java` | Draft/solve/approve/apply lifecycle on `plan_proposals`; consumes `SchedulingSolver` and batch-loads snapshot inputs. |
| `SchedulingSolver` (infra) | `src/main/java/com/project/devsphere/solver/infrastructure/SchedulingSolver.java` | `@Service("cpSatSchedulingSolver")` OR-Tools CP-SAT model builder/solver (`maxTimeSeconds <= 30`, `numWorkers <= 4`, `OperationsMetrics` telemetry). |
| `SchedulingSolver` (app) & `DefaultSchedulingSolver` | `src/main/java/com/project/devsphere/solver/application/SchedulingSolver.java`, `DefaultSchedulingSolver.java` | Solver interface & `@ConditionalOnMissingBean` greedy fallback. |

---

## 4. Branch-by-Branch Specifications

### Branch 1: `feature/m9-admin-console`
- **Base:** `feature/m9-backend-release`
- **Goals:**
  1. **System Admin User & Session Management (`administration`)**:
     - Extend `AccountAdministrationService` & `AccountAdministrationController` (preserving existing constructors) with:
       - `GET /api/v1/admin/users/{userId}`: returns `AdminUserResponse` + active session count / last activity summary without exposing token hashes.
       - `GET /api/v1/admin/users/{userId}/sessions`: lists active `auth_sessions` metadata (family ID, issued/expires timestamps, user agent/IP summary, never token hashes).
       - `POST /api/v1/admin/users/{userId}/revoke-sessions` (or `DELETE /api/v1/admin/users/{userId}/sessions`): revokes all active `auth_sessions` for the target user inside a short DB transaction, records an `AuditLogService` event (`ADMIN_USER_SESSIONS_REVOKED`), and disconnects active WebSocket sessions via `RealtimeSessionRegistry#disconnectAuthSession` inside `TransactionSynchronization.afterCommit()`.
       - `GET /api/v1/admin/overview`: consolidated system admin summary (user counts by status, workspace/project totals, active real-time WebSocket session/user counts from `RealtimeSessionRegistry`, background job queue counts).
  2. **Realtime Diagnostics & Webhook Dead-Letter Replay (`realtime`, `operations`)**:
     - Expose read-only observability counters on `RealtimeSessionRegistry`: `activeWebSocketSessionCount()`, `activeAuthenticatedSessionCount()`, `activeUserCount()`.
     - Extend `OperationsAdminController` & `OperationsAdminService` (preserving existing constructors) with:
       - `GET /api/v1/admin/operations/realtime`: returns active WebSocket/user connection metrics.
       - `POST /api/v1/admin/operations/jobs/{jobId}/requeue`: safely requeues dead-lettered / exhausted `FAILED` jobs (including `WEBHOOK_RETRY` jobs where `github_events.attempts >= MAX_EVENT_ATTEMPTS`), resetting bounded retry budget cleanly inside a single DB transaction and recording `AuditLogService` telemetry.
     - Verify `WebhookRetryJobHandler` handles requeued events idempotently without duplicate side effects when `process_status = 'DONE'`.
- **Allowed Files:**
  - `src/main/java/com/project/devsphere/administration/**`
  - `src/main/java/com/project/devsphere/operations/**`
  - `src/main/java/com/project/devsphere/realtime/application/RealtimeSessionRegistry.java`
  - `src/test/java/com/project/devsphere/administration/**`
  - `src/test/java/com/project/devsphere/operations/**`
  - `src/test/java/com/project/devsphere/realtime/**`
  - `src/test/java/com/project/devsphere/AccountAdministrationIntegrationTest.java`
  - `src/test/java/com/project/devsphere/OperationsAdminIntegrationTest.java`
  - `src/test/java/com/project/devsphere/AdminConsoleM9IntegrationTest.java` (new)
- **Exclusions:** `frontend/**`, `compose.prod.yaml`, `render.yaml`, `pom.xml`, `src/main/resources/db/migration/**`, any new `@Entity`.
- **Acceptance Criteria:**
  - All new `/api/v1/admin/**` endpoints reject non-`ADMIN` callers with `403 Forbidden`, return `Cache-Control: no-store`, and emit `AuditLogService` entries on state changes.
  - Revoking a user's sessions revokes `auth_sessions` in PostgreSQL and closes active STOMP/WebSocket sessions with `CloseStatus.POLICY_VIOLATION` after commit.
  - Requeuing a dead-lettered `WEBHOOK_RETRY` job allows `WebhookRetryJobHandler` to reprocess it cleanly.
  - Targeted test run + `AccountAdministrationIntegrationTest`, `OperationsAdminIntegrationTest`, `RealtimeSessionRegistryTest` pass with 0 skipped tests.

---

### Branch 2: `feature/m9-redis-cache`
- **Base:** `feature/m9-admin-console`
- **Design Constraint (`pom.xml` Frozen):** Because `pom.xml` must not be modified, implement a self-contained RESP2/RESP3 client over `java.net.Socket` (`com.project.devsphere.cache`) bridged to Spring Framework's `org.springframework.cache.CacheManager` (`spring-context`) with graceful in-memory fallback when `devsphere.redis.enabled=false` or Redis is unreachable.
- **Properties (`application.properties` & `application-prod.properties`):**
  - `devsphere.redis.enabled=${DEVSPHERE_REDIS_ENABLED:false}`
  - `devsphere.redis.host=${REDIS_HOST:localhost}`
  - `devsphere.redis.port=${REDIS_PORT:6379}`
  - `devsphere.redis.password=${REDIS_PASSWORD:}` (never hardcoded; `toString()` redacts password)
  - `devsphere.redis.connect-timeout-ms=1000`
  - `devsphere.redis.read-timeout-ms=1000`
  - `devsphere.redis.key-prefix=${DEVSPHERE_REDIS_PREFIX:devsphere:}`
  - `devsphere.cache.cpm-ttl-seconds=60`
- **Goals:**
  1. **RESP Client & Fail-Open Cache Layer (`com.project.devsphere.cache`)**:
     - `RedisProperties`: `@ConfigurationProperties(prefix = "devsphere.redis")` with redacted `toString()`.
     - `RespRedisClient`: thread-safe pooled/synchronized socket client supporting `PING`, `AUTH` (only when password is non-blank), `GET`, `SET` (`PX` ms TTL), `DEL`, `INCR`, `PEXPIRE`, and prefix key eviction, with strict connect/read timeouts and fail-open exception handling (never crashes request threads on transient Redis I/O failure).
     - `DevSphereCacheService` / `RedisBackedCacheManager` (implementing Spring `CacheManager` when enabled, or `ConcurrentMapCacheManager` fallback): tenant/project-namespaced keys, JSON/typed serialization, and post-commit eviction helper (`evictAfterCommit(...)` via `TransactionSynchronizationManager`).
     - `RedisHealthIndicator` (`@Component` in `cache` or `operations`): reports `UP` when `enabled=false` (detail `mode=disabled-in-memory`) or `PING -> PONG` succeeds, and `DEGRADED`/`DOWN` only when enabled and unreachable.
  2. **Distributed Rate Limiting & Read Caching**:
     - `LoginAttemptLimiter`: preserve existing constructors; add optional `ObjectProvider<DistributedRateLimiter>` (or `RedisRateLimiter`) using fixed-window `INCR` + `PEXPIRE` when Redis is enabled, falling back to the bounded `LinkedHashMap` limiter when disabled/unavailable.
     - `CpmAnalyzer`: add optional `ObjectProvider<ProjectCache>` (preserving `CpmAnalyzer(JdbcTemplate)`) to cache `CpmAnalysisResult` by `projectId` with bounded TTL and strict post-commit invalidation on project mutations.
     - `OperationsMetrics`: record bounded cache hit/miss/eviction/fallback counters (`devsphere.cache.requests` with bounded tags `cache`, `outcome`).
     - **Explicit Invariant:** Never cache `AccessPolicy` authorization checks or raw credentials/tokens.
- **Allowed Files:**
  - `src/main/resources/application.properties`
  - `src/main/resources/application-prod.properties`
  - `src/main/java/com/project/devsphere/cache/**` (new package; NO `@Entity`)
  - `src/main/java/com/project/devsphere/identity/application/LoginAttemptLimiter.java`
  - `src/main/java/com/project/devsphere/monitoring/application/CpmAnalyzer.java`
  - `src/main/java/com/project/devsphere/operations/infrastructure/metrics/OperationsMetrics.java`
  - `src/test/java/com/project/devsphere/cache/**`
  - `src/test/java/com/project/devsphere/identity/application/LoginAttemptLimiterTest.java`
  - `src/test/java/com/project/devsphere/RedisCacheIntegrationTest.java` (new, backed by an in-JVM mock RESP `ServerSocket` so tests need no external Redis daemon)
- **Exclusions:** `pom.xml`, `frontend/**`, `compose.prod.yaml`, `render.yaml`, `src/main/resources/db/migration/**`, any new `@Entity`, and any caching in `AccessPolicy`.
- **Acceptance Criteria:**
  - Embedded mock RESP server test verifies `AUTH`, `PING`, `GET`, `SET PX`, `DEL`, `INCR`, `PEXPIRE`, and fail-open fallback when the Redis socket drops.
  - `LoginAttemptLimiter` enforces distributed rate limits over mock RESP and falls back cleanly when disabled.
  - `CpmAnalyzer` serves cached results on repeated calls and avoids stale reads after explicit invalidation.
  - Default test suite (with `devsphere.redis.enabled=false`) passes without requiring a live Redis container.

---

### Branch 3: `feature/m9-cpsat-db-perf`
- **Base:** `feature/m9-redis-cache`
- **Goals:**
  1. **CP-SAT Solver Optimization (`solver`)**:
     - Optimize `com.project.devsphere.solver.infrastructure.SchedulingSolver`:
       - Pre-filter candidate developers per task and pre-compute cumulative working-cell feasibility before allocating CP-SAT `IntervalVar` / `addElement` expressions, shrinking model size and memory footprint.
       - Add deterministic search hints/bounds and explicit diagnostics (`buildTimeMs`, `solveTimeMs`, `candidatePairsPruned`, `numBooleans`, `numBranches`, `numConflicts`) in `SolverResult.Diagnostics`.
       - Preserve `DefaultSchedulingSolver` fallback contract and strict distinction between `OPTIMAL`, `FEASIBLE`, `INFEASIBLE`, `UNKNOWN`, and `ERROR`.
  2. **CPM Cache Invalidation & DB Query Performance (`planning`, `monitoring`, `workitem`)**:
     - `WorkItemService` & `DependencyService` (preserving public constructors via `@Autowired` + delegating constructors):
       - Inject optional `ObjectProvider<...>` cache invalidation hook to evict `CpmAnalyzer` project cache entries **only after transaction commit** (`TransactionSynchronization.afterCommit()`) whenever work items are created, updated, deleted, assigned, transitioned, blocked, or dependencies are added/removed.
       - Batch/consolidate redundant lookups on hot paths (e.g., `DependencyService.addDependency` consolidating existence + duplicate validation where safe without weakening DB constraint/exception mapping; `WorkItemService` avoiding unnecessary repeated fetches).
     - `PlanProposalService` (preserving existing public constructor via `@Autowired` + delegating constructor):
       - Batch-load work items, dependencies, and frozen baseline entries when building `SolverInputSnapshot`, eliminating N+1 queries during `solveProposal`, `previewProposal`, and `applyProposal`.
     - `CpmAnalyzer`: batch-load task and dependency projections cleanly without fetching unused large text columns.
- **Allowed Files:**
  - `src/main/java/com/project/devsphere/solver/**`
  - `src/main/java/com/project/devsphere/planning/**`
  - `src/main/java/com/project/devsphere/monitoring/application/CpmAnalyzer.java`
  - `src/main/java/com/project/devsphere/workitem/application/WorkItemService.java`
  - `src/main/java/com/project/devsphere/workitem/application/DependencyService.java`
  - `src/test/java/com/project/devsphere/solver/**`
  - `src/test/java/com/project/devsphere/planning/**`
  - `src/test/java/com/project/devsphere/monitoring/application/CpmAnalyzerTest.java`
  - `src/test/java/com/project/devsphere/WorkItemAndDependencyIntegrationTest.java`
  - `src/test/java/com/project/devsphere/PlanProposalIntegrationTest.java`
  - `src/test/java/com/project/devsphere/CpsatAndQueryPerformanceIntegrationTest.java` (new)
- **Exclusions:** `pom.xml`, `frontend/**`, `compose.prod.yaml`, `render.yaml`, `src/main/resources/db/migration/**`, any new `@Entity`.
- **Acceptance Criteria:**
  - CP-SAT solver solves multi-developer/multi-task DAG benchmarks deterministically within tight time bounds and reports accurate diagnostics without conflating `FEASIBLE` and `OPTIMAL`.
  - Mutating a work item's estimate/status or adding/deleting a dependency evicts the project's cached CPM graph only after commit (a rolled-back mutation must not invalidate valid state or leak uncommitted state).
  - Existing `SchedulingSolverEngineTest`, `SchedulingSolverTest`, `PlanProposal*IntegrationTest`, `CpmAnalyzerTest`, and `WorkItemAndDependencyIntegrationTest` all pass.

---

### Branch 4: `feature/m9-sec-multitenant`
- **Base:** `feature/m9-cpsat-db-perf`
- **Goals:**
  1. **Multi-Tenant Cross-Workspace / Cross-Project Isolation Hardening**:
     - Audit and tighten tenant scoping in `WorkItemService`, `DependencyService`, `PlanProposalService`, `OperationsAdminService`, and `AccountAdministrationService`:
       - Guarantee every workspace/project-scoped operation enforces `AccessPolicy` with matching `(workspaceId, projectId)` ownership and rejects cross-tenant `workItemId`, `dependencyId`, `proposalId`, `sprintId`, or `milestoneId` references without leaking cross-tenant existence or metadata.
       - Ensure `OperationsAdminService` / `OperationsAdminController` strictly scopes non-dispatchable internal jobs and prevents any tenant leakage or non-admin access.
  2. **Security Headers, Fail-Closed Prod Checks & Session/WS Revocation Coupling**:
     - `SessionSecurityConfiguration`: enforce defensive HTTP security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`) and `Cache-Control: no-store` on `/api/v1/auth/**` and `/api/v1/admin/**`.
     - `SessionTokenConfiguration` / startup validator: fail-closed in `prod` profile if `devsphere.auth.session.signing-key` is blank/weak.
     - `AccountAdministrationService.updateUserStatus`: when transitioning an account to `LOCKED`, revoke active `auth_sessions` and schedule `RealtimeSessionRegistry#disconnectAuthSession` / user WS disconnection in `TransactionSynchronization.afterCommit()` so locked users are immediately evicted from both REST and STOMP WebSocket sessions.
     - Sanitize `ProblemDetail` error responses across `AccountAdministrationController` and `OperationsAdminController` so internal SQL/stack details never leak.
     - Verify `StompJwtChannelInterceptor` / `QueryParamRejectHandshakeInterceptor` maintain strict Bearer-only handshake and live DB-backed RBAC.
- **Allowed Files:**
  - `src/main/java/com/project/devsphere/identity/**`
  - `src/main/java/com/project/devsphere/administration/application/AccountAdministrationService.java`
  - `src/main/java/com/project/devsphere/operations/api/OperationsAdminController.java`
  - `src/main/java/com/project/devsphere/operations/application/OperationsAdminService.java`
  - `src/main/java/com/project/devsphere/workitem/application/WorkItemService.java`
  - `src/main/java/com/project/devsphere/workitem/application/DependencyService.java`
  - `src/main/java/com/project/devsphere/planning/application/PlanProposalService.java`
  - `src/main/java/com/project/devsphere/realtime/security/**`
  - `src/test/java/com/project/devsphere/AccessPolicyIntegrationTest.java`
  - `src/test/java/com/project/devsphere/WorkspaceScopingIntegrationTest.java`
  - `src/test/java/com/project/devsphere/OperationsPerformanceAndSecurityTest.java`
  - `src/test/java/com/project/devsphere/identity/**`
  - `src/test/java/com/project/devsphere/MultiTenantSecurityHardeningIntegrationTest.java` (new)
- **Exclusions:** `pom.xml`, `frontend/**`, `compose.prod.yaml`, `render.yaml`, `src/main/resources/db/migration/**`, any new `@Entity`.
- **Acceptance Criteria:**
  - Cross-workspace and cross-project IDOR attempts across work items, dependencies, plan proposals, and admin/operations endpoints fail with `403`/`404` and zero cross-tenant data leakage.
  - Locking an active user via `PATCH /api/v1/admin/users/{userId}/status` revokes active `auth_sessions` and closes live WebSocket sessions with `CloseStatus.POLICY_VIOLATION` after commit.
  - Security headers and sanitized RFC 7807 `ProblemDetail` payloads are verified across auth, admin, and operations controllers.
  - `prod` profile startup fails closed when `AUTH_SESSION_SIGNING_KEY` is blank or invalid.

---

### Branch 5: `feature/m9-ops-docs-e2e`
- **Base:** `feature/m9-sec-multitenant`
- **Goals:**
  1. **Documentation & OpenAPI Alignment (`docs/**`)**:
     - Update `docs/architecture.md` and `docs/deployment.md` to accurately reflect the classpath-frozen RESP Redis client (`DEVSPHERE_REDIS_ENABLED`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` env var reference only — never literal secrets), M9 admin console endpoints, and multi-tenant/security hardening.
     - Update `docs/api/access-administration.openapi.yaml` and `docs/api/operations-admin.openapi.yaml` with the new M9 admin/operations endpoints and schemas.
     - Add `docs/backend/m9-release-notes.md` summarizing M9 implementation, test coverage, and operational runbooks.
  2. **Observability & Full Week 9 Cross-Module E2E Verification**:
     - Ensure `OperationsMetrics` and `ActuatorAndPrometheusIntegrationTest` verify M9 cache/solver/realtime metrics with bounded tag cardinality.
     - Create `Week9EndToEndJourneyIntegrationTest` (`@SpringBootTest(RANDOM_PORT)` + Testcontainers PostgreSQL + embedded mock RESP server + STOMP WebSocket client) exercising:
       - System Admin overview, user inspection, active session listing, and forced session/WS revocation (`CloseStatus.POLICY_VIOLATION`) + `AuditLog` verification.
       - Dead-lettered `WEBHOOK_RETRY` job requeue via `OperationsAdminController` -> `WebhookRetryJobHandler` recovery.
       - Redis RESP cache hit on `CpmAnalyzer`, post-commit invalidation upon `WorkItemService` / `DependencyService` mutation, and distributed `LoginAttemptLimiter` rate-limiting over mock RESP.
       - CP-SAT `SchedulingSolver` & `PlanProposalService` solve diagnostics + cross-tenant isolation enforcement.
     - Run the full Maven verification gate with 0 skipped tests.
- **Allowed Files:**
  - `docs/architecture.md`
  - `docs/deployment.md`
  - `docs/api/access-administration.openapi.yaml`
  - `docs/api/operations-admin.openapi.yaml`
  - `docs/backend/**`
  - `src/main/java/com/project/devsphere/operations/**`
  - `src/test/java/com/project/devsphere/Week9EndToEndJourneyIntegrationTest.java` (new)
  - `src/test/java/com/project/devsphere/ActuatorAndPrometheusIntegrationTest.java`
- **Exclusions:** `pom.xml`, `frontend/**`, `compose.prod.yaml`, `render.yaml`, `src/main/resources/db/migration/**`, any new `@Entity`.
- **Acceptance Criteria:**
  - OpenAPI specs match actual controller routes, HTTP methods, and DTOs; docs contain zero hardcoded secrets.
  - `Week9EndToEndJourneyIntegrationTest` passes end-to-end against Testcontainers PostgreSQL + embedded RESP server + live STOMP WebSocket.
  - Full `./mvnw ... verify` passes with 0 failures, 0 errors, and 0 skipped tests.

---

## 5. Final Release & QA Verification Gate

Before merging `feature/m9-ops-docs-e2e` into `feature/m9-backend-release` via `git merge --no-ff` and approving release:

1. **Scope & Freeze Verification**:
   - `git diff --name-only 99e078d..HEAD -- frontend/ compose.prod.yaml pom.xml src/main/resources/db/migration/` is **empty**.
   - No `render.yaml` or Render.com config files exist.
   - `src/main/resources/db/migration/` contains exactly **10** migrations (`V001..V010`).
   - `grep -rn "@Entity" src/main/java/ | wc -l` equals **36**.
2. **Backend Verification (JDK 27, Local Maven Repo)**:
   ```bash
   AUTH_SESSION_SIGNING_KEY="$(openssl rand -base64 32 | tr -d '\n')" \
   JAVA_HOME=/Users/ProM2/Documents/devsphere/.tools/jdk-27/Contents/Home \
   ./mvnw -B -Dmaven.repo.local=/Users/ProM2/Documents/devsphere/.tools/m2/repository verify
   ```
   - Inspect `target/surefire-reports/*.xml` and `target/failsafe-reports/*.xml` (if present): **0 failures, 0 errors, 0 `<skipped` tags**.
   - Confirm `DevsphereApplicationTests#migratesThirtySixTablesAndValidatesEveryJpaEntity` passed.
   - Confirm zero `@Disabled`, `Assumptions`, `@EnabledIf`, or `@DisabledIf` in `src/test/`.
3. **Repository-Wide Required Checks (`AGENTS.md`)**:
   - `npm --prefix frontend test`
   - `npm --prefix frontend run lint`
   - `npm --prefix frontend run build`
   - `npm --prefix frontend run test:e2e -- --forbid-only` (note: E2E uses mock auth per `AGENTS.md`)
   - `python3 -m unittest discover -s tests/ai -v`
   - `python3 -m unittest discover -s tests/infra -v`
4. **Clean Working Tree**:
   - `git status --short` is empty on `feature/m9-backend-release`.
