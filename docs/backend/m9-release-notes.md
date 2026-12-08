# DevSphere Week 9 (Milestone 9) Release Notes

**Release Scope:** Backend Operations Console, Classpath-Frozen RESP2 Redis Caching, CP-SAT Concurrency & Query Optimization, Multi-Tenant Security Hardening, and Week 9 E2E Verification (`feature/m9-backend-release`).

---

## 1. Summary of Capabilities

### System Admin Console & Real-Time Session Eviction (`feature/m9-admin-console`)
- **Platform & User Administration**:
  - `GET /api/v1/admin/overview` — consolidated counts across users, workspaces, projects, active `auth_sessions`, live STOMP WebSocket sessions/users, and `background_jobs` queue/dead-letter totals.
  - `GET /api/v1/admin/users/{userId}` — detailed account record plus active session, workspace, owned workspace, and active project counts.
  - `GET /api/v1/admin/users/{userId}/sessions` — redacted active session metadata (`sessionId`, `sessionFamilyId`, `issuedAt`, `expiresAt`, `createdAt`, `userAgent`, `ipAddress`; refresh token digests are never exposed).
  - `POST /api/v1/admin/users/{userId}/sessions/revoke` — atomically revokes all active `auth_sessions`, records `ADMIN_USER_SESSIONS_REVOKED`, and closes live STOMP WebSocket sessions post-commit with `CloseStatus.POLICY_VIOLATION` (`1008`).
  - `PATCH /api/v1/admin/users/{userId}/status` — locking a user (`LOCKED`) revokes all active `auth_sessions` and disconnects live WebSocket sessions post-commit (`TC-37`).
- **GitHub Webhook Console & Dead-Letter Recovery**:
  - `GET /api/v1/admin/webhooks` — paginated, filterable (`status`, `eventType`, `repositoryId`, `workspaceId`, `projectId`, `deliveryId`, `from`, `to`) summary with raw webhook payloads redacted.
  - `GET /api/v1/admin/webhooks/stats` — delivery counts by status, failed event counts, active/stale repository metrics, and oldest failed timestamp.
  - `POST /api/v1/admin/webhooks/{eventId}/retry` — resets `FAILED` delivery to `RECEIVED` (`attempts = 0`), idempotently enqueues `WEBHOOK_RETRY`, and records `WEBHOOK_EVENT_RETRIED`.
  - `POST /api/v1/admin/operations/jobs/{jobId}/requeue` — requeues `FAILED`/dead-lettered dispatchable jobs (and resets exhausted `github_events` retry budgets for `WEBHOOK_RETRY` jobs), recording `BACKGROUND_JOB_REQUEUED`.
- **AI Governance & Realtime Diagnostics**:
  - `GET /api/v1/admin/ai/usage` — workspace/project-filterable AI job counts, token totals, error code breakdowns, and workspace privacy policy/connection counts computed in SQL without transmitting `encryptedCredential`.
  - `GET /api/v1/admin/operations/realtime` — live `RealtimeSessionRegistry` telemetry (`activeWebSocketSessions`, `activeAuthenticatedSessions`, `activeUsers`, `maxSessionsPerUser`).

### Classpath-Frozen RESP2 Redis Client & Tiered Cache (`feature/m9-redis-cache`)
- **Wire-Level RESP2 Client (`RedisRespClient`)**: Implemented over bounded JDK `Socket` / `SSLSocketFactory` pools (zero `pom.xml` changes) supporting `AUTH [username] password`, `PING`, `GET`, `SET ... PX`, `DEL`, `INCR`, `PEXPIRE`, `PTTL`, strict connect/read timeouts, redacted `RedisProperties#toString()`, and fail-open circuit breaking.
- **Readiness Health Indicator (`RedisHealthIndicator`)**: Included in `/actuator/health/readiness` (`UP` with `mode=in-memory-fallback` when disabled, `UP` with `mode=redis` when `PING -> PONG` succeeds, `DOWN` when enabled and unreachable/circuit open).
- **Tiered `DevSphereCacheManager` & `PostCommitCacheEvictor`**:
  - Caches `control-tower-cpm` (30s TTL), `project-summary` (60s TTL), and `workspace-ai-config` (60s TTL) in Redis JSON with a bounded 2,000-entry LRU+TTL in-memory fallback.
  - Integrated into `CpmAnalyzer.analyzeProject(UUID)` with `TransactionSynchronization.afterCommit()` eviction from `WorkItemService`, `DependencyService`, and `PlanProposalService.applyProposal`.
  - Exposed `GET /api/v1/admin/operations/cache/stats` and `POST /api/v1/admin/operations/cache/evict` (audited via `OPERATIONS_CACHE_EVICTED`).
  - `AccessPolicy` authorization checks remain strictly uncached against live PostgreSQL.

