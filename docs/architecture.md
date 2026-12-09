# DevSphere System Architecture & Operations Design

This document details the architectural topology, operational flows, caching/performance architecture, and security boundaries implemented in DevSphere.

## High-Level System Architecture

```mermaid
graph TD
    Client["User / Web Browser"] -->|"HTTPS / WSS (443)"| Nginx["Nginx Reverse Proxy & TLS Termination"]
    
    subgraph "Internal Production Docker Network"
        Nginx -->|"Proxy /api & /actuator (filtered)"| Backend["Spring Boot 4.1.2 Backend (JDK 27)"]
        Nginx -->|"Proxy /*"| Frontend["Next.js 16.4 Frontend (Node.js 22)"]
        
        Backend -->|"JDBC (Port 5432)"| Postgres[("PostgreSQL 18.7 DB\n(devsphere)")]
        Backend -->|"RESP2 Socket/TLS (Port 6379)\n+ In-Memory Fallback"| Redis[("Redis 7 Cache & Rate Limits")]
        Backend -->|"SigV4 REST API"| AWS_S3["AWS S3 Bucket\n(Encrypted Assets)"]
        
        Backend -->|"Internal Metrics (:8081)"| Prometheus["Prometheus Server (:9090)"]
        Alloy["Grafana Alloy Log Collector"] -->|"Docker Socket"| Containers["Docker Containers Logs"]
        Alloy -->|"Loki Push API"| Loki["Grafana Loki Log Storage (:3100)"]
        
        Grafana["Grafana Dashboards (:3000)"] -->|"Query"| Prometheus
        Grafana -->|"Query"| Loki
    end
    
    subgraph "Operational Background Processing"
        Backend -->|"JobQueue Claim"| Quartz["Quartz In-Memory Scheduler"]
        Quartz --> OutboxJob["Outbox Dispatcher Job"]
        Quartz --> AuditJob["Audit Cleanup Job"]
        Quartz --> RetentionJob["Session & Refresh Cleanup Job"]
        OutboxJob --> SolveHandler["ScheduleSolveJobHandler (SCHEDULE_SOLVE)"]
        OutboxJob --> WebhookHandler["WebhookRetryJobHandler (WEBHOOK_RETRY)"]
    end
```

## Key Architectural Patterns

### 1. Transactional Outbox Pattern
To prevent distributed transaction anomalies across PostgreSQL and external message sinks, DevSphere implements the Transactional Outbox pattern:
- Domain mutations write events to the `background_jobs` table within the active database transaction.
- The `OutboxDispatcherJob` runs periodically via Quartz, claiming batches with optimistic locking and exponential backoff retry logic.
- Supported dispatchable jobs include `WEBHOOK_RETRY` (`WebhookRetryJobHandler`), `NOTIFICATION_EMAIL` (`NotificationEmailJobHandler`), and `SCHEDULE_SOLVE` (`ScheduleSolveJobHandler` for `POST .../plan-proposals/{proposalId}/solve-async`).
- **Zero-Idle-TX Dispatcher (`JobHandler#requiresOuterTransaction()`)**: Handlers performing external network I/O or CPU-bound CP-SAT solving (`ScheduleSolveJobHandler`, `NotificationEmailJobHandler`) override `requiresOuterTransaction()` to `false`, preventing `OutboxDispatcherService` from holding PostgreSQL connections idle-in-transaction during remote I/O or solver execution.
- Failed events transition to dead-letter states after exceeding maximum retry attempts, triggering Prometheus alerts (`DevSphereDeadLetterJobsPresent`); operators can inspect and requeue them via `POST /api/v1/admin/operations/jobs/{jobId}/requeue` or `POST /api/v1/admin/webhooks/{eventId}/retry`.

### 2. Quartz Scheduler In-Memory Architecture
- `org.springframework.boot:spring-boot-starter-quartz` is configured with `spring.quartz.job-store-type=memory`.
- Because persistent state resides in the ACID `background_jobs` table, Quartz operates statelessly in memory without requiring extra database tables, maintaining schema cleanliness (strictly 36 Flyway-managed tables across `V001..V010`).

### 3. Classpath-Frozen RESP2 Redis Client & Tiered Cache Fallback
- With `pom.xml` frozen, `RedisRespClient` (`com.project.devsphere.operations.infrastructure.redis`) speaks the wire-level RESP2 protocol (`AUTH [username] password`, `PING`, `GET`, `SET ... PX`, `DEL`, `INCR`, `PEXPIRE`, `PTTL`) over a bounded JDK `Socket` / `SSLSocketFactory` pool with strict connect/read timeouts (`2000ms` default) and a fail-open circuit breaker (`circuit-breaker-cooldown-ms=10000`).
- `RedisHealthIndicator` (`@Component("redis")`) is included in `/actuator/health/readiness`:
  - `UP` (`mode=in-memory-fallback`) when `devsphere.redis.enabled=false`.
  - `UP` (`mode=redis`) when enabled and `PING -> PONG` succeeds.
  - `DOWN` when enabled and unreachable or the circuit breaker is open.
