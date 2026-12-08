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

### Week 9 Runtime Tuning Variables (Optional Overrides in `.env`)
- **RESP2 Redis Cache & Rate Limiter** (falls back seamlessly to bounded in-memory LRU+TTL if `REDIS_ENABLED=false` or Redis circuit opens):
  - `REDIS_ENABLED=false` (set `true` when connecting to the Compose `redis` service)
  - `REDIS_HOST=localhost` (set `redis` in Docker network if overriding)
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

---

## 3. Deploying the Compose Stack

Execute the deployment script:
```bash
./infra/aws/deploy.sh
```
The script validates required environment variables, runs `docker compose -f compose.prod.yaml config --quiet`, builds images, starts all 9 services, and executes smoke checks against `http://127.0.0.1:8080/actuator/health`.

### Services Managed by Compose:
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

### Key M9 Prometheus Metrics (`/actuator/prometheus`, `ROLE_ADMIN` bearer token)
- `devsphere_cache_requests_total{cache,outcome}` (`outcome` in `hit|miss|fallback_hit|error`)
- `devsphere_cache_evictions_total{cache}`
- `devsphere_solver_active_runs`
- `devsphere_solver_rejected_total{reason}` (`reason` in `project_busy|global_busy`)
- `devsphere_solver_duration_seconds`

### System Admin Operational Endpoints (`/api/v1/admin/**`, `ROLE_ADMIN` + `Cache-Control: no-store`)
- **Platform Overview & User/Session Eviction**:
  - `GET /api/v1/admin/overview` — aggregate user, workspace, project, auth session, live WebSocket, and job queue stats.
  - `GET /api/v1/admin/users/{userId}` & `GET /api/v1/admin/users/{userId}/sessions` — user summary and redacted active session metadata (no token hashes).
  - `POST /api/v1/admin/users/{userId}/sessions/revoke` — revokes DB `auth_sessions`, emits `ADMIN_USER_SESSIONS_REVOKED`, and closes live STOMP WebSocket sessions (`CloseStatus.POLICY_VIOLATION`).
  - `PATCH /api/v1/admin/users/{userId}/status` — transitioning a user to `LOCKED` also revokes active sessions and evicts live WebSocket connections post-commit.
- **Webhook & Background Job Recovery**:
  - `GET /api/v1/admin/webhooks` & `GET /api/v1/admin/webhooks/stats` — redacted delivery inspection and stale repository counts.
  - `POST /api/v1/admin/webhooks/{eventId}/retry` — resets a `FAILED` webhook event to `RECEIVED` (`attempts=0`) and enqueues `WEBHOOK_RETRY`.
  - `POST /api/v1/admin/operations/jobs/{jobId}/requeue` — requeues a `FAILED`/dead-lettered dispatchable job (and resets exhausted `github_events` retry budget when applicable).
- **AI Governance & Cache/Realtime Diagnostics**:
  - `GET /api/v1/admin/ai/usage` — aggregated AI token/job/privacy-policy metrics without exposing `encryptedCredential`.
  - `GET /api/v1/admin/operations/realtime` — live WebSocket & authenticated STOMP user counts.
  - `GET /api/v1/admin/operations/cache/stats` & `POST /api/v1/admin/operations/cache/evict` — inspect Redis/fallback cache stats and perform audited cache eviction (`OPERATIONS_CACHE_EVICTED`).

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
./infra/backup/restore-verify.sh
```
Logs output showing database integrity check, table counts (>= 36), Flyway version 10 verification, and Recovery Time Objective (RTO).
