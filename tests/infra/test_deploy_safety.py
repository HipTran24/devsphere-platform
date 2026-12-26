"""Run the EC2 release script in an isolated fixture. No external commands contact a real host."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
BACKEND = "ghcr.io/demo/devsphere-backend@sha256:" + "a" * 64
FRONTEND = "ghcr.io/demo/devsphere-frontend@sha256:" + "b" * 64

# The fake engine records calls and models old IDs, selected registry images
# and immutable tags made from rollback IDs. It never invokes Docker.
DOCKER = r"""#!/usr/bin/env bash
set -eu
printf '%s\n' "$*" >> calls
case "$1" in
  login) [[ "$*" == *--password-stdin* ]]; read -r input; [[ -n "$input" ]] ;;
  pull) ;;
  compose)
    case "$*" in
      *'config --images'*) printf '%s\n' "$BACKEND_IMAGE" "$FRONTEND_IMAGE" "${NGINX_IMAGE:-nginx:previous}" ;;
      *'up -d --no-build'*|*'up -d --no-deps'*) touch rolled ;;
    esac ;;
  image)
    case "$2" in
      tag) [[ "$4" == *"restore-${3#sha256:}" ]] ;;
      inspect) printf 'sha256:%s\n' "${5##*[:-]}" ;;
      *) exit 22 ;;
    esac ;;
  inspect)
    service="${4#devsphere-}"
    case "$3" in
      *Config.Image*) echo "legacy/$service:previous" ;;
      *Health.Status*) echo healthy ;;
      *Image*)
        if [[ ! -f rolled ]]; then
          case "$service" in backend) n=1 ;; frontend) n=2 ;; nginx) n=3 ;; esac
          printf 'sha256:%064d\n' "$n"
        elif [[ "${DRIFT:-}" == "$service" ]]; then
          printf 'sha256:%064d\n' 4
        else
          case "$service" in backend) ref="$BACKEND_IMAGE" ;; frontend) ref="$FRONTEND_IMAGE" ;; nginx) ref="$NGINX_IMAGE" ;; esac
          printf 'sha256:%s\n' "${ref##*[:-]}"
        fi ;;
    esac ;;
  *) exit 23 ;;
esac
"""

BACKUP = r"""#!/usr/bin/env python3
import hashlib, os, pathlib, sys
assert os.environ["PG_FORCE_DOCKER"] == "1"
assert os.environ["BACKUP_READER_GID"] == "10001"
assert len(os.environ["BACKUP_ENCRYPTION_KEY"]) >= 32
assert sys.argv[1] == "--dir"
with open("calls", "a") as log:
    print("backup", file=log)
mode = os.getenv("BACKUP_RESULT")
if mode == "fail":
    sys.exit(8)
if mode == "noop":
    sys.exit(0)
dump = pathlib.Path(sys.argv[2]) / "devsphere_backup_fixture.dump.enc"
dump.parent.mkdir(exist_ok=True)
dump.write_bytes(b"x" * 2048)
digest = hashlib.sha256(dump.read_bytes()).hexdigest() if mode != "corrupt" else "bad"
dump.with_suffix(".enc.sha256").write_text(f"{digest}  {dump.name}\n")
"""


class DeploySafetyTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.deploy = self.root / "infra/aws/deploy.sh"
        self.deploy.parent.mkdir(parents=True)
        shutil.copy2(ROOT / "infra/aws/deploy.sh", self.deploy)
        self.write_command("docker", DOCKER)
        self.write_command("flock", "#!/bin/sh\nexit 0\n")
        self.write_command("curl", """#!/bin/sh