- `DevSphereCacheManager` implements Spring's `CacheManager` for three bounded regions (`control-tower-cpm` 30s TTL, `project-summary` (`CACHE_PROJECT_SUMMARY`) 60s TTL, `workspace-ai-config` 60s TTL; JSON-serialized in Redis with a per-cache thread-safe bounded LRU+TTL in-memory fallback of 2,000 entries).
- `ClientPortalService.getClientProjectOverview` caches project summaries under `CACHE_PROJECT_SUMMARY` after `AccessPolicy.requireProjectMember` verification; `PostCommitCacheEvictor` invalidates project/workspace cache entries via `TransactionSynchronization.afterCommit()` whenever `WorkItemService`, `DependencyService`, `PlanProposalService`, `ProjectService`, `ReportService`, or `ClientPortalService` commits a mutation, ensuring rolled-back transactions never evict valid state and Redis I/O never executes inside active DB write transactions.
- **Authorization Invariant**: `AccessPolicy` RBAC and session checks are never cached and always query live PostgreSQL.

### 4. CP-SAT Solver Optimization, Concurrency Guardrails & Split Transactions
- `SchedulingSolver` (`com.project.devsphere.solver.infrastructure`) performs topological sort + cycle detection, forward/backward earliest-start & latest-end domain tightening, candidate `(task, developer)` pre-pruning (`candidatePairsPruned`), and greedy feasible warm-start `CpModel.addHint(...)` injection while preserving strict `OPTIMAL` vs `FEASIBLE` vs `INFEASIBLE` status semantics.
- `SolverConcurrencyGuard` enforces bounded parallelism (`SOLVER_MAX_CONCURRENT_PER_PROJECT=1`, `SOLVER_MAX_CONCURRENT_GLOBAL=2`, `SOLVER_ACQUIRE_TIMEOUT_MS=2000`) using deadlock-free `project -> global` permit ordering. Saturated requests fail fast with `SolverBusyException`, mapped by `PlanProposalController` to HTTP `429 Too Many Requests` RFC 7807 `ProblemDetail` (`code: RATE_LIMITED`).
- `PlanProposalService.solveProposal` runs with `Propagation.NOT_SUPPORTED` in three explicit phases so CP-SAT execution never holds a HikariCP connection open:
  1. **Phase A (Short Read TX)**: Authorize (`AccessPolicy`), verify optimistic versions, and load `SolverInputSnapshot`.
  2. **Phase B (Non-Transactional)**: Acquire `SolverConcurrencyGuard` permit and execute `SchedulingSolver.solve`.
  3. **Phase C (Short Write TX)**: Re-verify versions, apply the mandatory two-phase `plan_proposals` update, and schedule `PostCommitCacheEvictor` eviction after commit.
- `POST /api/v1/workspaces/{workspaceId}/projects/{projectId}/plan-proposals/{proposalId}/solve-async` returns `202 Accepted` (`{jobId, status}`) and enqueues a `SCHEDULE_SOLVE` outbox job executed by `ScheduleSolveJobHandler`.

