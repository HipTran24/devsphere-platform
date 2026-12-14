# Backend Operations Implementation Log (M6 – M9)

## Overview
This log documents the backend architectural decisions and implementations for Milestone 6 (Production Readiness & Operations) through Milestone 9 (Admin Console, RESP2 Redis Cache, CP-SAT Optimization & Security Hardening).

---

## Milestone 6 Key Implementations

### 1. Quartz Scheduler Integration
- **In-Memory Store Selection**: Configured `spring.quartz.job-store-type=memory` to ensure no additional DDL tables were needed. All transactional state is preserved in the ACID `background_jobs` table.
- **Job Classes Created**:
  - `OutboxDispatcherJob`: Polls and dispatches pending outbox events.
  - `AuditLogCleanupJob`: Rotates audit log entries older than retention policy.
  - `SessionCleanupJob`: Revokes expired session tokens.
  - `RefreshTokenCleanupJob`: Purges expired refresh tokens.
  - `VerificationTokenCleanupJob`: Cleans unverified registration tokens.
  - `PasswordResetTokenCleanupJob`: Cleans expired reset links.

### 2. Audit Log & CSV Export Security
- **Request Tracing**: `RequestTraceFilter` sets MDC correlation IDs on each incoming HTTP request.
- **Formula Injection Defense**: Implemented in `AuditLogExportFormatter` / `ReportExportGenerator` to neutralize leading spreadsheet formula triggers (`=`, `+`, `-`, `@`, control/whitespace prefixes).

### 3. Spring Boot Actuator & Metrics Security
- Actuator endpoint `/actuator/health` is exposed publicly for load balancer liveness checks while hiding component details unless authenticated as `ROLE_ADMIN`.
- Sensitive endpoints like `/actuator/prometheus` require `ROLE_ADMIN` bearer token authorization via Spring Security filter configuration.
- Custom health indicators: `QuartzHealthIndicator`, `JobQueueHealthIndicator`, `StorageHealthIndicator`, and (added in M9) `RedisHealthIndicator`.

### 4. AWS S3 Presigner & SSRF Prevention
- AWS SDK v2 `AwsV4HttpSigner` generates signed URLs (`GET` and `HEAD`) with SigV4 query authentication.
- Key validator `StorageKeyValidator` enforces safe key patterns and prevents directory traversal.
- SSRF metadata protection validates that endpoint URLs do not resolve to loopback, link-local (`169.254.169.254`), or private subnet ranges.

---

## Milestone 9 Key Implementations

### 5. System Admin Console & Real-Time Session Eviction
- **`AccountAdministrationController` & `AccountAdministrationService`**:
  - Added `GET /api/v1/admin/overview`, `GET /api/v1/admin/users/{userId}`, `GET /api/v1/admin/users/{userId}/sessions` (redacted metadata without refresh hashes), and `POST /api/v1/admin/users/{userId}/sessions/revoke` (`ADMIN_USER_SESSIONS_REVOKED` audit log + post-commit WebSocket eviction).
  - Updated `updateUserStatus` (`PATCH /api/v1/admin/users/{userId}/status` -> `LOCKED`) to revoke active `auth_sessions` in PostgreSQL and schedule `RealtimeSessionRegistry.disconnectUser(targetUserId)` inside `TransactionSynchronization.afterCommit()`.
- **`RealtimeSessionRegistry`**: Added `disconnectUser(UUID)` (closing with `CloseStatus.POLICY_VIOLATION` `1008`) and live counters `activeWebSocketSessionCount()`, `activeAuthenticatedSessionCount()`, `activeUserCount()`.
- **`AdminWebhookController` & `AdminWebhookService`**: Added `GET /api/v1/admin/webhooks` (redacted payload, paginated & filtered), `GET /api/v1/admin/webhooks/stats`, and `POST /api/v1/admin/webhooks/{eventId}/retry` (resets `FAILED` event to `RECEIVED`, `attempts=0`, enqueues `WEBHOOK_RETRY`, records `WEBHOOK_EVENT_RETRIED`).
- **`AdminAiGovernanceController` & `AdminAiGovernanceService`**: Added `GET /api/v1/admin/ai/usage` aggregating `ai_jobs` and `workspaces` privacy policies/connection counts inside SQL so `encryptedCredential` never leaves the database.
- **`OperationsAdminController` & `OperationsAdminService`**: Added `GET /api/v1/admin/operations/realtime`, `GET /api/v1/admin/operations/cache/stats`, `POST /api/v1/admin/operations/cache/evict`, and `POST /api/v1/admin/operations/jobs/{jobId}/requeue` (resets `FAILED`/dead-lettered dispatchable jobs and resets exhausted `github_events` retry budget when applicable).