case "$*" in *actuator*) echo 404 ;; */ws*) echo 401 ;; esac
""")
        self.write_command("infra/backup/backup-postgres.sh", BACKUP)
        fixture = self.root / ".env"
        keys = ("MIGRATION_PASSWORD DATABASE_PASSWORD REDIS_PASSWORD AUTH_SESSION_SIGNING_KEY "
                "AI_SECRET_ENCRYPTION_KEY AWS_REGION S3_BUCKET NGINX_SERVER_NAME GRAFANA_ADMIN_PASSWORD BACKUP_ENCRYPTION_KEY")
        fixture.write_text("".join(f"{key}={'fixture-only-' * 3}\n" for key in keys.split()))
        fixture.chmod(0o600)

    def write_command(self, name, body):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(body)
        path.chmod(0o700)

    def run_script(self, *args, **overrides):
        env = dict(PATH=str(self.root) + os.pathsep + os.environ["PATH"],
                   BACKEND_IMAGE=BACKEND, FRONTEND_IMAGE=FRONTEND,
                   BACKUP_HOST_DIR=str(self.root / "backups"), DEPLOY_RUN_ID="123-1",
                   GHCR_USER="demo", HEALTH_TIMEOUT_SECONDS="1")
        env.update(overrides)
        proc = subprocess.run(["bash", str(self.deploy), "--published", *args], cwd=self.root,
                              env=env, text=True, input="registry-fixture\n", timeout=30, capture_output=True)
        self.assertNotIn("fixture-only-", proc.stdout + proc.stderr)
        self.assertNotIn("registry-fixture", proc.stdout + proc.stderr)
        return proc

    def test_pinned_release_and_previous_image_ids_survive_rollback(self):
        deploy = self.run_script()
        self.assertEqual(deploy.returncode, 0, deploy.stderr)
        calls = (self.root / "calls").read_text()
        self.assertIn("pull " + BACKEND, calls)
        self.assertIn("pull " + FRONTEND, calls)
        self.assertNotIn(" build ", calls)
        self.assertLess(calls.index("up -d --wait postgres redis clamav"), calls.index("backup\n"))
        self.assertLess(calls.index("backup\n"), calls.index("database-setup"))
        self.assertLess(calls.index("database-setup"), calls.index("up -d --no-build"))
        self.assertIn(BACKEND, (self.root / ".deploy-images").read_text())
        wrong_run = self.run_script("--rollback", DEPLOY_RUN_ID="124-1")
        self.assertNotEqual(wrong_run.returncode, 0)
        rollback = self.run_script("--rollback")
        self.assertEqual(rollback.returncode, 0, rollback.stderr)
        pins = (self.root / ".deploy-images").read_text()
        for i, name in enumerate(["backend", "frontend", "nginx"], start=1):
            self.assertIn(f"devsphere/{name}:restore-{i:064d}", pins)
        self.assertIn("--no-build --pull never", (self.root / "calls").read_text())

    def test_backup_failure_or_missing_artifact_stops_before_migration(self):
        for mode in ["fail", "noop", "corrupt"]:
            with self.subTest(mode=mode):
                proc = self.run_script(BACKUP_RESULT=mode)
                self.assertNotEqual(proc.returncode, 0)
                calls = (self.root / "calls").read_text()
                self.assertIn("backup\n", calls)
                self.assertNotIn("database-setup", calls)
                self.assertFalse((self.root / "rolled").exists())
                self.assertFalse((self.root / ".deploy-previous-state").exists())

    def test_image_mismatch_blocks_success_and_persistence(self):
        result = self.run_script(DRIFT="frontend")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Running frontend image differs", result.stderr)
        self.assertFalse((self.root / ".deploy-images").exists())

    def test_published_releases_require_digests_and_backup(self):
        for result in [self.run_script("--skip-backup"), self.run_script(BACKEND_IMAGE="ghcr.io/demo/devsphere-backend:latest")]:
            self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "calls").exists())

    def test_missing_ai_encryption_key_blocks_deploy_preflight(self):
        env_file = self.root / ".env"
        filtered = "\n".join(
            line for line in env_file.read_text().splitlines()
            if not line.startswith("AI_SECRET_ENCRYPTION_KEY=")
        ) + "\n"
        env_file.write_text(filtered)
        env_file.chmod(0o600)
        proc = self.run_script()
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("AI_SECRET_ENCRYPTION_KEY", proc.stderr)
        calls = (self.root / "calls").read_text() if (self.root / "calls").exists() else ""
        self.assertNotIn("backup", calls)
        self.assertNotIn("database-setup", calls)
        self.assertNotIn("up -d", calls)
        self.assertFalse((self.root / "rolled").exists())

    def test_vps_mode_layers_vps_compose_file(self):
        shutil.copy2(ROOT / "compose.vps.yaml", self.root / "compose.vps.yaml")
        proc = self.run_script("--vps")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        calls = (self.root / "calls").read_text()
        self.assertIn("compose.vps.yaml", calls)
        self.assertIn("backup\n", calls)
        self.assertIn("database-setup", calls)
