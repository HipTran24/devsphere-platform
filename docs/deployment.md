# DevSphere Production Deployment & Runbook

This guide covers the deployment, configuration, observability, and maintenance of DevSphere on AWS EC2 with Docker Compose and Nginx.

## 1. AWS EC2 Provisioning

### Recommended Hardware Spec
- **Instance Type**: `t3.large` or `t3.xlarge` (2-4 vCPU, 8-16 GB RAM).
- **Storage**: 50 GB gp3 EBS Volume.
- **Operating System**: Ubuntu 22.04 LTS or 24.04 LTS.

### Bootstrap Execution
Run the provided bootstrap script on the clean instance:
```bash
sudo ./infra/aws/ec2-bootstrap.sh
```
This configures Docker, Docker Compose plugin, UFW firewall (allowing 22, 80, 443), and creates the unprivileged `devsphere` system user.

---

## 2. Environment Configuration

Copy `.env.example` to `.env` and set mandatory variables:
```bash
cp .env.example .env
chmod 600 .env
```
Ensure the following core variables are defined:
- `AUTH_SESSION_SIGNING_KEY`: 32-byte Base64 key (`openssl rand -base64 32`). Required fail-closed in `prod`.
- `AWS_REGION` and `S3_BUCKET`: Configured AWS S3 bucket for media assets.
- `DATABASE_PASSWORD` and `MIGRATION_PASSWORD`: Secure database passwords.
- `REDIS_PASSWORD`: Secure Redis authentication secret (referenced from `.env` or secret manager; never committed in plaintext).
- `BACKUP_ENCRYPTION_KEY`: 32+ character passphrase for OpenSSL AES-256 backup encryption.

### Environment Profiles (`local`, `staging`, `prod`)
- **`local` (`src/main/resources/application-local.properties`)**: Sets `devsphere.storage.s3.mode=local` and permits loopback endpoints for local OAuth2 stubs, self-hosted AI, and GitHub API testing.
- **`staging` (`src/main/resources/application-staging.properties`)**: Sets management port `8081`, `server.forward-headers-strategy=framework`, `s3.mode=aws`, `demo.enabled=false` default, and strict SSRF hardening (`allow-loopback*=false`).
- **`prod` (`src/main/resources/application-prod.properties`)**: Enforces management port `8081`, `s3.mode=aws`, `demo.enabled=false`, `spring.quartz.auto-startup=true`, HikariCP pooling (`maximum-pool-size=20`), Hibernate batching, readiness health probe (`readinessState,db,jobQueue,storage,redis`), and strict SSRF/loopback denial (`allow-loopback*=false`).

### OAuth2 PKCE & Backup/Retention Variables (Optional Overrides in `.env`)
- **OAuth2 PKCE (`Google` login & `GitHub` linking)**:
  - `OAUTH_GOOGLE_ENABLED`, `OAUTH_GOOGLE_CLIENT_ID`, `OAUTH_GOOGLE_CLIENT_SECRET`, `OAUTH_GOOGLE_REDIRECT_URI`
  - `OAUTH_GITHUB_ENABLED`, `OAUTH_GITHUB_CLIENT_ID`, `OAUTH_GITHUB_CLIENT_SECRET`, `OAUTH_GITHUB_REDIRECT_URI`
- **Admin Backup Readiness & Retention Purge**:
  - `BACKUP_DIRECTORY`, `BACKUP_MAX_AGE_HOURS=26`
  - Retention windows enforced by `POST /api/v1/admin/operations/maintenance/purge-expired` preserve 100% of `audit_logs`.

### Week 9 Runtime Tuning Variables (Optional Overrides in `.env`)
- **RESP2 Redis Cache & Rate Limiter** (falls back seamlessly to bounded in-memory LRU+TTL if `REDIS_ENABLED=false` or Redis circuit opens):
  - `REDIS_ENABLED` defaults to true in production Compose and false outside Compose
  - `REDIS_HOST` defaults to redis in Compose and localhost outside Compose
  - `REDIS_PORT=6379`
  - `REDIS_USERNAME=` (optional Redis ACL username)
  - `REDIS_TLS_ENABLED=false`
- **CP-SAT Solver Concurrency Guardrails**:
  - `SOLVER_MAX_CONCURRENT_GLOBAL=2` (max concurrent CP-SAT solves across the JVM)
  - `SOLVER_MAX_CONCURRENT_PER_PROJECT=1` (max concurrent solves per `projectId`)
  - `SOLVER_ACQUIRE_TIMEOUT_MS=2000` (semaphore wait before HTTP `429 RATE_LIMITED`)
