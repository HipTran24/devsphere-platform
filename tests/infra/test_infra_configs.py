"""Infrastructure configuration and deployment scripts test suite.

Uses Python standard library only (no external dependencies such as pyyaml)
to validate Docker Compose, Nginx, Prometheus alerts, Grafana dashboards,
and shell scripts for syntax, security posture, and production readiness.
"""

import json
import os
import re
import subprocess
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent


class InfraConfigTests(unittest.TestCase):

    def test_json_files_are_valid(self):
        """All Grafana dashboard and provisioning JSON files must parse valid JSON."""
        json_files = list(REPO_ROOT.glob("infra/**/*.json"))
        self.assertGreater(len(json_files), 0, "No JSON files found in infra/")
        for path in json_files:
            with self.subTest(file=str(path.relative_to(REPO_ROOT))):
                content = path.read_text(encoding="utf-8")
                try:
                    data = json.loads(content)
                    self.assertIsInstance(data, (dict, list))
                except json.JSONDecodeError as exc:
                    self.fail(f"Invalid JSON in {path}: {exc}")

    def test_shell_scripts_syntax(self):
        """All shell scripts under infra/ must pass bash -n syntax check."""
        sh_files = list(REPO_ROOT.glob("infra/**/*.sh"))
        self.assertGreater(len(sh_files), 0, "No shell scripts found in infra/")
        for path in sh_files:
            with self.subTest(script=str(path.relative_to(REPO_ROOT))):
                res = subprocess.run(
                    ["bash", "-n", str(path)],
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(
                    res.returncode,
                    0,
                    f"Syntax error in {path}:\n{res.stderr}",
                )

    def test_shell_scripts_are_executable(self):
        """All shell scripts in infra/ must have executable permissions."""
        sh_files = list(REPO_ROOT.glob("infra/**/*.sh"))
        for path in sh_files:
            with self.subTest(script=str(path.relative_to(REPO_ROOT))):
                self.assertTrue(
                    os.access(path, os.X_OK),
                    f"Script {path} is not executable (chmod +x required)",
                )

    def test_compose_prod_defines_required_services(self):
        """compose.prod.yaml must define required production services."""
        compose_path = REPO_ROOT / "compose.prod.yaml"
        self.assertTrue(compose_path.exists(), "compose.prod.yaml not found")
        content = compose_path.read_text(encoding="utf-8")

        expected_services = [
            "nginx",
            "backend",
            "frontend",
            "postgres",
            "redis",
            "clamav",
            "prometheus",
            "grafana",
            "loki",
            "alloy",
        ]
        for service in expected_services:
            with self.subTest(service=service):
                pattern = rf"(?m)^  {service}:"
                self.assertTrue(
                    re.search(pattern, content),
                    f"Service '{service}' not declared at top-level under services: in compose.prod.yaml",
                )

    def test_production_backend_dependencies(self):
        content = (REPO_ROOT / "compose.prod.yaml").read_text(encoding="utf-8")
        backend = content.split("\n  backend:\n", 1)[1].split("\n  frontend:\n", 1)[0]
        for provider in ("GOOGLE", "GITHUB"):
            for option in ("ENABLED", "CLIENT_ID", "CLIENT_SECRET", "REDIRECT_URI"):
                self.assertIn(f"- OAUTH_{provider}_{option}", backend)
        self.assertIn("REDIS_HOST=${REDIS_HOST:-redis}", backend)
        self.assertIn("REDIS_PASSWORD=${REDIS_PASSWORD:", backend)
        self.assertIn("AI_SECRET_ENCRYPTION_KEY=${AI_SECRET_ENCRYPTION_KEY:", backend)
        self.assertIn("- AWS_ACCESS_KEY_ID", backend)
        self.assertIn("- AWS_SECRET_ACCESS_KEY", backend)
        self.assertIn("- BOOTSTRAP_ADMIN_EMAIL", backend)
        self.assertIn("- BOOTSTRAP_ADMIN_PASSWORD", backend)
        self.assertIn("- BOOTSTRAP_ADMIN_DISPLAY_NAME", backend)
        self.assertIn("- SPRING_MAIL_PROPERTIES_MAIL_SMTP_STARTTLS_REQUIRED", backend)
        self.assertIn("- SPRING_MAIL_PROPERTIES_MAIL_SMTP_SSL_CHECKSERVERIDENTITY", backend)
        self.assertIn("DEVSPHERE_PROJECT_INVITATION_FRONTEND_URL=", backend)
        self.assertIn("DEVSPHERE_STORAGE_CLAMAV_HOST=clamav", backend)
        self.assertNotIn("ports:", content.split("\n  clamav:\n", 1)[1].split("\n  backend:\n", 1)[0])
        self.assertIn("${BACKUP_HOST_DIR:-/var/backups/devsphere}:/backups:ro", backend)
        for script in ("backup-postgres.sh", "restore-verify.sh"):
            self.assertIn("env_default BACKUP_HOST_DIR /var/backups/devsphere",
                          (REPO_ROOT / "infra/backup" / script).read_text(encoding="utf-8"))

    def test_compose_prod_security_hygiene(self):
        """compose.prod.yaml must not expose internal databases or metrics to public ports."""
        compose_path = REPO_ROOT / "compose.prod.yaml"
        content = compose_path.read_text(encoding="utf-8")

        # Public exposed ports should only be 80 and 443 on nginx
        # Internal ports (5432, 6379, 9090, 3000, 3100) must bind to 127.0.0.1 if published
        forbidden_public_ports = [
            r'"5432:5432"',
            r'"6379:6379"',
            r'"9090:9090"',
            r'"3000:3000"',
            r'"3100:3100"',
        ]
        for port_pat in forbidden_public_ports:
            self.assertIsNone(
                re.search(port_pat, content),
                f"Found potentially publicly exposed internal port pattern: {port_pat}",
            )

    def test_prometheus_alert_rules_defined(self):
        """Prometheus alerts.yml must contain required operational alerts."""
        alerts_path = REPO_ROOT / "infra" / "monitoring" / "prometheus" / "alerts.yml"
        self.assertTrue(alerts_path.exists(), "alerts.yml not found")
        content = alerts_path.read_text(encoding="utf-8")

        expected_alerts = [
            "DevSphereBackendDown",
            "DevSphereHigh5xxRate",
            "DevSphereHighLatencyP95",
            "DevSphereSolverSlow",
            "DevSphereQuartzJobFailures",
            "DevSphereOutboxBacklog",
            "DevSphereWebhookFailureSpike",
            "DevSphereSolverQueueSaturated",
            "DevSphereDeadLetterJobsPresent",
            "DevSphereExpiredJobLeases",
            "DevSphereBackupOverdue",
            "DevSphereJvmHeapPressure",
            "DevSphereExternalCircuitBreakerOpen",
            "DevSphereRedisCacheErrorSpike",
        ]
        for alert_name in expected_alerts:
            with self.subTest(alert=alert_name):
                pattern = rf"alert:\s+{alert_name}"
                self.assertTrue(
                    re.search(pattern, content),
                    f"Alert rule '{alert_name}' missing from alerts.yml",
                )

    def test_grafana_dashboards_expose_m10_metrics(self):
        """Grafana dashboards must include Week 10 resilience, queue health, cache, and external provider panels."""
        dashboards_dir = REPO_ROOT / "infra" / "monitoring" / "grafana" / "dashboards"

        jobs_solver = (dashboards_dir / "devsphere-jobs-solver.json").read_text(encoding="utf-8")
        for metric in (
            "devsphere_jobs_dead_lettered",
            "devsphere_jobs_expired_leases",
            "devsphere_solver_active_runs",
            "devsphere_solver_rejected_total",
            "devsphere_circuit_breaker_state",
        ):
            with self.subTest(dashboard="devsphere-jobs-solver.json", metric=metric):
                self.assertIn(metric, jobs_solver)

        api_jvm = (dashboards_dir / "devsphere-api-jvm.json").read_text(encoding="utf-8")
        for metric in (
            "devsphere_cache_requests_total",
            "devsphere_external_requests_total",
            "devsphere_external_duration_seconds_bucket",
        ):
            with self.subTest(dashboard="devsphere-api-jvm.json", metric=metric):
                self.assertIn(metric, api_jvm)

        db_backup = (dashboards_dir / "devsphere-database-backup.json").read_text(encoding="utf-8")
        self.assertIn('quartz_job=\\"nightlyBackupCheck\\"', db_backup)

    def test_nginx_security_headers_and_restrictions(self):
        """Nginx configuration must enforce security headers and protect internal endpoints."""
        sec_headers_path = REPO_ROOT / "infra" / "nginx" / "snippets" / "security-headers.conf"
        self.assertTrue(sec_headers_path.exists(), "security-headers.conf not found")
        sec_content = sec_headers_path.read_text(encoding="utf-8")

        self.assertIn("X-Frame-Options", sec_content)
        self.assertIn("X-Content-Type-Options", sec_content)
        self.assertIn("Content-Security-Policy", sec_content)

        devsphere_conf = REPO_ROOT / "infra" / "nginx" / "conf.d" / "devsphere.conf"
        self.assertTrue(devsphere_conf.exists(), "devsphere.conf not found")
        conf_content = devsphere_conf.read_text(encoding="utf-8")
        self.assertIn("/actuator", conf_content)

    def test_no_hardcoded_cloud_secrets(self):
        """Infra configs and scripts must not contain hardcoded private keys or access tokens."""
        dangerous_patterns = [
            re.compile(r"-----BEGIN (RSA|OPENSSH|EC|DSA) PRIVATE KEY-----"),
            re.compile(r"AKIA[0-9A-Z]{16}"),
        ]
        for path in REPO_ROOT.glob("infra/**/*"):
            if path.is_file():
                try:
                    text = path.read_text(encoding="utf-8", errors="ignore")
                except Exception:
                    continue
                for pat in dangerous_patterns:
                    match = pat.search(text)
                    self.assertIsNone(
                        match,
                        f"Found potential secret matching {pat.pattern} in {path}",
                    )


    def test_dockerfiles_security_and_non_root(self):
        """Dockerfiles must enforce multi-stage builds, non-root user UID 10001, and healthchecks."""
        backend_df = REPO_ROOT / "Dockerfile"
        self.assertTrue(backend_df.exists(), "Backend Dockerfile not found")
        backend_content = backend_df.read_text(encoding="utf-8")

        self.assertIn("FROM eclipse-temurin:27-jdk", backend_content)
        self.assertIn("FROM eclipse-temurin:27-jre", backend_content)
        self.assertIn("10001", backend_content)
        self.assertIn("USER devsphere:devsphere", backend_content)
        self.assertIn("tini", backend_content)
        self.assertIn("HEALTHCHECK", backend_content)
        self.assertIn("8081/actuator/health/readiness", backend_content)

        frontend_df = REPO_ROOT / "frontend" / "Dockerfile"
        self.assertTrue(frontend_df.exists(), "Frontend Dockerfile not found")
        frontend_content = frontend_df.read_text(encoding="utf-8")

        self.assertIn("FROM node:22-alpine", frontend_content)
        self.assertIn("10001", frontend_content)
        self.assertIn("USER nextjs", frontend_content)
        self.assertIn("HEALTHCHECK", frontend_content)
        self.assertIn("3000/login", frontend_content)

    def test_disaster_recovery_backup_pipeline(self):
        """Backup and restore scripts must enforce AES-256 PBKDF2 600k and integrity invariants."""
        common_path = REPO_ROOT / "infra" / "backup" / "backup-common.sh"
        self.assertTrue(common_path.exists())
        common_content = common_path.read_text(encoding="utf-8")

        self.assertIn("-aes-256-cbc", common_content)
        self.assertIn("-pbkdf2", common_content)
        self.assertIn("600000", common_content)

        backup_path = REPO_ROOT / "infra" / "backup" / "backup-postgres.sh"
        self.assertTrue(backup_path.exists())
        backup_content = backup_path.read_text(encoding="utf-8")
        self.assertIn("sha256_of", backup_content)
        self.assertIn(".meta.json", backup_content)

        restore_path = REPO_ROOT / "infra" / "backup" / "restore-verify.sh"
        self.assertTrue(restore_path.exists())
        restore_content = restore_path.read_text(encoding="utf-8")
        self.assertIn("DROP DATABASE IF EXISTS", restore_content)
        self.assertIn("trap cleanup EXIT", restore_content)
        self.assertIn("mktemp -d", restore_content)
        self.assertIn("sha256_of", restore_content)
        self.assertIn('openssl enc -d "${ENC_ARGS[@]}"', restore_content)
        self.assertIn("--exit-on-error", restore_content)
        self.assertIn("010:t|010:true|10:t|10:true)", restore_content)
        self.assertIn("011:t|011:true|11:t|11:true|", restore_content)
        self.assertIn("016:t|016:true|16:t|16:true|", restore_content)
        self.assertIn("017:t|017:true|17:t|17:true|", restore_content)
        self.assertIn("018:t|018:true|18:t|18:true)", restore_content)
        self.assertIn('"${TABLE_COUNT}" == "36"', restore_content)
        self.assertIn('"${TABLE_COUNT}" == "37"', restore_content)
        self.assertIn('"${INVITATION_TABLE_COUNT}" == "1"', restore_content)
        self.assertIn("table_name = 'project_invitations'", restore_content)

    def test_observability_pipeline_and_log_shipping(self):
        """Prometheus, Loki, and Alloy configurations must define valid observability pipelines."""
        prom_path = REPO_ROOT / "infra" / "monitoring" / "prometheus" / "prometheus.yml"
        self.assertTrue(prom_path.exists())
        prom_content = prom_path.read_text(encoding="utf-8")
        self.assertIn("backend:8081", prom_content)
        self.assertIn("/actuator/prometheus", prom_content)
        self.assertIn("admin-token", prom_content)

        loki_path = REPO_ROOT / "infra" / "monitoring" / "loki" / "loki-config.yml"
        self.assertTrue(loki_path.exists())
        loki_content = loki_path.read_text(encoding="utf-8")
        self.assertIn("3100", loki_content)
        self.assertIn("retention_enabled: true", loki_content)

        alloy_path = REPO_ROOT / "infra" / "monitoring" / "alloy" / "config.alloy"
        self.assertTrue(alloy_path.exists())
        alloy_content = alloy_path.read_text(encoding="utf-8")
        self.assertIn("/var/lib/docker/containers/*/*-json.log", alloy_content)
        self.assertIn("http://loki:3100/loki/api/v1/push", alloy_content)

    def test_ci_pipeline_structure_and_gates(self):
        """CI pipeline must enforce concurrency controls, timeouts, and all required quality gates."""
        ci_path = REPO_ROOT / ".github" / "workflows" / "ci.yml"
        self.assertTrue(ci_path.exists())
        ci_content = ci_path.read_text(encoding="utf-8")

        self.assertIn("concurrency:", ci_content)
        self.assertIn("cancel-in-progress:", ci_content)
        self.assertIn("backend-verify:", ci_content)
        self.assertIn("frontend-check:", ci_content)
        self.assertIn("frontend-e2e:", ci_content)
        self.assertIn("infra-and-ai-verify:", ci_content)
        self.assertIn("timeout-minutes:", ci_content)
        self.assertIn("java-version: '27'", ci_content)
        self.assertIn("./mvnw -B verify", ci_content)
        self.assertIn("openssl rand -base64 32", ci_content)
        self.assertNotIn("dGVzdF9zaWduaW5n", ci_content)
        self.assertIn("npm run test:e2e", ci_content)
        self.assertIn("tests/infra", ci_content)

    def test_gitguardian_config_excludes_test_fixtures(self):
        """GitGuardian configuration must exist with v2 schema ignoring test and doc fixtures."""
        gg_path = REPO_ROOT / ".gitguardian.yaml"
        self.assertTrue(gg_path.exists(), ".gitguardian.yaml not found")
        gg_content = gg_path.read_text(encoding="utf-8")

        self.assertIn("version: 2", gg_content)
        self.assertIn("secret:", gg_content)
        self.assertIn("ignored_paths:", gg_content)
        self.assertIn('"src/test/**"', gg_content)

    def test_env_example_documents_m9_variables_without_secrets(self):
        """Verify .env.example documents Week 9 Redis/solver/security vars with zero secret literals."""
        env_example = REPO_ROOT / ".env.example"
        self.assertTrue(env_example.exists(), ".env.example not found")
        content = env_example.read_text(encoding="utf-8")

        for expected_var in (
            "REDIS_ENABLED",
            "REDIS_HOST",
            "REDIS_PORT",
            "REDIS_USERNAME",
            "REDIS_TLS_ENABLED",
            "SOLVER_MAX_CONCURRENT_GLOBAL",
            "SOLVER_MAX_CONCURRENT_PER_PROJECT",
            "SOLVER_ACQUIRE_TIMEOUT_MS",
            "SECURITY_RATE_LIMIT_ENABLED",
            "AUTH_RATE_LIMIT_PER_IP_5M",
            "WEBHOOK_RATE_LIMIT_PER_IP_5M",
        ):
            with self.subTest(var=expected_var):
                self.assertIn(expected_var, content)

        forbidden_secret_patterns = [
            re.compile(r"sk-[A-Za-z0-9_-]{12,}"),
            re.compile(r"-----BEGIN (RSA|OPENSSH|EC|DSA|PRIVATE) KEY-----"),
            re.compile(r"AKIA[0-9A-Z]{16}"),
            re.compile(r"Password123!"),
            re.compile(r"DevSphere\S*2026!"),
        ]
        for pat in forbidden_secret_patterns:
            self.assertIsNone(
                pat.search(content),
                f".env.example contains forbidden secret-like pattern: {pat.pattern}",
            )

    def test_ci_workflow_m10_upgrades_and_docker_verify(self):
        """M10 CI pipeline must use postgres:18.7, zero-skip XML gate, failure artifacts, and docker UID 10001 verify."""
        ci_path = REPO_ROOT / ".github" / "workflows" / "ci.yml"
        self.assertTrue(ci_path.exists(), "ci.yml not found")
        ci_content = ci_path.read_text(encoding="utf-8")

        self.assertIn("postgres:18.7", ci_content)
        self.assertNotIn("postgres:16-alpine", ci_content)

        # Zero-skipped-tests XML gate
        self.assertIn("xml.etree.ElementTree", ci_content)
        self.assertIn("target/surefire-reports/*.xml", ci_content)
        self.assertIn("target/failsafe-reports/*.xml", ci_content)
        self.assertIn("total > 0", ci_content)
        self.assertIn("failures == 0", ci_content)
        self.assertIn("errors == 0", ci_content)
        self.assertIn("skipped == 0", ci_content)

        # Failure diagnostic artifact uploads
        self.assertIn("actions/upload-artifact@v4", ci_content)
        self.assertIn("if: failure()", ci_content)
        self.assertIn("target/surefire-reports", ci_content)
        self.assertIn("target/failsafe-reports", ci_content)
        self.assertIn("frontend/playwright-report", ci_content)

        # 5th job: docker-package-verify
        self.assertIn("docker-package-verify:", ci_content)
        self.assertIn("docker/setup-buildx-action@v3", ci_content)
        self.assertIn("devsphere-backend:ci", ci_content)
        self.assertIn("devsphere-frontend:ci", ci_content)
        self.assertIn(
            "NEXT_PUBLIC_API_BASE_URL=https://api.devsphere.example/api/v1",
            ci_content,
        )
        self.assertIn("--entrypoint id", ci_content)
        self.assertIn("10001", ci_content)

    def test_cd_aws_deploy_workflow_security_and_rollback(self):
        """M10 CD workflow must enforce immutable SHA publishing, Secrets Manager deploy, rollback, and zero hardcoded secrets."""
        cd_path = REPO_ROOT / ".github" / "workflows" / "cd-aws-deploy.yml"
        self.assertTrue(cd_path.exists(), "cd-aws-deploy.yml not found")
        cd_content = cd_path.read_text(encoding="utf-8")

        for expected in (
            "workflow_dispatch:",
            "staging",
            "production",
            "run_rollback_on_failure:",
            "'v*.*.*'",
            "cd-deploy-${{ inputs.environment || 'production' }}",
            "cancel-in-progress: false",
            "permissions:",
            "contents: read",
            "packages: write",
            "verify-gates:",
            "tests/infra",
            "tests/ai",
            "build-and-publish-images:",
            "ghcr.io",
            "${{ secrets.GITHUB_TOKEN }}",
            "${{ github.sha }}",
            "docker buildx imagetools",
            "@${{ steps.backend.outputs.digest }}",
            "@${{ steps.frontend.outputs.digest }}",
            "needs.build-and-publish-images.outputs.backend_image",
            "needs.build-and-publish-images.outputs.frontend_image",
            "--published",
            "DEPLOY_RUN_ID",
            "deploy-aws-ec2:",
            "timeout-minutes: 20",
            "${{ secrets.AWS_EC2_HOST }}",
            "${{ secrets.AWS_EC2_USER }}",
            "${{ secrets.AWS_EC2_SSH_KEY }}",
            "${{ secrets.AWS_SECRETS_MANAGER_ID }}",
            "IMAGE_TAG=${{ github.sha }} ./infra/aws/deploy.sh --from-secrets-manager",
            "/healthz",
            "/login",
            "if: failure() && (inputs.run_rollback_on_failure != false)",
            "./infra/aws/deploy.sh --rollback",
        ):
            with self.subTest(expected=expected):
                self.assertIn(expected, cd_content)

        forbidden_patterns = [
            re.compile(r"-----BEGIN (RSA|OPENSSH|EC|DSA|PRIVATE) KEY-----"),
            re.compile(r"AKIA[0-9A-Z]{16}"),
            re.compile(r"sk-[A-Za-z0-9_-]{12,}"),
            re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b"),
        ]
        for pat in forbidden_patterns:
            self.assertIsNone(
                pat.search(cd_content),
                f"cd-aws-deploy.yml contains forbidden literal matching {pat.pattern}",
            )

    def test_nginx_websocket_exact_location_and_body_size(self):
        """Nginx must route exact /ws STOMP endpoint to backend, enforce 20m body size, and restrict /actuator."""
        nginx_conf = (REPO_ROOT / "infra" / "nginx" / "nginx.conf").read_text(encoding="utf-8")
        self.assertIn("client_max_body_size 20m;", nginx_conf)

        devsphere_conf = (REPO_ROOT / "infra" / "nginx" / "conf.d" / "devsphere.conf").read_text(encoding="utf-8")
        self.assertIn("location = /ws", devsphere_conf)
        self.assertIn("location /ws/", devsphere_conf)
        self.assertLess(
            devsphere_conf.index("location = /ws"),
            devsphere_conf.index("location /ws/"),
            "location = /ws must appear above location /ws/",
        )
        self.assertIn("client_max_body_size 20m;", devsphere_conf)
        self.assertIn("limit_conn conn_per_ip 10;", devsphere_conf)
        self.assertIn("include /etc/nginx/snippets/proxy-backend.conf;", devsphere_conf)
        self.assertIn("proxy_set_header Upgrade $http_upgrade;", devsphere_conf)
        self.assertIn("proxy_set_header Connection $connection_upgrade;", devsphere_conf)
        self.assertIn("proxy_read_timeout 3600s;", devsphere_conf)
        self.assertIn("proxy_send_timeout 3600s;", devsphere_conf)
        self.assertIn("location ^~ /actuator/", devsphere_conf)
        self.assertIn("deny all;", devsphere_conf)

    def test_deploy_sh_hardening_rollback_and_ws_smoke_check(self):
        """deploy.sh must harden Secrets Manager parsing, snapshot state, support --rollback, and smoke-check /ws."""
        deploy_path = REPO_ROOT / "infra" / "aws" / "deploy.sh"
        self.assertTrue(deploy_path.exists(), "infra/aws/deploy.sh not found")
        self.assertTrue(os.access(deploy_path, os.X_OK), "infra/aws/deploy.sh must be executable")
        content = deploy_path.read_text(encoding="utf-8")

        for expected in (
            "--from-secrets-manager",
            "--skip-backup",
            "--rollback",
            "^[A-Z_][A-Z0-9_]*$",
            "os.replace",
            "0o600",
            ".deploy-previous-state",
            "IMAGE_TAG",
            "/healthz",
            "/actuator/health",
            "/ws",
            "Upgrade: websocket",
            "text/html",
        ):
            with self.subTest(expected=expected):
                self.assertIn(expected, content)

    def test_rotate_secrets_script_and_governance_files(self):
        """rotate-secrets.sh must be valid/executable and all root governance files must exist."""
        rotate_path = REPO_ROOT / "infra" / "aws" / "rotate-secrets.sh"
        self.assertTrue(rotate_path.exists(), "infra/aws/rotate-secrets.sh not found")
        self.assertTrue(os.access(rotate_path, os.X_OK), "infra/aws/rotate-secrets.sh must be executable")

        res = subprocess.run(["bash", "-n", str(rotate_path)], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"bash -n failed for rotate-secrets.sh:\n{res.stderr}")

        content = rotate_path.read_text(encoding="utf-8")
        for expected in (
            "--secret-id",
            "--rotate",
            "--dry-run",
            "--redeploy",
            "AUTH_SESSION_SIGNING_KEY",
            "AUTH_OTP_HMAC_KEY",
            "BACKUP_ENCRYPTION_KEY",
            "STORAGE_SIGNING_SECRET",
            "openssl rand -base64 48",
            "file:///dev/stdin",
            "--from-secrets-manager",
            "--skip-build",
            "--skip-backup",
        ):
            with self.subTest(expected=expected):
                self.assertIn(expected, content)

        for gov_file in ("LICENSE", "CODE_OF_CONDUCT.md", "SECURITY.md", "CONTRIBUTING.md", "README.md"):
            with self.subTest(file=gov_file):
                path = REPO_ROOT / gov_file
                self.assertTrue(path.exists(), f"{gov_file} missing from repository root")
                self.assertGreater(len(path.read_text(encoding="utf-8").strip()), 0)

        license_text = (REPO_ROOT / "LICENSE").read_text(encoding="utf-8")
        self.assertIn("MIT License", license_text)
        self.assertIn("DevSphere Platform", license_text)

        coc_text = (REPO_ROOT / "CODE_OF_CONDUCT.md").read_text(encoding="utf-8")
        self.assertIn("Contributor Covenant", coc_text)
        self.assertIn("2.1", coc_text)
        self.assertIn("DevSphere Platform", coc_text)

    def test_env_example_documents_m10_resilience_variables(self):
        """Verify .env.example documents Week 10 resilience variables with zero secrets."""
        content = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")
        for expected in (
            "AI_SECRET_ENCRYPTION_KEY=",
            "RESILIENCE_AI_FAILURE_THRESHOLD=5",
            "RESILIENCE_AI_OPEN_COOLDOWN_MS=30000",
            "RESILIENCE_AI_MAX_CONCURRENT=16",
            "RESILIENCE_GITHUB_FAILURE_THRESHOLD=5",
            "RESILIENCE_GITHUB_OPEN_COOLDOWN_MS=30000",
            "RESILIENCE_GITHUB_MAX_CONCURRENT=16",
        ):
            with self.subTest(var=expected):
                self.assertIn(expected, content)

    def test_release_verify_script_and_ci_cd_wiring(self):
        """verify-release-v1.sh must exist, be executable/valid, and be wired into CI and CD gates."""
        script_path = REPO_ROOT / "infra" / "release" / "verify-release-v1.sh"
        self.assertTrue(script_path.exists(), "infra/release/verify-release-v1.sh not found")
        self.assertTrue(os.access(script_path, os.X_OK), "verify-release-v1.sh must be executable")

        res = subprocess.run(["bash", "-n", str(script_path)], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"bash -n failed for verify-release-v1.sh:\n{res.stderr}")

        ci_content = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
        self.assertIn("infra/release/verify-release-v1.sh", ci_content)

        cd_content = (REPO_ROOT / ".github" / "workflows" / "cd-aws-deploy.yml").read_text(encoding="utf-8")
        self.assertIn("infra/release/verify-release-v1.sh", cd_content)

    def test_spring_environment_profiles_and_backup_retention_properties(self):
        """local, staging, and prod profiles must enforce environment-appropriate defaults with zero secrets."""
        resources_dir = REPO_ROOT / "src" / "main" / "resources"
        local_props = (resources_dir / "application-local.properties").read_text(encoding="utf-8")
        staging_props = (resources_dir / "application-staging.properties").read_text(encoding="utf-8")
        prod_props = (resources_dir / "application-prod.properties").read_text(encoding="utf-8")
        base_props = (resources_dir / "application.properties").read_text(encoding="utf-8")

        self.assertIn("devsphere.storage.s3.mode=${STORAGE_MODE:local}", local_props)
        self.assertIn("devsphere.ai.allow-loopback-self-host=true", local_props)
        self.assertIn("devsphere.github.app.allow-loopback-api=true", local_props)
        self.assertIn("devsphere.auth.oauth.allow-loopback=true", local_props)

        for env_name, content in (("staging", staging_props), ("prod", prod_props)):
            with self.subTest(profile=env_name):
                self.assertIn("management.server.port=8081", content)
                self.assertIn("server.forward-headers-strategy=framework", content)
                self.assertIn("devsphere.ai.allow-loopback-self-host=false", content)
                self.assertIn("devsphere.github.app.allow-loopback-api=false", content)
                self.assertIn("devsphere.auth.oauth.allow-loopback=false", content)

        self.assertIn("devsphere.storage.s3.mode=${STORAGE_MODE:aws}", staging_props)
        self.assertIn("devsphere.seed.demo.enabled=${DEVSPHERE_SEED_DEMO_ENABLED:false}", staging_props)
        self.assertIn("devsphere.seed.demo.enabled=false", prod_props)

        for expected in (
            "devsphere.backup.directory=${BACKUP_DIRECTORY:}",
            "devsphere.operations.retention.sessions-days=${RETENTION_SESSIONS_DAYS:30}",
            "devsphere.operations.retention.tokens-days=${RETENTION_TOKENS_DAYS:7}",
            "devsphere.operations.retention.jobs-days=${RETENTION_JOBS_DAYS:30}",
            "devsphere.operations.retention.github-events-days=${RETENTION_GITHUB_EVENTS_DAYS:90}",
        ):
            with self.subTest(prop=expected):
                self.assertIn(expected, base_props)

        forbidden = [
            re.compile(r"-----BEGIN (RSA|OPENSSH|EC|DSA|PRIVATE) KEY-----"),
            re.compile(r"AKIA[0-9A-Z]{16}"),
            re.compile(r"sk-[A-Za-z0-9_-]{12,}"),
        ]
        for name, content in (("local", local_props), ("staging", staging_props), ("prod", prod_props)):
            for pat in forbidden:
                self.assertIsNone(pat.search(content), f"application-{name}.properties contains secret pattern")

    def test_ai_golden_evals_wired_in_ci_and_cd(self):
        """AI golden eval suite must exist and be wired into both CI and CD verification gates."""
        dataset_path = REPO_ROOT / "tests" / "ai-evals" / "golden_dataset.json"
        eval_test_path = REPO_ROOT / "tests" / "ai-evals" / "test_ai_golden_evals.py"
        self.assertTrue(dataset_path.exists(), "tests/ai-evals/golden_dataset.json not found")
        self.assertTrue(eval_test_path.exists(), "tests/ai-evals/test_ai_golden_evals.py not found")

        expected_cmd = "python3 -m unittest discover -s tests/ai-evals -v"
        ci_content = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
        self.assertIn(expected_cmd, ci_content)

        cd_content = (REPO_ROOT / ".github" / "workflows" / "cd-aws-deploy.yml").read_text(encoding="utf-8")
        self.assertIn(expected_cmd, cd_content)

    def test_vps_6gb_override_bootstrap_and_guide(self):
        """6 GB VPS compose override and bootstrap script must stay tuned, safe, and secret-free."""
        vps_compose = REPO_ROOT / "compose.vps.yaml"
        self.assertTrue(vps_compose.exists(), "compose.vps.yaml not found")
        vps_content = vps_compose.read_text(encoding="utf-8")
        for expected in (
            'CLAMD_CONF_ConcurrentDatabaseReload: "no"',
            "memory: 1600m",
            "memory: 2g",
            "memory: 1g",
            "memory: 512m",
            "-Xmx1400m",
            'profiles: ["monitoring"]',
        ):
            with self.subTest(expected=expected):
                self.assertIn(expected, vps_content)

        bootstrap = REPO_ROOT / "infra" / "vps" / "vps-bootstrap.sh"
        self.assertTrue(bootstrap.exists(), "infra/vps/vps-bootstrap.sh not found")
        self.assertTrue(os.access(bootstrap, os.X_OK), "vps-bootstrap.sh must be executable")
        res = subprocess.run(["bash", "-n", str(bootstrap)], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)
        bootstrap_text = bootstrap.read_text(encoding="utf-8")
        self.assertIn("SWAP_SIZE_GB:-4", bootstrap_text)
        self.assertIn("devsphere-vps.service", bootstrap_text)

        service = REPO_ROOT / "infra" / "vps" / "devsphere-vps.service"
        self.assertTrue(service.exists(), "infra/vps/devsphere-vps.service not found")
        self.assertIn("-f compose.prod.yaml -f compose.vps.yaml", service.read_text(encoding="utf-8"))

        guide = REPO_ROOT / "docs" / "vps-deploy.vi.md"
        self.assertTrue(guide.exists(), "docs/vps-deploy.vi.md not found")
        guide_text = guide.read_text(encoding="utf-8")
        self.assertIn("deploy.sh --vps", guide_text)
        self.assertIn("BOOTSTRAP_ADMIN_EMAIL", guide_text)
        self.assertIn("OAUTH_GOOGLE_REDIRECT_URI", guide_text)
        self.assertIn("SPRING_MAIL_PROPERTIES_MAIL_SMTP_STARTTLS_ENABLE=true", guide_text)


if __name__ == "__main__":
    unittest.main()
