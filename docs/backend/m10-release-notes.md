# DevSphere Week 10 (Milestone 10) Release Notes

**Release Scope:** Production CI/CD & Container Verification, AWS EC2 Rollback & Secret Rotation, Nginx WebSocket Proxy Hardening, Outbound Integration Circuit Breakers & Bulkheads, Zero-Idle-TX Outbox Dispatch & Client Summary Caching, 14 Prometheus Alert Rules & Grafana Panels, Hardened Disaster Recovery Verification, and Week 10 Chaos/Perf/DR E2E Verification (`feature/m10-backend-release`).

---

## 1. Summary of Capabilities

### CI/CD Pipeline Hardening, Docker UID Verification & AWS CD (`feature/m10-cicd-docker`)
- **Upgraded CI Workflow (`.github/workflows/ci.yml`)**:
  - Upgraded CI Postgres service to `postgres:18.7`.
  - Added a Python zero-skipped-tests XML gate across `target/surefire-reports/*.xml` and `target/failsafe-reports/*.xml` (`total > 0`, `failures == 0`, `errors == 0`, `skipped == 0`, `skipped_elements == 0`).
  - Added failure diagnostic artifact uploads (`backend-test-reports`, `frontend-playwright-report`) and `--forbid-only` Playwright enforcement.
  - Added the `docker-package-verify` job building `devsphere-backend:ci` and `devsphere-frontend:ci` via Docker Buildx and asserting non-root UID `10001` (`--entrypoint id`) and `/app/app.jar`.
- **Automated AWS EC2 CD Workflow (`.github/workflows/cd-aws-deploy.yml`)**:
  - Triggered on `workflow_dispatch` (`staging` / `production`, `run_rollback_on_failure`) or `v*.*.*` tags with `concurrency` lock (`cancel-in-progress: false`).
  - Runs `verify-gates` (`tests/infra`, `tests/ai`), builds/pushes immutable `ghcr.io/<owner>/devsphere-{backend,frontend}:${{ github.sha }}` images with SPDX SBOM + provenance attestations, deploys via `deploy.sh --from-secrets-manager`, smoke-checks `/healthz` and `/login`, and rolls back automatically on failure.

### AWS Rollback, Secret Rotation, Nginx `/ws` & Governance (`feature/m10-aws-nginx-gov`)
- **Deployment & Rollback (`infra/aws/deploy.sh`)**:
  - Hardened `--from-secrets-manager` JSON parsing (validating `^[A-Z_][A-Z0-9_]*$`, rejecting control characters, and writing `.env` atomically via `os.replace` with `0o600`).
  - Snapshots running container tags into `.deploy-previous-state` and supports `--rollback` and `--skip-backup`.
  - Smoke-checks `/healthz`, `/actuator/health`, frontend HTML, and STOMP WebSocket `/ws` (`Upgrade: websocket`).
- **Secret Rotation (`infra/aws/rotate-secrets.sh`)**:
  - Rotates `AUTH_SESSION_SIGNING_KEY`, `AUTH_OTP_HMAC_KEY`, `BACKUP_ENCRYPTION_KEY`, and `STORAGE_SIGNING_SECRET` in AWS Secrets Manager via `openssl rand -base64 48` and `file:///dev/stdin` (zero secrets on disk or CLI args), supporting `--dry-run` and `--redeploy`.
- **Nginx & Governance**:
  - Added exact `location = /ws` above `location /ws/` in `infra/nginx/conf.d/devsphere.conf` (`limit_conn conn_per_ip 10;`, WebSocket upgrade headers, `3600s` timeouts) and aligned `client_max_body_size 20m;` in `infra/nginx/nginx.conf` and `devsphere.conf`.
  - Added root `LICENSE` (MIT License, DevSphere Platform) and `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1).

### Integration Circuit Breakers, Zero-Idle-TX Dispatch & Summary Cache (`feature/m10-resilience-perf`)
- **Circuit Breakers & Bulkheads (`IntegrationCircuitBreaker`, `IntegrationCircuitBreakerRegistry`, `ResilienceProperties`)**:
  - Thread-safe `CLOSED -> OPEN -> HALF_OPEN -> CLOSED` state machine with single-probe `AtomicBoolean` gate in `HALF_OPEN` and `Semaphore` concurrency bulkhead (`devsphere.resilience.{ai,github}.*`).
  - Wired into `OpenAiCompatibleClient`, `GitHubInstallationTokenService`, and `GitHubRestClient` so provider outages fail fast (`AI_UNAVAILABLE` / `GitHubApiUnavailableException`) with zero downstream sockets opened while `OPEN`, leaving core Scrum/Kanban/ClientPortal/Solver endpoints unaffected.
  - Added `GET /api/v1/admin/operations/resilience` and `POST /api/v1/admin/operations/resilience/{name}/reset` (`ROLE_ADMIN`, `Cache-Control: no-store`, `CIRCUIT_BREAKER_RESET` audit log).
- **Zero-Idle-TX Outbox Handlers (`JobHandler#requiresOuterTransaction()`)**:
  - `OutboxDispatcherService` skips wrapping `ScheduleSolveJobHandler` and `NotificationEmailJobHandler` in an outer transaction so long-running CP-SAT solves and SMTP I/O release HikariCP connections immediately.
