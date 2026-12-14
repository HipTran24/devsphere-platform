# DevSphere Week 10 (Milestone 10) — CI/CD, Resilience, Monitoring, Disaster Recovery & Performance Plan

**Integration Branch:** `feature/m10-backend-release` (base commit `e0f7c0bb26b6101403f7da82664b13f0d971c169`)  
**Architecture Lead:** `m10-dev-lead`  
**Execution Model:** 5 scoped Group A worker branches (`m10-cicd-docker`, `m10-aws-nginx-gov`, `m10-resilience-perf`, `m10-monitoring-alerts`, `m10-dr-chaos-e2e`), integrated cleanly into `feature/m10-backend-release` and verified against all backend, infra, security, performance, and DR gates.

---

## 1. Non-Negotiable Constraints, Exclusions & Invariants

1. **Strict Scope Exclusions (Zero-Diff Freeze)**:
   - `frontend/**` — **NO** modifications.
   - `compose.prod.yaml` — **NO** modifications.
   - `pom.xml` — **NO** modifications (zero new Maven dependencies; all M10 resilience/metrics/DR features use JDK 27 + existing Spring Boot 4.1.2 / Micrometer / Spring Context classpath).
   - `src/main/resources/db/migration/V011*` (and all existing `V001..V010` migrations) — **NO** schema changes; maintain **36** PostgreSQL base tables in `public`, **36** JPA `@Entity` classes, and **10** Flyway migrations (`DevsphereApplicationTests#migratesThirtySixTablesAndValidatesEveryJpaEntity` must pass unmodified).
   - `.env` — **NEVER** read, stage, or commit.
   - `render.yaml` (or any Render.com manifest) — **NO** creation or modification.
   - Verification command before final merge approval:
     ```bash
     git diff --name-only e0f7c0bb26b6101403f7da82664b13f0d971c169..HEAD -- \
       frontend/ compose.prod.yaml pom.xml src/main/resources/db/migration/ render.yaml .env
     ```
     Must return empty.

2. **Secret Hygiene & Zero-GitGuardian Gate**:
   - Never read `.env` or embed real/mock secret literals (API `sk-*` tokens, raw Base64 signing/encryption keys, default/demo passwords, PEM private keys, or AWS access key IDs) in source, tests, scripts, `.env.example`, CI/CD YAML, or docs.
   - `.env.example` and scripts may reference environment variable names and `replace-with-*` placeholders only.

3. **Backward-Compatible Constructors & Transaction Hygiene**:
   - Preserve **every** existing public constructor on:
     - `OpenAiCompatibleClient` (`2-arg`, `3-arg @Autowired`)
     - `GitHubRestClient` (`3-arg`, `4-arg`, `5-arg`, `4-arg @Autowired`)
     - `GitHubInstallationTokenService` (`3-arg`, `4-arg`, `5-arg`, `4-arg @Autowired`)
     - `ClientPortalService` (`4-arg`)
     - `ProjectService` (`7-arg`)
     - `ReportService` (`3-arg`, `8-arg`, `8-arg @Autowired`)
     - `OperationsAdminController` (`2-arg`, `5-arg @Autowired`)
     - `OperationsAdminService` (`6-arg`, `7-arg`, `8-arg @Autowired`)
     - `OperationsMetrics` (`2-arg @Autowired`, package-private `3-arg`)
   - Add new optional dependencies via `@Autowired` full constructors using `ObjectProvider<...>` (or delegating legacy constructors) so existing unit/integration tests and manual instantiations remain 100% compatible.
   - **Zero external HTTP/Redis/SMTP/CP-SAT blocking inside active DB write transactions.** Cache invalidations triggered by DB writes must run in `TransactionSynchronization.afterCommit()` via `PostCommitCacheEvictor`.
   - **Zero positive caching of `AccessPolicy` authorization checks** — tenant/role checks always read live PostgreSQL state before any cached read returns.

4. **Zero-Skipped-Tests Gate**:
   - Zero `@Disabled`, `Assumptions`, `@EnabledIf`, or `@DisabledIf` annotations in `src/test/`.
   - Both Maven Surefire/Failsafe XML reports (`target/surefire-reports/*.xml`, `target/failsafe-reports/*.xml`) and build logs must show **0 failures, 0 errors, and 0 skipped tests**.

---

## 2. Group A Worker Topology & Shared-File Coordination

```text
feature/m10-backend-release (plan commit)
  ├── m10-cicd-docker       (feature/m10-cicd-docker)
  ├── m10-aws-nginx-gov     (feature/m10-aws-nginx-gov)
  ├── m10-resilience-perf   (feature/m10-resilience-perf)
  ├── m10-monitoring-alerts (feature/m10-monitoring-alerts)
  └── m10-dr-chaos-e2e      (feature/m10-dr-chaos-e2e)
```