### 6. Classpath-Frozen RESP2 Redis Client & Tiered Post-Commit Cache
- **`RedisRespClient` & `RedisProperties` (`com.project.devsphere.operations.infrastructure.redis`)**:
  - Thread-safe bounded socket/TLS pool speaking RESP2 (`AUTH [username] password`, `PING`, `GET`, `SET ... PX`, `DEL`, `INCR`, `PEXPIRE`, `PTTL`) without modifying `pom.xml`.
  - Fail-open circuit breaker (`circuit-breaker-cooldown-ms=10000`) and password-redacted `toString()`.
- **`RedisHealthIndicator` (`@Component("redis")`)**: Registered in `management.endpoint.health.group.readiness.include=readinessState,db,jobQueue,storage,redis`.
- **`DevSphereCacheManager` & `PostCommitCacheEvictor` (`com.project.devsphere.operations.infrastructure.cache`)**:
  - Manages `control-tower-cpm` (30s TTL), `project-summary` (60s TTL), and `workspace-ai-config` (60s TTL) with bounded 2,000-entry LRU+TTL in-memory fallback.
  - Emits `devsphere_cache_requests_total{cache,outcome}` and `devsphere_cache_evictions_total{cache}` via `OperationsMetrics`.
  - Integrated into `CpmAnalyzer.analyzeProject` with post-commit eviction hooks in `WorkItemService`, `DependencyService`, and `PlanProposalService.applyProposal`. `AccessPolicy` remains strictly uncached.

### 7. CP-SAT Solver Optimization, Concurrency Guardrails & Split-TX Solving
- **`SchedulingSolver`**: Added topological sort + cycle detection, forward/backward bound tightening, candidate `(task, developer)` pre-pruning (`candidatePairsPruned`), and greedy warm-start `CpModel.addHint(...)` (`warmStartHintedTasks`) while preserving strict `OPTIMAL`/`FEASIBLE`/`INFEASIBLE` status semantics.
- **`SolverConcurrencyGuard`**: Enforces `maxConcurrentPerProject=1` and `maxConcurrentGlobal=2` (`project -> global` permit ordering) and emits `devsphere_solver_active_runs` and `devsphere_solver_rejected_total{reason=project_busy|global_busy}`. Busy rejections throw `SolverBusyException` -> HTTP `429 Too Many Requests` (`code: RATE_LIMITED`).
- **`PlanProposalService` & `ScheduleSolveJobHandler`**:
  - `solveProposal` uses `Propagation.NOT_SUPPORTED` to separate Phase A (read TX) -> Phase B (guarded CP-SAT outside any DB transaction) -> Phase C (write TX + two-phase `plan_proposals` update + post-commit cache eviction).
  - `POST /api/v1/workspaces/{workspaceId}/projects/{projectId}/plan-proposals/{proposalId}/solve-async` returns `202 Accepted` and enqueues `SCHEDULE_SOLVE` handled by `ScheduleSolveJobHandler`.
- **HTTP Compression**: Enabled Gzip response compression (`server.compression.enabled=true`, `min-response-size=2048`).

### 8. Distributed Rate Limiting, SSRF Hardening & Multi-Tenant Isolation
- **`DistributedRateLimiter`, `LoginAttemptLimiter`, `PublicEndpointRateLimitFilter`**: Redis `INCR` + `PEXPIRE` over SHA-256 hashed keys (`devsphere:rl:<bucket>:<sha256>`) with bounded fallback; enforces IP rate limits on public auth and webhook endpoints (`429 RATE_LIMITED` + `Retry-After` + `Cache-Control: no-store`).
- **`OutboundIpPolicy` & `Redirect.NEVER`**: Unified SSRF validation blocking CGNAT (`100.64.0.0/10`), benchmark (`198.18.0.0/15`), IPv6-mapped IPv4, loopback, private, link-local, unspecified, multicast, and cloud metadata targets (`169.254.169.254`, `fd00:ec2::254`, `metadata.google.internal`) across `AiEndpointValidator`, `GitHubRestClient`, and `HttpPresignedObjectClient`, with `HttpClient.Redirect.NEVER` on all outbound clients.
- **Security Headers & Cross-Tenant Enforcement**: Configured `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy: geolocation=(), microphone=(), camera=()` in `SessionSecurityConfiguration`, and tightened `(workspaceId, projectId)` ownership and role checks across all domain services.