- **Public-Endpoint Brute-Force Rate Limiting** (5-minute fixed windows per client IP):
  - `SECURITY_RATE_LIMIT_ENABLED=true`
  - `AUTH_RATE_LIMIT_PER_IP_5M=120`
  - `WEBHOOK_RATE_LIMIT_PER_IP_5M=120`
- **HTTP Compression**: Gzip compression (`server.compression.enabled=true`, `min-response-size=2048`) is enabled by default for `application/json`, `application/problem+json`, and `text/csv`.

### Week 10 Resilience Variables (Optional Overrides in `.env`)
- **AI Circuit Breaker & Bulkhead** (`IntegrationCircuitBreakerRegistry` `"ai"`):
  - `RESILIENCE_AI_FAILURE_THRESHOLD=5`
  - `RESILIENCE_AI_OPEN_COOLDOWN_MS=30000`
  - `RESILIENCE_AI_MAX_CONCURRENT=16`
- **GitHub Circuit Breaker & Bulkhead** (`IntegrationCircuitBreakerRegistry` `"github"`):
  - `RESILIENCE_GITHUB_FAILURE_THRESHOLD=5`
  - `RESILIENCE_GITHUB_OPEN_COOLDOWN_MS=30000`
  - `RESILIENCE_GITHUB_MAX_CONCURRENT=16`

---

## 3. CI/CD Pipelines & Deploying the Compose Stack

### Continuous Integration (`.github/workflows/ci.yml`)
The CI workflow runs five verification jobs:
1. `backend-verify`: PostgreSQL `postgres:18.7` service, JDK 27 `./mvnw -B verify`, a Python zero-skipped-tests XML gate (`total > 0`, `failures == 0`, `errors == 0`, `skipped == 0`, `skipped_elements == 0` across `target/surefire-reports/*.xml` and `target/failsafe-reports/*.xml`), and failure artifact upload (`actions/upload-artifact@v4`).
2. `frontend-check`: ESLint (`npm run lint`), Vitest + accessibility tests (`npm test`), and Next.js production build (`npm run build`).
3. `frontend-e2e`: Playwright Chromium suite (`npm run test:e2e -- --forbid-only`) with failure report upload.
4. `infra-and-ai-verify`: Python `unittest` suites across `tests/ai`, `tests/ai-evals`, and `tests/infra`, plus `./infra/release/verify-release-v1.sh`.
5. `docker-package-verify`: Builds `devsphere-backend:ci` and `devsphere-frontend:ci` via Docker Buildx and verifies non-root container UID `10001` (`--entrypoint id`) and `/app/app.jar`.

### Continuous Deployment (`.github/workflows/cd-aws-deploy.yml`)
Triggered via `workflow_dispatch` (`staging` or `production`, `run_rollback_on_failure` default `true`) or semantic tags `v*.*.*`:
1. `verify-gates`: Re-runs `tests/infra` and `tests/ai`.
2. `build-and-publish-images`: Builds and pushes immutable `ghcr.io/<owner>/devsphere-{backend,frontend}:${{ github.sha }}` images with SPDX SBOM (`sbom: true`) and provenance (`provenance: true`), exporting `docker buildx imagetools` metadata artifacts.
3. `deploy-aws-ec2`: Connects over ephemeral SSH, invokes `IMAGE_TAG=${{ github.sha }} ./infra/aws/deploy.sh --from-secrets-manager`, smoke-checks `/healthz` and `/login`, and automatically runs `./infra/aws/deploy.sh --rollback` on failure when `run_rollback_on_failure` is enabled.

### Attachment verification

Production Compose runs ClamAV on a dedicated bridge, with signature updates persisted in the
`clamav-signatures` volume. Allow outbound signature updates and size the host for the scanner.
A local clamd can also listen on loopback port 3310. Never publish the unauthenticated port.
Use `DEVSPHERE_STORAGE_CLAMAV_HOST` and `DEVSPHERE_STORAGE_CLAMAV_PORT` for a separate trusted
service. Configure the stream and scan limits for at least 20 MiB and alert on exceeded limits.
Wait for the first signature update and verify a clean sample and a rejected sample before rollout.