### CP-SAT Solver Optimization, Concurrency Guardrails & Query Performance (`feature/m9-cpsat-db-perf`)
- **CP-SAT Modeling Enhancements (`SchedulingSolver`)**: Topological sort + cycle validation, earliest-start/latest-end domain tightening, impossible `(task, developer)` candidate pruning (`candidatePairsPruned`), and greedy feasible warm-start `CpModel.addHint(...)` (`warmStartHintedTasks`), keeping strict `OPTIMAL`/`FEASIBLE`/`INFEASIBLE` semantics.
- **Concurrency Guardrails (`SolverConcurrencyGuard`)**: Deadlock-free `project -> global` semaphore acquisition (`SOLVER_MAX_CONCURRENT_PER_PROJECT=1`, `SOLVER_MAX_CONCURRENT_GLOBAL=2`, `SOLVER_ACQUIRE_TIMEOUT_MS=2000`), returning HTTP `429 Too Many Requests` (`code: RATE_LIMITED`) when saturated.
- **Split Non-Transactional Solving & Async Outbox (`PlanProposalService`, `ScheduleSolveJobHandler`)**:
  - `PlanProposalService.solveProposal` executes with `Propagation.NOT_SUPPORTED`: Phase A (read TX) -> Phase B (guarded CP-SAT outside DB TX) -> Phase C (write TX + two-phase `plan_proposals` update + post-commit cache eviction).
  - Added `POST /api/v1/workspaces/{workspaceId}/projects/{projectId}/plan-proposals/{proposalId}/solve-async` (`202 Accepted`) dispatching `SCHEDULE_SOLVE` jobs via `ScheduleSolveJobHandler`.
- **Query & Response Optimization**: Batched `applyProposal` persistence, reduced redundant `AccessPolicy` queries in `WorkItemService`, and enabled Gzip compression for JSON/CSV responses >= 2 KB.

### Multi-Tenant Isolation & Security Hardening (`feature/m9-sec-multitenant`)
- **Distributed Rate Limiting (`DistributedRateLimiter`, `LoginAttemptLimiter`, `PublicEndpointRateLimitFilter`)**: Redis `INCR` + `PEXPIRE` + `PTTL` on SHA-256 hashed keys (`devsphere:rl:<bucket>:<sha256>`) with bounded in-memory fallback; enforces IP thresholds on `/api/v1/auth/*` and `/api/v1/github/webhook` (`429`, `Retry-After`, `Cache-Control: no-store`, `code: RATE_LIMITED`), ignoring untrusted `X-Forwarded-For` headers by default.
- **SSRF & Redirect Hardening (`OutboundIpPolicy`)**: Blocks IPv6-mapped IPv4, CGNAT (`100.64.0.0/10`), benchmark (`198.18.0.0/15`), loopback, private, link-local, unspecified, multicast, and cloud metadata endpoints (`169.254.169.254`, `fd00:ec2::254`, `metadata.google.internal`) across AI, GitHub, and S3 presigned HTTP clients, and enforces `HttpClient.Redirect.NEVER` across all outbound `HttpClient` instances.
- **Security Headers & Tenant Scoping**: Enforces `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy` in `SessionSecurityConfiguration`, and verifies `(workspaceId, projectId)` ownership and role boundaries across all tenant-scoped controllers/services.

---

## 2. Prometheus Telemetry Added in Week 9
- `devsphere_cache_requests_total{cache,outcome}` (`outcome` in `hit|miss|fallback_hit|error`)
- `devsphere_cache_evictions_total{cache}`
- `devsphere_solver_active_runs`
- `devsphere_solver_rejected_total{reason}` (`reason` in `project_busy|global_busy`)
- `devsphere_solver_duration_seconds`

---

## 3. Architectural & Schema Invariants Verified
- **Database & Entity Freeze**: Exactly **36** PostgreSQL base tables in `public`, **36** JPA `@Entity` classes, and **10** Flyway migrations (`V001..V010`).
- **Build & Scope Freeze**: Zero modifications to `pom.xml`, `frontend/**`, `compose.prod.yaml`, or Render manifests.
- **Secret Hygiene**: Zero hardcoded credentials or secret-like literals in source, tests, `.env.example`, or documentation.
- **Cross-Module E2E Verification**: `Week9EndToEndJourneyIntegrationTest` verifies the complete Week 9 lifecycle over live HTTP + WebSocket against Testcontainers PostgreSQL and `EmbeddedResp2RedisServer`.
