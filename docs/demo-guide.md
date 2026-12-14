# DevSphere v1.0 End-to-End Demonstration & UAT Guide

This guide walks through the end-to-end demonstration of DevSphere v1.0 backend, AI, operational readiness, and disaster recovery capabilities.

## Prerequisites
1. Start the backend service (with `local` profile):
   ```bash
   JAVA_HOME="$PWD/.tools/jdk-27/Contents/Home" ./mvnw spring-boot:run -Dspring-boot.run.profiles=local
   ```
2. Start the frontend development server:
   ```bash
   npm --prefix frontend run dev
   ```
3. Open `http://localhost:3000` in the browser.

---

## Demo Script

### Step 1: Frontend States & Keyboard Accessibility
1. Navigate to `/workspaces`.
2. Observe the skeleton `LoadingState` during data fetching.
3. If no workspaces exist, inspect the `EmptyState` component displaying actionable creation prompts.
4. Trigger an offline state (disconnect network in DevTools) and view the `ErrorState` with "Retry" action and error correlation ID.
5. Tab through the interface using the keyboard only:
   - Notice the visible `:focus-visible` outline rings on buttons, navigation links, and dropdown toggles.
   - Activate the "Skip to main content" link using `Tab` -> `Enter`.
   - Open dialogs and verify focus trapping via `useFocusTrap` hook.

### Step 2: Operations Admin & Audit Log
1. Log in with an account holding `ROLE_ADMIN`.
2. Query the Audit Summary endpoint:
   ```bash
   curl -H "Authorization: Bearer $TOKEN" "http://localhost:8080/api/v1/admin/audit-logs/summary?from=2026-01-01T00:00:00Z&to=2026-12-31T23:59:59Z"
   ```
3. Export audit logs to CSV:
   ```bash
   curl -H "Authorization: Bearer $TOKEN" "http://localhost:8080/api/v1/admin/audit-logs/export?format=csv" -o audit.csv
   ```
4. Open `audit.csv` and verify formula sanitization: values starting with `=`, `@`, `+`, `-` are prefixed with a single quote to prevent spreadsheet injection.

### Step 3: Outbox & Quartz Background Jobs
1. Query background job queue statistics:
   ```bash
   curl -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/v1/admin/operations/outbox/stats
   ```
2. Trigger an immediate Quartz job execution:
   ```bash
   curl -X POST -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/v1/admin/operations/quartz/triggers/outboxDispatch/trigger
   ```
3. Inspect the response indicating HTTP 202 Accepted and Quartz execution telemetry.

### Step 4: S3 Presigned URL & Storage Provider
1. Request an upload presigned URL for an avatar:
   ```bash
   curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"filename": "team-logo.png", "contentType": "image/png"}' \
     http://localhost:8080/api/v1/storage/upload-url
   ```
2. Inspect the generated pre-signed URL verifying AWS SigV4 query parameters.

### Step 5: Metrics, Prometheus & Grafana Dashboards
1. Access `/actuator/health` and `/actuator/health/readiness` to view component health indicators (`quartz`, `jobQueue`, `storage`, `db`, `redis`).
2. Inspect Prometheus metrics at `/actuator/prometheus` (14 alert rules in `infra/monitoring/prometheus/alerts.yml`, including `DevSphereExternalCircuitBreakerOpen`, `DevSphereRedisCacheErrorSpike`, `DevSphereDeadLetterJobsPresent`, and `DevSphereExpiredJobLeases`).
3. Open Grafana at `http://localhost:3000` (or through reverse proxy):
   - **DevSphere API & JVM Dashboard (`devsphere-api-jvm.json`)**: Real-time HTTP RPS, latency percentiles, JVM heap utilization, `devsphere_cache_requests_total` hit/miss/fallback rates, and `devsphere_external_requests_total` / `devsphere_external_duration_seconds_bucket` AI/GitHub provider telemetry.
   - **Jobs & Solver Dashboard (`devsphere-jobs-solver.json`)**: Zero-idle-TX `OutboxDispatcherService` dispatch rate (`SCHEDULE_SOLVE`, `NOTIFICATION_EMAIL`, `WEBHOOK_RETRY`), `devsphere_jobs_dead_lettered`, `devsphere_jobs_expired_leases`, `devsphere_solver_active_runs`, `devsphere_solver_rejected_total`, and `devsphere_circuit_breaker_state` (`ai`, `github`).
   - **Database & Backup Dashboard (`devsphere-database-backup.json`)**: HikariCP active/idle connections, `nightlyBackupCheck` Quartz telemetry, and `devsphere_backup_last_success_timestamp_seconds`.

### Step 6: Integration Resilience, Summary Caching & Disaster Recovery Drill
1. Inspect live AI & GitHub circuit-breaker status and reset a tripped breaker:
   ```bash
   curl -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/v1/admin/operations/resilience
   curl -X POST -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/v1/admin/operations/resilience/ai/reset
   ```
2. Verify `CACHE_PROJECT_SUMMARY` (`project-summary`) cache hits on `GET /api/v1/client-portal/workspaces/{ws}/projects/{proj}/overview` and post-commit invalidation on project/milestone/report updates.
3. Execute a live encrypted backup and hardened restore drill (`--exit-on-error`), plus the v1.0 release readiness gate:
   ```bash
   ./infra/backup/backup-postgres.sh --local-only
   ./infra/backup/restore-verify.sh
   ./infra/release/verify-release-v1.sh
   ```
   Observe the verification report verifying 36+ schema tables, Flyway `10:t` integrity, `Restored entity rows: users=... projects=... work_items=...`, and RTO.

### Step 7: v1.0 OAuth2 PKCE, Project Lifecycle (`Part H5`), Admin Backups/Retention & AI Golden Evals
1. **Google OAuth2 PKCE & GitHub Linking**:
   - Call `GET /api/v1/auth/google/start` -> complete `/callback` -> inspect `GET /api/v1/users/me` and `GET /api/v1/users/me/sessions`.
   - With `Authorization: Bearer <token>`, call `GET /api/v1/auth/github/start` -> `/callback` to link GitHub identity (`oauth_accounts`) for independent PR code review.
2. **Project Lifecycle & Locked-PM Recovery (`Part H5`)**:
   - `PM` places active project `ON_HOLD` via `POST /api/v1/workspaces/{ws}/projects/{proj}/hold`.
   - `ADMIN` locks active PM (`PATCH /api/v1/admin/users/{pmId}/status` -> `LOCKED`), automatically placing active projects `ON_HOLD`; `OWNER` nominates replacement PM (`POST .../pm-assignments`), candidate accepts (`POST .../pm-assignments/{id}/accept`), replacement PM reactivates -> closes Sprint -> `POST .../complete`; `OWNER` calls `POST .../archive`.
3. **Admin Backup Status, Verification & Retention Purge**:
   ```bash
   curl -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/v1/admin/operations/backups
   curl -X POST -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/v1/admin/operations/backups/verify
   curl -X POST -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/v1/admin/operations/maintenance/purge-expired
   ```
4. **AI Golden Evaluation Suite**:
   ```bash
   python3 -m unittest discover -s tests/ai-evals -v
   ```
   Automated end-to-end verification is implemented in `Week11FinalBackendUatIntegrationTest` and `AiGoldenEvalSuiteIntegrationTest`.