> **Shared-File Coordination (`tests/infra/test_infra_configs.py`):**  
> Three workers (`m10-cicd-docker`, `m10-aws-nginx-gov`, `m10-monitoring-alerts`) add disjoint `unittest` methods to `tests/infra/test_infra_configs.py`. Each worker must keep its assertions isolated in dedicated test methods (without altering other workers' sections) so merging into `feature/m10-backend-release` preserves every check cleanly.

---

## 3. Worker-by-Worker File Scope & Implementation Specifications

### 3.1 `m10-cicd-docker` (`feature/m10-cicd-docker`)

- **Allowed Files**:
  - `.github/workflows/ci.yml`
  - `.github/workflows/cd-aws-deploy.yml` (new)
  - `tests/infra/test_infra_configs.py` (CI/CD & Docker verify test methods only)
- **Exclusions**: All `src/**`, `frontend/**`, `compose.prod.yaml`, `pom.xml`, `Dockerfile`, `infra/**`, `docs/**`.
- **Specifications**:
  1. **`.github/workflows/ci.yml`**:
     - Upgrade `backend-verify.services.postgres.image` from `postgres:16-alpine` to `postgres:18.7` (matching `compose.prod.yaml`).
     - Add a **zero-skip XML gate** step after `./mvnw -B verify` in `backend-verify` that parses `target/surefire-reports/*.xml` and `target/failsafe-reports/*.xml` (if present) and fails the job if any `<skipped` element or non-zero `skipped` / `errors` / `failures` attribute exists.
     - Add failure artifact upload (`actions/upload-artifact@v4`, `if: failure()`) for `target/surefire-reports/`, `target/failsafe-reports/` in `backend-verify`, and `frontend/playwright-report/` / `frontend/test-results/` in `frontend-e2e`.
     - Add **`docker-package-verify`** job: builds the backend Docker image from `Dockerfile` (`docker build`), starts/executes a container check confirming runtime UID is `10001` (`id -u` == `10001`, non-root `devsphere:devsphere`), and verifies the packaged jar/runtime environment without hardcoded secrets.
  2. **`.github/workflows/cd-aws-deploy.yml`**:
     - Production CD workflow triggered via `workflow_dispatch` (with optional `rollback` input) and/or gated tag/release inputs.
     - Enforces `permissions: contents: read` (and `id-token: write` if OIDC is used), `concurrency`, and `timeout-minutes`.
     - Invokes `./infra/aws/deploy.sh` (supporting `--from-secrets-manager` / `--rollback`) over AWS SSM or SSH using GitHub Secrets/OIDC references only (zero secret literals).
  3. **`tests/infra/test_infra_configs.py`**:
     - Assert `.github/workflows/ci.yml` uses `postgres:18.7`, enforces the zero-skip XML gate, uploads failure artifacts (`actions/upload-artifact@v4` with `if: failure()`), and defines `docker-package-verify` asserting UID `10001`.
     - Assert `.github/workflows/cd-aws-deploy.yml` exists, enforces `timeout-minutes`, `permissions`, `infra/aws/deploy.sh`, rollback capability, and zero secret literals.

---

### 3.2 `m10-aws-nginx-gov` (`feature/m10-aws-nginx-gov`)

- **Allowed Files**:
  - `infra/nginx/nginx.conf`
  - `infra/nginx/conf.d/devsphere.conf`
  - `infra/aws/deploy.sh`
  - `infra/aws/rotate-secrets.sh` (new, `chmod +x`)
  - `.env.example`
  - `LICENSE` (new)
  - `CODE_OF_CONDUCT.md` (new)
  - `tests/infra/test_infra_configs.py` (Nginx, AWS deploy/rotate, `.env.example`, and governance file assertions only)
- **Exclusions**: All `src/**`, `frontend/**`, `compose.prod.yaml`, `pom.xml`, `.github/workflows/**`, `infra/backup/**`, `infra/monitoring/**`, `docs/**`.
- **Specifications**:
  1. **Nginx Edge Hardening (`infra/nginx/nginx.conf`, `infra/nginx/conf.d/devsphere.conf`)**:
     - Update `client_max_body_size` in `infra/nginx/nginx.conf` from `25m;` to `20m;` (aligned with backend 20 MB upload ceiling).
     - Add exact `location = /ws` block in `infra/nginx/conf.d/devsphere.conf` (alongside `location /ws/`) with `proxy_read_timeout 3600s;`, `proxy_send_timeout 3600s;`, and `include /etc/nginx/snippets/proxy-backend.conf;` so both `/ws` STOMP handshake and `/ws/...` SockJS paths upgrade reliably.
  2. **Deployment & Rollback Hardening (`infra/aws/deploy.sh`)**:
     - Add strict `.env` key/value injection validation before sourcing/using `.env`: validate key format (`^[A-Z_][A-Z0-9_]*$`) and reject unsafe shell metacharacters / command-substitution constructs (`$(`, backticks, unescaped newlines, control chars) in values without printing secret values.
     - Persist pre-deploy state into `.deploy-previous-state` (e.g., previous git SHA / running image refs) before rolling out new containers.
     - Add `--rollback` flag to restore from `.deploy-previous-state` cleanly and re-run health/smoke checks.
     - Add a `/ws` WebSocket endpoint smoke check (verifying Nginx upgrades/routes `/ws` to backend without returning `404`/`502`) alongside existing `/healthz` and `/actuator/health` (`404`) checks.
  3. **Secret Rotation Script (`infra/aws/rotate-secrets.sh`, `chmod +x`)**:
     - Automates safe rotation of rotatable secrets (`AUTH_SESSION_SIGNING_KEY`, `REDIS_PASSWORD`, `DATABASE_PASSWORD`, `BACKUP_ENCRYPTION_KEY`, etc.) in `.env` (preserving `chmod 600` atomic `mktemp` + `mv`) and optional AWS Secrets Manager update, never printing secret values to stdout/stderr.
  4. **Governance & Environment Templates (`.env.example`, `LICENSE`, `CODE_OF_CONDUCT.md`)**:
     - Update `.env.example` to document M10 resilience configuration variables (placeholders/defaults only; zero secret literals).
     - Add standard `LICENSE` (MIT or Apache-2.0) and `CODE_OF_CONDUCT.md` (Contributor Covenant) at repository root.
  5. **`tests/infra/test_infra_configs.py`**:
     - Assert `client_max_body_size 20m;` in `nginx.conf` and `location = /ws` in `devsphere.conf`.
     - Assert `deploy.sh` contains `.env` injection validation, `.deploy-previous-state`, `--rollback`, and `/ws` smoke check.
     - Assert `rotate-secrets.sh` exists, is executable (`chmod +x`), passes `bash -n`, and prints no secret literals.
     - Assert `LICENSE` and `CODE_OF_CONDUCT.md` exist and are non-empty; assert `.env.example` documents M10 resilience vars with zero secret patterns.

---

### 3.3 `m10-resilience-perf` (`feature/m10-resilience-perf`)

- **Allowed Files**:
  - `src/main/java/com/project/devsphere/sharedkernel/resilience/**` (new package)
  - `src/main/java/com/project/devsphere/ai/infrastructure/OpenAiCompatibleClient.java`
  - `src/main/java/com/project/devsphere/gitintegration/infrastructure/GitHubRestClient.java`
  - `src/main/java/com/project/devsphere/gitintegration/infrastructure/GitHubInstallationTokenService.java`
  - `src/main/java/com/project/devsphere/operations/api/OperationsAdminController.java`
  - `src/main/java/com/project/devsphere/operations/api/dto/**` (new resilience DTOs)
  - `src/main/java/com/project/devsphere/operations/application/OperationsAdminService.java`
  - `src/main/java/com/project/devsphere/operations/application/JobHandler.java`
  - `src/main/java/com/project/devsphere/operations/application/OutboxDispatcherService.java`
  - `src/main/java/com/project/devsphere/operations/application/handlers/ScheduleSolveJobHandler.java`
  - `src/main/java/com/project/devsphere/operations/application/handlers/NotificationEmailJobHandler.java`
  - `src/main/java/com/project/devsphere/clientportal/application/ClientPortalService.java`
  - `src/main/java/com/project/devsphere/project/application/ProjectService.java`
  - `src/main/java/com/project/devsphere/reporting/application/ReportService.java`
  - `src/main/resources/application.properties`
  - `src/main/resources/application-prod.properties`
  - `src/test/java/com/project/devsphere/sharedkernel/resilience/IntegrationCircuitBreakerTest.java` (new)
  - `src/test/java/com/project/devsphere/ResilienceAndDispatcherPerfIntegrationTest.java` (new)
- **Exclusions**: `pom.xml`, `frontend/**`, `compose.prod.yaml`, `src/main/resources/db/migration/**`, any new `@Entity`, `OperationsMetrics.java` (owned by `m10-monitoring-alerts` — wire metrics safely or via optional hook/interface without editing `OperationsMetrics.java` if parallel; see Integration Note below).

> **Coordination Note on `OperationsMetrics`:**  
> `OperationsMetrics.java` is owned by `m10-monitoring-alerts`. If `m10-resilience-perf` needs to emit `devsphere.external.requests`, `devsphere.external.duration`, or `devsphere.circuit.breaker.state` before `m10-monitoring-alerts` merges, `IntegrationCircuitBreakerRegistry` / external clients should record directly onto `MeterRegistry` (via `ObjectProvider<MeterRegistry>`) using the exact same Micrometer metric names and bounded tags (`integration`, `outcome`, `state`), OR expose a clean hook that `m10-monitoring-alerts` binds without file conflicts! Even better: `IntegrationCircuitBreakerRegistry` can accept `ObjectProvider<MeterRegistry>` and register `devsphere.circuit.breaker.state` / `devsphere.external.requests` / `devsphere.external.duration` cleanly via constants shared or aligned with `OperationsMetrics`, while `OperationsMetrics.java` defines the canonical `PROMETHEUS_*` constants & helper methods without duplicate meter registration conflicts. Let's make sure meter names & tag keys match 100% and never double-register the same meter ID on the same `MeterRegistry`. Specifically: have `m10-resilience-perf` record external/breaker telemetry via `MeterRegistry` (or a small resilience telemetry helper in `sharedkernel.resilience` / `operations`), and have `m10-monitoring-alerts` define the `OperationsMetrics` constants & gauge/helper methods cleanly without colliding on the same gauge name if both run in Spring context. Better yet: in `m10-monitoring-alerts`, `OperationsMetrics` holds the constants (`PROMETHEUS_EXTERNAL_REQUESTS`, etc.) and helper methods `recordExternalCall(...)` / `registerCircuitBreakerState(...)`, and if `m10-resilience-perf` avoids touching `OperationsMetrics.java`, `m10-resilience-perf` can record via a dedicated `MeterRegistry` call **only when no `OperationsMetrics` method is called**, OR `m10-monitoring-alerts` (merged after or coordinated) wires `OperationsMetrics` methods into `IntegrationCircuitBreakerRegistry` / checks `meterRegistry.find(...)`. Wait — simplest and cleanest: `m10-resilience-perf` creates `ExternalCallMetrics` / uses `MeterRegistry` directly for `devsphere.external.requests`, `devsphere.external.duration`, and `devsphere.circuit.breaker.state` (using `Gauge.builder` / `Counter.builder` / `Timer.builder` with exact names & bounded tags), and `m10-monitoring-alerts` adds the `OperationsMetrics` constants + `recordQuartzJob` `"quartz_job"` tag + `devsphere.jobs.dead_lettered` & `devsphere.jobs.expired_leases` + `OperationsMetrics` methods `recordExternalRequest` / `recordCircuitBreakerState` (checking or delegating cleanly so there is zero duplicate gauge registration). We will document this exact contract below!

- **Specifications**:
  1. **Zero-Dependency Resilience Package (`com.project.devsphere.sharedkernel.resilience`)**:
     - `IntegrationCircuitBreaker`: thread-safe state machine (`CLOSED`, `OPEN`, `HALF_OPEN`) with `Clock` injection for deterministic tests:
       - Configurable `failureThreshold` (e.g., 5 consecutive/windowed failures), `openDurationMs` / cooldown (e.g., 30,000 ms), `halfOpenMaxCalls` (single/bounded probe permits), and `callTimeoutMs` / slow-call tracking.
       - When `OPEN` and before cooldown elapses: rejects immediately in **`< 5 ms`** (no socket/DNS/HTTP call) throwing `CircuitBreakerOpenException` (translated by clients into `AiException.unavailable(...)` / `GitHubApiUnavailableException(...)`).
       - Transitions `OPEN -> HALF_OPEN` after cooldown; a successful probe resets `HALF_OPEN -> CLOSED`, a failed probe re-opens `HALF_OPEN -> OPEN`.
       - Supports administrative `forceReset()` (`-> CLOSED`, clearing failure counters) and immutable `Snapshot` inspection (`name`, `state`, `consecutiveFailures`, `failureCount`, `successCount`, `shortCircuitedCount`, `lastFailureAt`, `lastStateChangeAt`, `nextRetryAt`).
     - `IntegrationCircuitBreakerRegistry`: manages named circuit breakers (`openai`, `github-rest`, `github-token`), exposes `getOrCreate(String name)`, `listSnapshots()`, `reset(String name)`, and emits Micrometer metrics (`devsphere.circuit.breaker.state`, `devsphere.external.requests`, `devsphere.external.duration`) using strictly bounded tags (`integration`, `outcome`).
     - `ResilienceProperties` (`@ConfigurationProperties(prefix = "devsphere.resilience")`) & `ResilienceConfiguration`: wired via `application.properties` & `application-prod.properties` with safe defaults.
  2. **External Client Wiring (Preserving Legacy Constructors)**:
     - `OpenAiCompatibleClient`: wrap HTTP execution in the `"openai"` circuit breaker (trip on HTTP 5xx, `IOException`, `HttpTimeoutException`, connection/TLS failures; do **not** trip on caller `4xx` input validation or SSRF policy rejections). Preserve `2-arg` and `3-arg` constructors; add `@Autowired` constructor accepting `ObjectProvider<IntegrationCircuitBreakerRegistry>`.
     - `GitHubRestClient`: wrap remote API HTTP calls in the `"github-rest"` circuit breaker (trip on 5xx / transport / timeout failures; preserve 401 token-invalidation single retry). Preserve all 4 existing public constructors; add `@Autowired` constructor accepting `ObjectProvider<IntegrationCircuitBreakerRegistry>`.
     - `GitHubInstallationTokenService`: wrap `requestNewInstallationToken` HTTP exchange in the `"github-token"` circuit breaker (outside/before token cache miss refresh). Preserve all 4 existing public constructors; add `@Autowired` constructor accepting `ObjectProvider<IntegrationCircuitBreakerRegistry>`.
  3. **Operations Admin Resilience Endpoints**:
     - `OperationsAdminController` & `OperationsAdminService` (preserving existing constructors; add `@Autowired` constructor with `ObjectProvider<IntegrationCircuitBreakerRegistry>`):
       - `GET /api/v1/admin/operations/resilience`: returns list/snapshot of all registered integration circuit breakers (`200 OK`, `Cache-Control: no-store`, `AccessPolicy#requireSystemAdmin`).
       - `POST /api/v1/admin/operations/resilience/{name}/reset`: resets the named circuit breaker to `CLOSED`, records an `AuditLogService` entry (`CIRCUIT_BREAKER_RESET`), and returns the updated snapshot (`200 OK`, `Cache-Control: no-store`; `404` if unknown breaker name).
  4. **Outbox Dispatcher Zero-Outer-TX Refactor**:
     - `JobHandler`: add `default boolean requiresOuterTransaction() { return true; }`.
     - `ScheduleSolveJobHandler` and `NotificationEmailJobHandler`: override `requiresOuterTransaction()` to return `false`.
     - `OutboxDispatcherService`: when `handler.requiresOuterTransaction()` is `false`:
       1. Load `JobQueue.LeasedJob` (read-only / short lookup) **and release the DB connection before invoking `handler.handle(job)`**.
       2. Execute `invoke(handler, job)` with **0 outer DB transaction** (0 Hikari idle-in-TX hold during CP-SAT solve or SMTP network I/O).
       3. Complete the job via `jobQueue.complete(jobId, workerId, toJson(result.details()))` in its own short DB transaction (or `recordFailure(...)` on exception).
  5. **Project Summary Caching, Post-Commit Eviction & Read-Only SQL Reduction**:
     - `ClientPortalService` (preserve 4-arg constructor; add `@Autowired` constructor with `ObjectProvider<DevSphereCacheManager>` and `ObjectProvider<PostCommitCacheEvictor>`):
       - In `getClientProjectOverview(...)` and `listPublishedMilestones(...)`: **always** execute `accessPolicy.requireProjectMember(principal, workspaceId, projectId)` against live PostgreSQL first; then read/populate `DevSphereCacheManager.CACHE_PROJECT_SUMMARY` (`project-summary`) keyed by project/view key (e.g. `projectId + ":overview"` / `projectId + ":milestones"` or structured wrapper, ensuring `PostCommitCacheEvictor.evictProjectCaches(projectId)` evicts all project-summary keys cleanly or matching key convention!).
       - Note: `PostCommitCacheEvictor.evictProjectCaches(UUID projectId)` currently calls `evictKey(CACHE_PROJECT_SUMMARY, projectId.toString())` — verify whether `ClientPortalService` caches `ClientProjectOverviewResponse` under key `projectId.toString()` (and/or extend `PostCommitCacheEvictor` only if needed, or key `CACHE_PROJECT_SUMMARY` cleanly by `projectId.toString()` for `getClientProjectOverview` so `PostCommitCacheEvictor` evicts it directly without touching `PostCommitCacheEvictor`!).
       - In `reviewMilestone(...)` and `publishMilestone(...)`: invoke `postCommitCacheEvictor.evictProjectCaches(projectId)` so client portal overview reflects changes immediately after commit.
     - `ProjectService` (preserve 7-arg constructor; add `@Autowired` constructor with `ObjectProvider<PostCommitCacheEvictor>`):
       - Eliminate the redundant `SELECT version FROM projects WHERE id = ?` query inside `toResponse(Project project)` when `project.getVersion() != null` (read-only SQL reduction — `createProject`, `updateProject`, `activateProject` flush/return the persisted `@Version`, and `getProject`/`listProjects` already load the entity with `version`).
       - Call `postCommitCacheEvictor.evictProjectCaches(projectId)` in `updateProject(...)` and `activateProject(...)`.
     - `ReportService` (preserve all 3 existing constructors; add `@Autowired` constructor with `ObjectProvider<PostCommitCacheEvictor>`):
       - Call `postCommitCacheEvictor.evictProjectCaches(projectId)` in `createReport(...)`, `approveReport(...)`, and `publishReport(...)`.
  6. **Tests**:
     - `IntegrationCircuitBreakerTest`: unit tests for `CLOSED -> OPEN -> HALF_OPEN -> CLOSED`, `< 5ms` fail-fast when `OPEN`, probe failure re-opening, `forceReset()`, and bounded tag metrics.
     - `ResilienceAndDispatcherPerfIntegrationTest`: verifies `OutboxDispatcherService` holds **0 active outer transactions / 0 Hikari connections** during `SCHEDULE_SOLVE` & `NOTIFICATION_EMAIL` handler execution, verifies `ClientPortalService` cache hit + `PostCommitCacheEvictor` invalidation from `ProjectService` / `ReportService` / `ClientPortalService`, verifies `ProjectService.toResponse` executes 0 extra `SELECT version` queries, and verifies `GET/POST /api/v1/admin/operations/resilience*` RBAC + `Cache-Control: no-store` + audit logging.

---

### 3.4 `m10-monitoring-alerts` (`feature/m10-monitoring-alerts`)

- **Allowed Files**:
  - `src/main/java/com/project/devsphere/operations/infrastructure/metrics/OperationsMetrics.java`
  - `infra/monitoring/prometheus/alerts.yml`
  - `infra/monitoring/grafana/dashboards/devsphere-jobs-solver.json`
  - `infra/monitoring/grafana/dashboards/devsphere-api-jvm.json`
  - `infra/monitoring/grafana/dashboards/devsphere-database-backup.json`
  - `src/test/java/com/project/devsphere/operations/infrastructure/metrics/OperationsMetricsTest.java`
  - `src/test/java/com/project/devsphere/ActuatorAndPrometheusIntegrationTest.java`
  - `tests/infra/test_infra_configs.py` (Prometheus 14-alert & Grafana dashboard assertion methods only)
- **Exclusions**: `pom.xml`, `frontend/**`, `compose.prod.yaml`, `src/main/resources/db/migration/**`, `.github/workflows/**`, `infra/nginx/**`, `infra/aws/**`, `infra/backup/**`, `docs/**`.
- **Specifications**:
  1. **`OperationsMetrics.java` (Preserving Both Constructors)**:
     - In `recordQuartzJob(String jobName, boolean success, long durationNanos)`: add `.tag("quartz_job", job)` **alongside** `.tag("job", job)` on both `QUARTZ_JOB_EXECUTIONS` and `QUARTZ_JOB_DURATION` (fixes the label mismatch with `alerts.yml` and `devsphere-jobs-solver.json` / `devsphere-database-backup.json` while keeping `ActuatorAndPrometheusIntegrationTest` green).
     - Expand `QueueSnapshot` to capture `deadLettered` and `expiredLeases` from `JobQueue.stats()`, and register two new gauges:
       - `devsphere.jobs.dead_lettered` (`PROMETHEUS_JOBS_DEAD_LETTERED = "devsphere_jobs_dead_lettered"`)
       - `devsphere.jobs.expired_leases` (`PROMETHEUS_JOBS_EXPIRED_LEASES = "devsphere_jobs_expired_leases"`)
     - Add external call & circuit breaker metric constants and bounded-tag methods:
       - `EXTERNAL_REQUESTS = "devsphere.external.requests"` (`PROMETHEUS_EXTERNAL_REQUESTS = "devsphere_external_requests_total"`), tags: `integration`, `outcome` (`success|failure|short_circuited|unknown`)
       - `EXTERNAL_DURATION = "devsphere.external.duration"` (`PROMETHEUS_EXTERNAL_DURATION = "devsphere_external_duration_seconds"`), tags: `integration`, `outcome`
       - `CIRCUIT_BREAKER_STATE = "devsphere.circuit.breaker.state"` (`PROMETHEUS_CIRCUIT_BREAKER_STATE = "devsphere_circuit_breaker_state"`), tag: `integration` (`0 = CLOSED`, `1 = OPEN`, `0.5 = HALF_OPEN` or numeric state enum)
  2. **`infra/monitoring/prometheus/alerts.yml` (Expand to 14 Alerts)**:
     - Keep all 9 existing alerts (`DevSphereBackendDown`, `DevSphereHigh5xxRate`, `DevSphereHighLatencyP95`, `DevSphereSolverSlow`, `DevSphereQuartzJobFailures`, `DevSphereOutboxBacklog`, `DevSphereWebhookFailureSpike`, `DevSphereBackupOverdue`, `DevSphereJvmHeapPressure`).
     - Add 5 new operational alerts (total = **14 alerts**):
       10. `DevSphereDeadLetterJobs` (`devsphere_jobs_dead_lettered > 0`)
       11. `DevSphereExpiredJobLeases` (`devsphere_jobs_expired_leases > 0`)
       12. `DevSphereCircuitBreakerOpen` (`max by (integration) (devsphere_circuit_breaker_state) >= 1`)
       13. `DevSphereExternalIntegrationFailures` (high failure/short-circuit rate on `devsphere_external_requests_total`)
       14. `DevSphereHikariPoolExhaustion` (`hikaricp_connections_pending > 0` or `active / max > 0.85`)
  3. **Grafana Dashboards**:
     - `devsphere-jobs-solver.json`: add panels for `devsphere_jobs_dead_lettered`, `devsphere_jobs_expired_leases`, and `devsphere_circuit_breaker_state`.
     - `devsphere-api-jvm.json`: add panels for `devsphere_external_requests_total` (by `integration`, `outcome`), `devsphere_external_duration_seconds` (p95), and `devsphere_cache_requests_total` hit/fallback ratio.
     - `devsphere-database-backup.json`: verify `quartz_job="nightlyBackupCheck"` alignment and add dead-letter / backup-age threshold panel polish.
     - All dashboard files must remain valid JSON (`test_json_files_are_valid`).
  4. **Tests**:
     - `OperationsMetricsTest`: assert `quartz_job` + `job` tags, `dead_lettered` & `expired_leases` gauges, and external/circuit-breaker meters & Prometheus exposition.
     - `ActuatorAndPrometheusIntegrationTest`: assert `/actuator/prometheus` exposes `quartz_job="nightlyBackupCheck"`, `devsphere_jobs_dead_lettered`, `devsphere_jobs_expired_leases`, `devsphere_external_requests_total`, `devsphere_external_duration_seconds`, and `devsphere_circuit_breaker_state`.
     - `tests/infra/test_infra_configs.py`: assert all **14** alert rules in `alerts.yml` and new Grafana dashboard expressions.

---

### 3.5 `m10-dr-chaos-e2e` (`feature/m10-dr-chaos-e2e`)

- **Allowed Files**:
  - `infra/backup/restore-verify.sh`
  - `src/test/java/com/project/devsphere/Week10ResiliencePerfAndDrIntegrationTest.java` (new)
  - `docs/api/operations-admin.openapi.yaml`
  - `docs/deployment.md`
  - `docs/architecture.md`
  - `docs/demo-guide.md`
  - `docs/backend/m10-release-notes.md` (new)
- **Exclusions**: `pom.xml`, `frontend/**`, `compose.prod.yaml`, `src/main/resources/db/migration/**`, any new `@Entity`, `.github/workflows/**`, `infra/nginx/**`, `infra/aws/**`, `infra/monitoring/**`.
- **Specifications**:
  1. **`infra/backup/restore-verify.sh` Hardening**:
     - Remove `|| true` masking on `pg_restore` (both `local` and `docker` modes) so any non-zero `pg_restore` error fails the restore drill immediately instead of silently passing.
     - Preserve `DROP DATABASE IF EXISTS` cleanup trap, `-lt 36` base table invariant check, and `10:t` Flyway version 10 check.
     - Add entity row count verification/logging across key domain tables (`users`, `workspaces`, `projects`, `work_items`, `background_jobs`, `audit_logs`) to prove data restore completeness alongside schema verification.
  2. **`Week10ResiliencePerfAndDrIntegrationTest`**:
     - Full Testcontainers PostgreSQL integration test covering:
       - **Chaos & Self-Healing**: simulate upstream AI/GitHub 5xx/timeout failures to trip `IntegrationCircuitBreaker` (`OPEN`), prove `< 5ms` fail-fast on subsequent requests, verify `GET /api/v1/admin/operations/resilience` & `POST /api/v1/admin/operations/resilience/{name}/reset`, and prove cooldown -> `HALF_OPEN` probe -> `CLOSED` self-healing.
       - **Performance & Connection-Pool SLA**: execute 100 concurrent/sequential read requests against cached/optimized endpoints (`ClientPortalService` / `ProjectService`), assert **`p95 < 500ms`**, and assert **0 leaked Hikari connections** (`HikariPoolMXBean.getActiveConnections()` returns to baseline, 0 idle-in-TX holds).
       - **Live AES-256 Disaster Recovery Drill**: against the live Testcontainers PostgreSQL container, run `infra/backup/backup-postgres.sh --local-only`, verify `.dump.enc` + `.sha256` + `.meta.json` creation, tamper a copy/backup to prove SHA-256 rejection fails closed, run `infra/backup/restore-verify.sh` (verifying 36+ tables, Flyway `10:t`, entity row counts, and clean temp DB drop), and invoke `BackupCheckJobHandler` confirming `HEALTHY` + `devsphere_backup_last_success_timestamp_seconds > 0`.
  3. **Documentation & OpenAPI Alignment**:
     - `docs/api/operations-admin.openapi.yaml`: document `GET /api/v1/admin/operations/resilience` and `POST /api/v1/admin/operations/resilience/{name}/reset` endpoints, responses (`Cache-Control: no-store`, RFC 7807 `401`/`403`/`404`), and schemas.
     - `docs/architecture.md`: document M10 circuit breakers (`sharedkernel.resilience`), non-transactional outbox dispatch (`requiresOuterTransaction() = false`), `ClientPortalService` `project-summary` caching, and `OperationsMetrics` extensions.
     - `docs/deployment.md`: document M10 CI/CD workflows, `deploy.sh --rollback` & `.deploy-previous-state`, `rotate-secrets.sh`, Nginx `client_max_body_size 20m` + `location = /ws`, 14 Prometheus alerts, and `restore-verify.sh` strict error checks.
     - `docs/demo-guide.md`: update demo walkthrough with Week 10 resilience admin endpoints, Grafana/Prometheus alerts, and live DR drill verification.
     - `docs/backend/m10-release-notes.md`: crisp Milestone 10 release notes summarizing capabilities, SLAs, metrics, alerts, and verified invariants.

---

## 4. Acceptance Criteria, SLAs & Verification Gates

### Performance & Resilience SLAs
- **API Read Latency:** `p95 < 500ms` across 100-request benchmark on cached/optimized `ClientPortalService` / `ProjectService` flows.
- **Circuit Breaker Fail-Fast:** `< 5ms` rejection latency when breaker state is `OPEN` (no socket/DNS attempt).
- **Zero Hikari Idle-in-TX Hold:** `0` outer DB transactions and `0` leaked Hikari connections during `SCHEDULE_SOLVE` and `NOTIFICATION_EMAIL` job execution in `OutboxDispatcherService`.
- **DR Integrity:** `restore-verify.sh` fails closed on `pg_restore` errors or SHA-256 tamper, and passes cleanly on valid encrypted dumps (`>= 36` tables, Flyway `10:t`, logged entity row counts).

### Mandatory Release Verification Commands
1. **Backend Full Verify (JDK 27, Local Maven Repo, Ephemeral Signing Key)**:
   ```bash
   AUTH_SESSION_SIGNING_KEY="$(openssl rand -base64 32 | tr -d '\n')" \
   JAVA_HOME=/Users/ProM2/Documents/devsphere/.tools/jdk-27/Contents/Home \
   ./mvnw -B -Dmaven.repo.local=/Users/ProM2/Documents/devsphere/.tools/m2/repository verify
   ```
   - Inspect `target/surefire-reports/*.xml` and `target/failsafe-reports/*.xml`: **0 failures, 0 errors, 0 `<skipped` tags**.
   - Confirm `DevsphereApplicationTests#migratesThirtySixTablesAndValidatesEveryJpaEntity` passes.
   - Confirm zero `@Disabled`, `Assumptions`, `@EnabledIf`, `@DisabledIf` in `src/test/`.
2. **Infrastructure & AI Workflow Tests**:
   ```bash
   python3 -m unittest discover -s tests/infra -v
   python3 -m unittest discover -s tests/ai -v
   ```
3. **Frontend & E2E Checks (`AGENTS.md`, Unmodified Scope)**:
   ```bash
   npm --prefix frontend test
   npm --prefix frontend run lint
   npm --prefix frontend run build
   npm --prefix frontend run test:e2e -- --forbid-only
   ```
   *(Note: Frontend E2E uses mock authentication per `AGENTS.md`.)*
4. **Secret Hygiene & Exclusion Gate**:
   - Zero hardcoded API tokens, Base64 keys, default/demo passwords, PEM private keys, or AWS access key IDs in committed files.
   - `git diff --name-only e0f7c0bb26b6101403f7da82664b13f0d971c169..HEAD -- frontend/ compose.prod.yaml pom.xml src/main/resources/db/migration/ render.yaml` is empty.