- **Client Summary Cache (`CACHE_PROJECT_SUMMARY`)**:
  - `ClientPortalService.getClientProjectOverview` caches summaries in `DevSphereCacheManager.CACHE_PROJECT_SUMMARY` (`project-summary`, 60s TTL) after live RBAC verification, with post-commit eviction from `ProjectService`, `ReportService`, and `ClientPortalService`.

### Monitoring Alerts, Telemetry & Grafana Panels (`feature/m10-monitoring-alerts`)
- **Prometheus Telemetry (`OperationsMetrics`)**:
  - Published `devsphere_circuit_breaker_state{integration}` (`0=CLOSED`, `1=HALF_OPEN`, `2=OPEN`), `devsphere_external_requests_total{integration,outcome}`, and `devsphere_external_duration_seconds` histograms.
- **14 Alert Rules (`infra/monitoring/prometheus/alerts.yml`)**:
  - Added `DevSphereDeadLetterJobsPresent`, `DevSphereExpiredJobLeases`, `DevSphereExternalCircuitBreakerOpen`, and `DevSphereRedisCacheErrorSpike` alongside the 10 existing availability, job, solver, backup, and JVM heap alerts.
- **Grafana Dashboards**:
  - Updated `devsphere-jobs-solver.json` and `devsphere-api-jvm.json` with dead-letter, expired-lease, solver queue, cache hit/miss/fallback, external request duration/error, and circuit-breaker state panels.

### Hardened Disaster Recovery & Week 10 E2E Chaos/Perf/DR Verification (`feature/m10-dr-chaos-e2e`)
- **Hardened `infra/backup/restore-verify.sh`**:
  - Removed silent `|| true` error masking on `pg_restore` and enforced `--no-owner --no-privileges --exit-on-error`.
  - Added `.meta.json` `sha256` verification fallback alongside `.dump.enc.sha256`.
  - Added application row count verification (`SELECT count(*) FROM users`, `projects`, `work_items`) logged as `Restored entity rows: users=... projects=... work_items=...` before the exit trap drops `${VERIFY_DB}`.
- **Cross-Module Verification (`Week10ResiliencePerfAndDrIntegrationTest`)**:
  - Verifies live AI & GitHub 503 chaos -> breaker `OPEN` -> `< 25ms` fail-fast with 0 downstream requests -> core API resilience -> automatic `HALF_OPEN -> CLOSED` recovery -> admin resilience API + audit.
  - Verifies `CACHE_PROJECT_SUMMARY` hits, 0-active-TX / 0-leaked-HikariCP `SCHEDULE_SOLVE` dispatch, and 100 concurrent read requests across 16 threads with `p95 < 500ms`.
  - Verifies live Testcontainers PostgreSQL 18.7 AES-256 backup (`backup-postgres.sh --local-only`), SHA-256 tamper rejection, full `restore-verify.sh` drill, and `BackupCheckJobHandler` Prometheus metric publication.

---

## 2. Architectural & Schema Invariants Verified
- **Database & Entity Freeze**: Exactly **36** PostgreSQL base tables in `public`, **36** JPA `@Entity` classes, and **10** Flyway migrations (`V001..V010`).
- **Build & Scope Freeze**: Zero modifications to `pom.xml`, `frontend/**`, `compose.prod.yaml`, `src/main/resources/db/migration/`, or Render manifests.
- **Secret Hygiene**: Zero hardcoded credentials, keys, or PEM literals in source, tests, `.env.example`, or documentation.