### 5. Security Hardening, Multi-Tenant Isolation & Live Session Eviction
- **Distributed Brute-Force & Public Endpoint Rate Limiting**: `DistributedRateLimiter` stores fixed-window `INCR` + `PEXPIRE` counters under SHA-256 hashed keys (`devsphere:rl:<bucket>:<sha256>`) with bounded LRU+TTL in-memory fallback. `LoginAttemptLimiter` delegates account/peer throttling to `DistributedRateLimiter`, and `PublicEndpointRateLimitFilter` enforces IP-based 5-minute limits on `/api/v1/auth/*` and `/api/v1/github/webhook` (default `120` per 5m), returning HTTP `429` with `Retry-After`, `Cache-Control: no-store`, and `code: RATE_LIMITED`.
- **SSRF & Redirect Hardening**: `OutboundIpPolicy` rejects loopback, private, link-local, CGNAT (`100.64.0.0/10`), benchmark (`198.18.0.0/15`), IPv6-mapped IPv4 (`::ffff:127.0.0.1`, `::ffff:169.254.169.254`), unspecified, multicast, and cloud metadata targets (`169.254.169.254`, `fd00:ec2::254`, `metadata.google.internal`) across `AiEndpointValidator`, `GitHubRestClient`, and `HttpPresignedObjectClient`. Every outbound `HttpClient` enforces `HttpClient.Redirect.NEVER`.
- **HTTP Security Headers & Cross-Tenant Scoping**: `SessionSecurityConfiguration` sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy: geolocation=(), microphone=(), camera=()`. All project-scoped controllers and services validate `(workspaceId, projectId)` ownership and role boundaries.
- **Admin Console & Real-Time Eviction (`TC-37`)**: Locking a user (`PATCH /api/v1/admin/users/{userId}/status`) or revoking their sessions (`POST /api/v1/admin/users/{userId}/sessions/revoke`) revokes active `auth_sessions` in PostgreSQL and triggers `RealtimeSessionRegistry.disconnectUser` / `disconnectAuthSession` after commit, closing active STOMP WebSocket connections with `CloseStatus.POLICY_VIOLATION` (`1008`).

### 6. Observability & Security Segregation
- The management port is isolated to `8081` internally.
- Nginx blocks public access to `/actuator/**` by default while allowing `/actuator/health` for orchestrator probes.
- Scrapes on `/actuator/prometheus` require `ROLE_ADMIN` bearer token authorization, automatically refreshed via helper scripts.
- Week 9 extends `OperationsMetrics` with bounded-tag Prometheus telemetry for caching (`devsphere_cache_requests_total`, `devsphere_cache_evictions_total`) and CP-SAT concurrency (`devsphere_solver_active_runs`, `devsphere_solver_rejected_total`, `devsphere_solver_duration_seconds`).

### 7. Week 10 Outbound Integration Resilience & Alerting (`IntegrationCircuitBreaker`)
- `IntegrationCircuitBreaker` (`com.project.devsphere.sharedkernel.resilience`) provides a thread-safe `CLOSED -> OPEN -> HALF_OPEN -> CLOSED` state machine with a single-probe `AtomicBoolean` gate in `HALF_OPEN` and a `Semaphore` concurrency bulkhead (`devsphere.resilience.{ai,github}.*`, default `failure-threshold=5`, `open-cooldown-ms=30000`, `max-concurrent-calls=16`).
- `OpenAiCompatibleClient`, `GitHubInstallationTokenService`, and `GitHubRestClient` acquire permits from `IntegrationCircuitBreakerRegistry` (`"ai"` and `"github"`), failing fast without opening outbound sockets while `OPEN` so core Scrum, Kanban, Client Portal, and Solver endpoints stay healthy during provider outages.
- `OperationsMetrics` binds circuit-breaker state (`devsphere_circuit_breaker_state{integration}`), external call counters (`devsphere_external_requests_total`), and percentile duration histograms (`devsphere_external_duration_seconds`).
- **14 Alert Rules (`infra/monitoring/prometheus/alerts.yml`)**: `DevSphereBackendDown`, `DevSphereHigh5xxRate`, `DevSphereHighLatencyP95`, `DevSphereSolverSlow`, `DevSphereQuartzJobFailures`, `DevSphereOutboxBacklog`, `DevSphereWebhookFailureSpike`, `DevSphereSolverQueueSaturated`, `DevSphereDeadLetterJobsPresent`, `DevSphereExpiredJobLeases`, `DevSphereBackupOverdue`, `DevSphereJvmHeapPressure`, `DevSphereExternalCircuitBreakerOpen`, `DevSphereRedisCacheErrorSpike`, visualized across the three Grafana dashboards (`devsphere-api-jvm.json`, `devsphere-jobs-solver.json`, `devsphere-database-backup.json`).
- Operators can inspect and manually reset breakers via `GET /api/v1/admin/operations/resilience` and `POST /api/v1/admin/operations/resilience/{name}/reset` (audited via `CIRCUIT_BREAKER_RESET`).

### 8. Milestone 11 v1.0 Completeness: OAuth2 PKCE, Project Lifecycle, Backup/Retention Ops & AI Golden Evals
- **OAuth2 PKCE (`S256`) & User Profile (`/api/v1/auth/{google,github}/*`, `/api/v1/users/me*`)**: `OAuthController` and `UserProfileController` implement Google PKCE login and authenticated GitHub identity linking (`oauth_accounts`) with Redis/in-memory single-use state (`OAuthStateStore`), SSRF loopback enforcement (`devsphere.auth.oauth.allow-loopback=false` in `staging`/`prod`), optimistic profile locking, and `LAST_AUTH_METHOD` unlink protection.
- **Project Lifecycle State Machine & Emergency Locked-PM Handover (`Part H5`)**: `ProjectController` enforces `PLANNING -> ACTIVE -> ON_HOLD -> COMPLETED -> ARCHIVED` via `/activate`, `/hold`, `/complete`, and `/archive` with optimistic locking, active-sprint guards, and post-commit cache eviction. Locking an active PM (`ds_user_lock`) puts `ACTIVE` projects `ON_HOLD` and revokes sessions so the Workspace `OWNER` can nominate a replacement PM and restore continuity.
- **Backup Verification, Retention Purge & Environment Profiles**: `OperationsAdminController` adds `GET /backups`, `POST /backups/verify`, and `POST /maintenance/purge-expired` (bounded cleanup of expired `auth_sessions`, `auth_tokens`, terminal `background_jobs`, and `DONE` `github_events` while strictly preserving `audit_logs`). Runtime configuration is separated across `application-local.properties`, `application-staging.properties`, and `application-prod.properties`.
- **AI Validation Gate Golden Evaluation Suite (`tests/ai-evals/`)**: Deterministic regression dataset (`tests/ai-evals/golden_dataset.json`, verified via both `AiGoldenEvalSuiteIntegrationTest` and Python `tests/ai-evals/test_ai_golden_evals.py`) covering all 8 `AiJob.JobType` values, grounding mismatches, dependency cycles, negative estimates, out-of-bounds review diffs, and prompt-injection resilience.
- **Canonical Reference Docs**: See [Unified API Contract Catalog](api.md) and [PostgreSQL 18.7 Database Reference](database.md).