Confirmation reads the object, checks the declared byte count and SHA-256, and requires a clean
[INSTREAM verdict](https://docs.clamav.net/manual/Usage/ClamdProtocol.html). An unavailable or
ambiguous verdict leaves the upload pending. A detection rejects the file. Successful verification
publishes a new key so replaying the original upload cannot overwrite the verified bytes.
Keep the bucket private. When collecting abandoned objects, reconcile against all live keys and
allow for in-flight uploads and signed URL expiry. Never expire the whole attachments prefix.
Reconcile and rescan existing CLEAN objects separately before rollout. This change does not
retroactively establish their scan history. Application-generated report exports remain trusted.

### Production Rollout, Rollback & Secret Rotation (`infra/aws/`)
Execute the deployment script on the EC2 host:
```bash
./infra/aws/deploy.sh [--pull] [--from-secrets-manager [secret-id]] [--skip-build] [--skip-backup] [--rollback]
```
- **Secrets Manager Hardening**: `--from-secrets-manager` validates variable names (`^[A-Z_][A-Z0-9_]*$`), rejects control characters, and writes `.env` atomically via `os.replace` with `0o600` permissions.
- **Release images and backups** follow the [EC2 runbook](../infra/aws/README.md). Provision the host fingerprint, update the Compose and deployment files, and configure encrypted backups before deploying. Rollback restores the recorded images only. Database recovery is a separate operation.
- **Automated Secret Rotation**: Rotate high-sensitivity keys in AWS Secrets Manager without writing plaintext to disk or CLI args (`--secret-id`, `--rotate`, `--dry-run`, `--redeploy`) for `AUTH_SESSION_SIGNING_KEY`, `AUTH_OTP_HMAC_KEY`, `BACKUP_ENCRYPTION_KEY`, and `STORAGE_SIGNING_SECRET`:
  ```bash
  ./infra/aws/rotate-secrets.sh --secret-id prod/devsphere/env --rotate AUTH_SESSION_SIGNING_KEY --redeploy
  ```

### Nginx Reverse Proxy Hardening (`infra/nginx/`)
- `nginx.conf` and `conf.d/devsphere.conf` enforce `client_max_body_size 20m;` globally and on `/api/v1/`.
- `location = /ws` (placed above `location /ws/`) proxies exact STOMP WebSocket upgrades (`Upgrade`, `Connection`, `limit_conn conn_per_ip 10;`, `proxy_read_timeout 3600s;`, `proxy_send_timeout 3600s;`).
- `location ^~ /actuator/` enforces `deny all;` on public ingress while keeping `/actuator/health` available for internal probes.

### Services Managed by Compose (`compose.prod.yaml`):
1. `nginx`: Reverse proxy with TLS termination (ports 80, 443).
2. `backend`: Spring Boot 4.1.2 service (port 8080, management port 8081).
3. `frontend`: Next.js 16.4 web client (port 3000).
4. `postgres`: PostgreSQL 18.7 database.
5. `redis`: Redis 7 cache & distributed rate-limit store (accessed via `RedisRespClient` RESP2 socket pool).
6. `prometheus`: Metrics collection engine (port 9090 on loopback).
7. `grafana`: Operational dashboards (port 3000 on loopback).
8. `loki`: Log ingestion engine (port 3100 on loopback).
9. `alloy`: Container log forwarding agent.

---

## 4. Health Probes, Prometheus Metrics & Admin Runbooks

### Readiness & Redis Health
`/actuator/health/readiness` includes `readinessState,db,jobQueue,storage,redis`.
- When `REDIS_ENABLED=false`, `components.redis` reports `UP` (`mode=in-memory-fallback`).
- When `REDIS_ENABLED=true` and Redis responds to `PING`, `components.redis` reports `UP` (`mode=redis`).
- When `REDIS_ENABLED=true` and Redis is unreachable or its circuit breaker is open, `components.redis` reports `DOWN` (returning HTTP `503`), while application API threads continue serving via in-memory fallback.

### Key M9 & M10 Prometheus Metrics (`/actuator/prometheus`, `ROLE_ADMIN` bearer token)
- `devsphere_cache_requests_total{cache,outcome}` (`outcome` in `hit|miss|fallback_hit|error`)
- `devsphere_cache_evictions_total{cache}`
- `devsphere_solver_active_runs`
- `devsphere_solver_rejected_total{reason}` (`reason` in `project_busy|global_busy`)
- `devsphere_solver_duration_seconds`
- `devsphere_circuit_breaker_state{integration}` (`0=CLOSED`, `1=HALF_OPEN`, `2=OPEN` for `ai`, `github`)
- `devsphere_external_requests_total{integration,outcome}` (`outcome` in `success|failure|short_circuited|bulkhead_rejected|neutral`)
- `devsphere_external_duration_seconds` (percentile histogram buckets)
- `devsphere_jobs_dead_lettered` & `devsphere_jobs_expired_leases`
- `devsphere_backup_last_success_timestamp_seconds`

### System Admin Operational Endpoints (`/api/v1/admin/**`, `ROLE_ADMIN` + `Cache-Control: no-store`)
- **Integration Resilience & Circuit Breakers**:
  - `GET /api/v1/admin/operations/resilience` — returns state, failure thresholds, active calls, and short-circuit/bulkhead counts for `ai` and `github`.
  - `POST /api/v1/admin/operations/resilience/{name}/reset` — resets `ai` or `github` circuit breaker to `CLOSED` and records `CIRCUIT_BREAKER_RESET`.
- **Platform Overview & User/Session Eviction**:
  - `GET /api/v1/admin/resources` — aggregate inventory and paginated workspace metadata across the installation.
  - `GET /api/v1/admin/overview` — aggregate user, workspace, project, auth session, live WebSocket, and job queue stats.
  - `GET /api/v1/admin/users/{userId}` & `GET /api/v1/admin/users/{userId}/sessions` — user summary and redacted active session metadata (no token hashes).
  - `POST /api/v1/admin/users/{userId}/sessions/revoke` — revokes DB `auth_sessions`, emits `ADMIN_USER_SESSIONS_REVOKED`, and closes live STOMP WebSocket sessions (`CloseStatus.POLICY_VIOLATION`).
  - `PATCH /api/v1/admin/users/{userId}/status` — transitioning a user to `LOCKED` also revokes active sessions and evicts live WebSocket connections post-commit.
- **Webhook & Background Job Recovery**:
  - `GET /api/v1/admin/webhooks` & `GET /api/v1/admin/webhooks/stats` — redacted delivery inspection and stale repository counts.
  - `POST /api/v1/admin/webhooks/{eventId}/retry` — resets a `FAILED` webhook event to `RECEIVED` (`attempts=0`) and enqueues `WEBHOOK_RETRY`.
  - `POST /api/v1/admin/operations/jobs/{jobId}/requeue` — requeues a `FAILED`/dead-lettered dispatchable job (and resets exhausted `github_events` retry budget when applicable).
- **AI Governance, Cache, Backups & Retention Diagnostics**:
  - `GET /api/v1/admin/ai/usage` — aggregated AI token/job/privacy-policy metrics without exposing `encryptedCredential`.
  - `GET /api/v1/admin/operations/realtime` — live WebSocket & authenticated STOMP user counts.
  - `GET /api/v1/admin/operations/cache/stats` & `POST /api/v1/admin/operations/cache/evict` — inspect Redis/fallback cache stats and perform audited cache eviction (`OPERATIONS_CACHE_EVICTED`).
  - `GET /api/v1/admin/operations/backups` & `POST /api/v1/admin/operations/backups/verify` — inspect encrypted backup status (`UNCONFIGURED|MISSING|HEALTHY|STALE`) and dispatch `BACKUP_CHECK` (`BACKUP_CHECK_TRIGGERED`).
  - `POST /api/v1/admin/operations/maintenance/purge-expired` — purge expired sessions/tokens/terminal jobs/processed webhook events in bounded batches without deleting `audit_logs` (`OPERATIONS_RETENTION_PURGED`).

---

## 5. SSL/TLS Certificate Setup

Obtain Let's Encrypt certificates using the automated initialization script:
```bash
./infra/nginx/init-letsencrypt.sh
```

---

## 6. Automated Database Backup & Disaster Recovery

### Crontab Schedule
```bash
# Add to /etc/crontab:
0 2 * * * devsphere /opt/devsphere/infra/backup/cron-backup.sh >> /var/log/devsphere/backup.log 2>&1
0 4 * * 0 devsphere /opt/devsphere/infra/backup/cron-backup.sh --verify >> /var/log/devsphere/backup-drill.log 2>&1
```

### Manual Disaster Recovery Drill
```bash
./infra/backup/restore-verify.sh [--file <path>] [--keep-temp-db]
```
The hardened script verifies the SHA-256 checksum (via `.dump.enc.sha256` or `.meta.json`), decrypts the AES-256-CBC PBKDF2 dump, creates an isolated `devsphere_verify_*` database, and restores it with `pg_restore --no-owner --no-privileges --exit-on-error`. It verifies a successful Flyway V010 with 36 domain tables or a successful V011 with 37 domain tables including `public.project_invitations`. The table counts exclude Flyway history. The script logs the restored user, project, and work item counts and the Recovery Time Objective (RTO), then drops the temporary database on exit.
