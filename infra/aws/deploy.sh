#!/usr/bin/env bash
# Build, roll out, verify, and roll back the DevSphere production stack on EC2 or a Linux VPS.
#
#   infra/aws/deploy.sh [--vps] [--pull] [--from-secrets-manager [id]] [--published | --skip-build] [--rollback]
#
#   --vps                         layer compose.vps.yaml (6 GB RAM / 4 vCPU tuning; optional monitoring profile)
#   --pull                        git pull --ff-only before building
#   --from-secrets-manager [id]   render .env from AWS Secrets Manager (uses id or SECRETS_MANAGER_SECRET_ID;
#                                 validates keys/values and writes atomically with mode 600)
#   --published                   pull GHCR images pinned by digest, never build on EC2
#   --skip-build                  reuse the running release for a configuration change
#   --skip-backup                 only for --skip-build with unchanged running images
#   --rollback                    restore previous image IDs from .deploy-previous-state, restart
#                                 backend, frontend, and nginx, and re-run health verification
#
# Secrets are never printed. Only variable NAMES are reported when validation fails.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"
STATE_FILE="${ROOT_DIR}/.deploy-previous-state"
COMPOSE=(docker compose -f "${ROOT_DIR}/compose.prod.yaml" --env-file "${ENV_FILE}")
PULL=0
FROM_SM=0
SECRET_ID_ARG=""
BUILD=1
SKIP_BACKUP=0
ROLLBACK=0
PUBLISHED=0
DEPLOY_RUN_ID="${DEPLOY_RUN_ID:-manual}"
HEALTH_TIMEOUT_SECONDS="${HEALTH_TIMEOUT_SECONDS:-300}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --vps)
      COMPOSE=(docker compose -f "${ROOT_DIR}/compose.prod.yaml" -f "${ROOT_DIR}/compose.vps.yaml" --env-file "${ENV_FILE}")
      shift
      ;;
    --pull)
      PULL=1
      shift
      ;;
    --from-secrets-manager)
      FROM_SM=1
      if [[ $# -gt 1 && "${2}" != -* ]]; then
        SECRET_ID_ARG="$2"
        shift 2
      else
        shift
      fi
      ;;
    --from-secrets-manager=*)
      FROM_SM=1
      SECRET_ID_ARG="${1#*=}"
      shift
      ;;
    --published)
      PUBLISHED=1
      BUILD=0
      shift
      ;;
    --skip-build)
      BUILD=0
      shift
      ;;
    --skip-backup)
      SKIP_BACKUP=1
      shift
      ;;
    --rollback)
      ROLLBACK=1
      shift
      ;;
    -h|--help)
      sed -n '2,14p' "${BASH_SOURCE[0]}"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 64
      ;;
  esac
done

log() { printf '==> %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

read_env_value() {
  local file="$1"
  local key="$2"
  python3 - "${file}" "${key}" <<'PY'
import sys

path, target = sys.argv[1], sys.argv[2]
val = ""
try:
    with open(path, "r", encoding="utf-8") as fh:
        for raw_line in fh:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip() == target:
                v = v.strip()
                if len(v) >= 2 and ((v[0] == '"' and v[-1] == '"') or (v[0] == "'" and v[-1] == "'")):
                    v = v[1:-1]
                val = v
except FileNotFoundError:
    pass
sys.stdout.write(val)
PY
}

snapshot_previous_state() {
  local prev_env_tag="${1:-}"
  local backend_img backend_id frontend_img frontend_id nginx_img nginx_id prev_tag

  backend_img="$(docker inspect --format '{{.Config.Image}}' devsphere-backend 2>/dev/null || true)"
  backend_id="$(docker inspect --format '{{.Image}}' devsphere-backend 2>/dev/null || true)"
  frontend_img="$(docker inspect --format '{{.Config.Image}}' devsphere-frontend 2>/dev/null || true)"
  frontend_id="$(docker inspect --format '{{.Image}}' devsphere-frontend 2>/dev/null || true)"
  nginx_img="$(docker inspect --format '{{.Config.Image}}' devsphere-nginx 2>/dev/null || true)"
  nginx_id="$(docker inspect --format '{{.Image}}' devsphere-nginx 2>/dev/null || true)"

  prev_tag=""
  if [[ "${backend_img}" == *@sha256:* ]]; then
    prev_tag="${backend_img##*@sha256:}"
  elif [[ -n "${backend_img}" && "${backend_img}" == *:* ]]; then
    prev_tag="${backend_img##*:}"
  elif [[ -n "${prev_env_tag}" ]]; then
    prev_tag="${prev_env_tag}"
  else
    prev_tag="${IMAGE_TAG:-${DEVSPHERE_VERSION:-latest}}"
  fi

  log "Snapshotting previous deployment state to ${STATE_FILE}"
  python3 - "${STATE_FILE}" "${prev_tag}" "${backend_img}" "${backend_id}" "${frontend_img}" "${frontend_id}" "${nginx_img}" "${nginx_id}" "${DEPLOY_RUN_ID}" <<'PY'
import datetime
import os
import sys
import tempfile

(
    state_path,
    image_tag,
    backend_img,
    backend_id,
    frontend_img,
    frontend_id,
    nginx_img,
    nginx_id,
    run_id,
) = sys.argv[1:10]

lines = [
    f"DEPLOY_RUN_ID={run_id}",
    f"IMAGE_TAG={image_tag}",
    f"BACKEND_IMAGE={backend_img}",
    f"BACKEND_IMAGE_ID={backend_id}",
    f"FRONTEND_IMAGE={frontend_img}",
    f"FRONTEND_IMAGE_ID={frontend_id}",
    f"NGINX_IMAGE={nginx_img}",
    f"NGINX_IMAGE_ID={nginx_id}",
    f"SNAPSHOT_AT={datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}",
]

state_dir = os.path.dirname(os.path.abspath(state_path))
fd, tmp_path = tempfile.mkstemp(prefix=".deploy-previous-state.", dir=state_dir)
try:
    os.chmod(tmp_path, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
    os.replace(tmp_path, state_path)
    os.chmod(state_path, 0o600)
except Exception:
    if os.path.exists(tmp_path):
        os.unlink(tmp_path)
    raise
PY
}

verify_health() {
  log "Waiting for backend readiness (timeout ${HEALTH_TIMEOUT_SECONDS}s)"
  local deadline=$((SECONDS + HEALTH_TIMEOUT_SECONDS))
  until [[ "$(docker inspect --format '{{.State.Health.Status}}' devsphere-backend 2>/dev/null || echo starting)" == "healthy" ]]; do
    if (( SECONDS >= deadline )); then
      die "backend did not become healthy in time"
    fi
    sleep 5
  done

  log "Smoke testing the edge proxy"
  curl -fsS --max-time 10 http://127.0.0.1/healthz >/dev/null || die "nginx /healthz failed"

  local actuator_status
  actuator_status="$(curl -ks -o /dev/null -w '%{http_code}' --max-time 10 https://127.0.0.1/actuator/health || true)"
  [[ "${actuator_status}" == "404" ]] || die "actuator must not be reachable through nginx (got HTTP ${actuator_status})"

  log "Smoke testing WebSocket /ws upgrade routing"
  local ws_headers ws_body ws_status server_name
  ws_headers="$(mktemp)"
  ws_body="$(mktemp)"
  server_name="$(read_env_value "${ENV_FILE}" "NGINX_SERVER_NAME")"
  ws_status="$(curl -ks --http1.1 -D "${ws_headers}" -o "${ws_body}" -w '%{http_code}' --max-time 5 \
    -H "Host: ${server_name:-localhost}" \
    -H "Connection: Upgrade" \
    -H "Upgrade: websocket" \
    -H "Sec-WebSocket-Version: 13" \
    -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
    https://127.0.0.1/ws || true)"

  case "${ws_status}" in
    101|400|401|403|426) ;;
    *)
      rm -f "${ws_headers}" "${ws_body}"
      die "WebSocket /ws upgrade smoke check failed (expected backend handshake/auth response, got HTTP ${ws_status})"
      ;;
  esac

  if grep -qi 'text/html' "${ws_headers}" || grep -qiE '<!doctype html|<html' "${ws_body}"; then
    rm -f "${ws_headers}" "${ws_body}"
    die "WebSocket /ws routed to HTML/frontend instead of backend (HTTP ${ws_status})"
  fi
  rm -f "${ws_headers}" "${ws_body}"
}

# Keep a local rollback tag for non-registry images. Never trust a mutable
# previous tag to still point at the ID used by the old container.
pin_local_image() {
  local service="$1" id="$2" ref
  [[ "$id" =~ ^sha256:[a-f0-9]{64}$ ]] || die "No valid previous image for $service"
  ref="devsphere/$service:restore-${id#sha256:}"
  docker image tag "$id" "$ref" || die "Cannot pin previous $service image"
  printf '%s' "$ref"
}

verify_image() {
  local service="$1" ref="$2" expected actual
  expected="$(docker image inspect --format '{{.Id}}' "$ref")"
  actual="$(docker inspect --format '{{.Image}}' "devsphere-$service")"
  [[ "$expected" =~ ^sha256:[a-f0-9]{64}$ && "$expected" == "$actual" ]] ||
    die "Running $service image differs from requested image"
}

check_compose_images() {
  local images ref
  images="$("${COMPOSE[@]}" config --images)"
  for ref in "$@"; do
    grep -Fxq -- "$ref" <<< "$images" || die "Compose did not select the requested release images"
  done
}

save_release_images() {
  local temp
  temp="$(mktemp "${ROOT_DIR}/.deploy-images.XXXXXX")"
  printf 'BACKEND_IMAGE=%s\nFRONTEND_IMAGE=%s\nNGINX_IMAGE=%s\n' \
    "$BACKEND_IMAGE" "$FRONTEND_IMAGE" "${NGINX_IMAGE:-}" > "$temp"
  mv -f "$temp" "${ROOT_DIR}/.deploy-images"
}

backup_before_migration() (
  local directory started
  directory="${BACKUP_HOST_DIR:-$(read_env_value "$ENV_FILE" BACKUP_HOST_DIR)}"
  directory="${directory:-/var/backups/devsphere}"
  [[ "$directory" == /* && "$directory" != / ]] || die "Invalid backup directory"
  export PG_FORCE_DOCKER=1 PG_CONTAINER=devsphere-postgres
  BACKUP_ENCRYPTION_KEY="$(read_env_value "$ENV_FILE" BACKUP_ENCRYPTION_KEY)"
  BACKUP_READER_GID="${BACKUP_READER_GID:-$(read_env_value "$ENV_FILE" BACKUP_READER_GID)}"
  export BACKUP_ENCRYPTION_KEY BACKUP_READER_GID="${BACKUP_READER_GID:-10001}"
  started="$(python3 -c 'import time; print(time.time_ns())')"
  log "Backing up PostgreSQL before database setup and application migrations"
  "${ROOT_DIR}/infra/backup/backup-postgres.sh" --dir "$directory" >/dev/null
  python3 - "$directory" "$started" <<'VERIFY'
import hashlib
import pathlib
import sys

directory, started = pathlib.Path(sys.argv[1]), int(sys.argv[2])
files = [p for p in directory.glob("devsphere_backup_*.dump.enc")
         if p.is_file() and not p.is_symlink() and p.stat().st_mtime_ns >= started]
if len(files) != 1 or files[0].stat().st_size <= 1024:
    raise SystemExit("Expected one fresh encrypted backup")
dump = files[0]
digest = hashlib.sha256()
with dump.open("rb") as fh:
    for chunk in iter(lambda: fh.read(1024 * 1024), b""):
        digest.update(chunk)
sidecar = dump.with_suffix(".enc.sha256")
if not sidecar.is_file() or sidecar.read_text().split() != [digest.hexdigest(), dump.name]:
    raise SystemExit("Backup integrity check failed")
VERIFY
)

cd "${ROOT_DIR}"
command -v python3 >/dev/null || die "python3 not installed"
[[ "$DEPLOY_RUN_ID" =~ ^[a-zA-Z0-9_.-]+$ ]] || die "Invalid deployment ID"
exec 9<"${ROOT_DIR}/infra/aws/deploy.sh"
flock -n 9 || die "Another deployment is in progress"

if [[ "${ROLLBACK}" -eq 1 ]]; then
  [[ -f "${STATE_FILE}" ]] || die "Cannot rollback: ${STATE_FILE} not found"
  [[ -f "${ENV_FILE}" ]] || die ".env not found at ${ENV_FILE}"

  if [[ "$DEPLOY_RUN_ID" != manual && "$(read_env_value "$STATE_FILE" DEPLOY_RUN_ID)" != "$DEPLOY_RUN_ID" ]]; then
    die "Refusing rollback without a snapshot for this deployment"
  fi
  BACKEND_IMAGE="$(pin_local_image backend "$(read_env_value "$STATE_FILE" BACKEND_IMAGE_ID)")"
  FRONTEND_IMAGE="$(pin_local_image frontend "$(read_env_value "$STATE_FILE" FRONTEND_IMAGE_ID)")"
  NGINX_IMAGE="$(pin_local_image nginx "$(read_env_value "$STATE_FILE" NGINX_IMAGE_ID)")"
  export BACKEND_IMAGE FRONTEND_IMAGE NGINX_IMAGE
  check_compose_images "$BACKEND_IMAGE" "$FRONTEND_IMAGE" "$NGINX_IMAGE"
  log "Restoring prior application and edge image IDs"
  "${COMPOSE[@]}" up -d --no-deps --no-build --pull never --force-recreate backend frontend nginx
  verify_image backend "$BACKEND_IMAGE"
  verify_image frontend "$FRONTEND_IMAGE"
  verify_image nginx "$NGINX_IMAGE"
  verify_health
  save_release_images
  log "Rollback finished"
  "${COMPOSE[@]}" ps
  exit 0
fi

if (( PUBLISHED )); then
  (( ! PULL && ! SKIP_BACKUP )) || die "Published releases require backup and disallow checkout updates"
  [[ "${BACKEND_IMAGE:-}" =~ ^ghcr\.io/[a-z0-9_-]+/devsphere-backend@sha256:[a-f0-9]{64}$ ]] || die "Missing or invalid backend digest"
  [[ "${FRONTEND_IMAGE:-}" =~ ^ghcr\.io/[a-z0-9_-]+/devsphere-frontend@sha256:[a-f0-9]{64}$ ]] || die "Missing or invalid frontend digest"
  [[ "${BACKEND_IMAGE%/*}" == "${FRONTEND_IMAGE%/*}" ]] || die "Image owners differ"
  export BACKEND_IMAGE FRONTEND_IMAGE
  if [[ -n "${GHCR_USER:-}" ]]; then
    DOCKER_CONFIG="$(mktemp -d)"
    export DOCKER_CONFIG
    trap 'rm -rf -- "$DOCKER_CONFIG"' EXIT
    docker login ghcr.io --username "$GHCR_USER" --password-stdin >/dev/null
  fi
  docker pull "$BACKEND_IMAGE"
  docker pull "$FRONTEND_IMAGE"
elif (( ! BUILD )); then
  BACKEND_IMAGE="$(pin_local_image backend "$(docker inspect --format '{{.Image}}' devsphere-backend)")"
  FRONTEND_IMAGE="$(pin_local_image frontend "$(docker inspect --format '{{.Image}}' devsphere-frontend)")"
  export BACKEND_IMAGE FRONTEND_IMAGE
elif (( SKIP_BACKUP )); then
  die "Cannot skip backup when building a release"
fi

PREV_ENV_IMAGE_TAG=""
if [[ -f "${ENV_FILE}" ]]; then
  PREV_ENV_IMAGE_TAG="$(read_env_value "${ENV_FILE}" "IMAGE_TAG")"
  if [[ -z "${PREV_ENV_IMAGE_TAG}" ]]; then
    PREV_ENV_IMAGE_TAG="$(read_env_value "${ENV_FILE}" "DEVSPHERE_VERSION")"
  fi
fi

if [[ "${PULL}" -eq 1 ]]; then
  log "Fetching latest code (fast-forward only)"
  git pull --ff-only
fi

if [[ "${FROM_SM}" -eq 1 ]]; then
  SECRET_ID="${SECRET_ID_ARG:-${SECRETS_MANAGER_SECRET_ID:-}}"
  [[ -n "${SECRET_ID}" ]] || die "Secret ID must be passed via --from-secrets-manager <id> or SECRETS_MANAGER_SECRET_ID"
  [[ "${SECRET_ID}" =~ ^[A-Za-z0-9/_+=.@:-]{1,512}$ ]] || die "Invalid Secrets Manager secret ID format"
  command -v aws >/dev/null || die "aws CLI not installed"
  log "Rendering .env from AWS Secrets Manager"
  umask 077
  aws secretsmanager get-secret-value --secret-id "${SECRET_ID}" --query SecretString --output text \
    | python3 -c '
import json
import os
import re
import sys
import tempfile

env_path = sys.argv[1]
raw = sys.stdin.read()
if not raw.strip():
    raise SystemExit("ERROR: Empty SecretString returned from AWS Secrets Manager")

try:
    data = json.loads(raw)
except json.JSONDecodeError as exc:
    raise SystemExit(f"ERROR: SecretString is not valid JSON: {exc}")

if not isinstance(data, dict):
    raise SystemExit("ERROR: SecretString must be a JSON object")

key_re = re.compile(r"^[A-Z_][A-Z0-9_]*$")
bare_re = re.compile(r"^[A-Za-z0-9_./:@+,=-]+$")

def format_value(val: str) -> str:
    if val == "":
        return ""
    if bare_re.fullmatch(val):
        return val
    escaped = (
        val.replace("\\", "\\\\")
        .replace("\"", "\\\"")
        .replace("$", "\\$")
        .replace("`", "\\`")
    )
    return f"\"{escaped}\""

lines = []
for key, val in data.items():
    if not isinstance(key, str) or not key_re.match(key):
        raise SystemExit(f"ERROR: Invalid environment variable name in secret: {key!r}")
    sval = "" if val is None else str(val)
    if "\n" in sval or "\r" in sval or "\x00" in sval:
        raise SystemExit(f"ERROR: Secret value for {key} contains forbidden control characters")
    lines.append(f"{key}={format_value(sval)}")

env_dir = os.path.dirname(os.path.abspath(env_path))
fd, tmp_path = tempfile.mkstemp(prefix=".env.", dir=env_dir)
try:
    os.chmod(tmp_path, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
    os.replace(tmp_path, env_path)
    os.chmod(env_path, 0o600)
except Exception:
    if os.path.exists(tmp_path):
        os.unlink(tmp_path)
    raise
' "${ENV_FILE}"
fi

[[ -f "${ENV_FILE}" ]] || die ".env not found at ${ENV_FILE}"
PERMS="$(stat -c '%a' "${ENV_FILE}" 2>/dev/null || stat -f '%Lp' "${ENV_FILE}")"
if [[ "${PERMS}" != "600" && "${PERMS}" != "400" ]]; then
  die ".env must be chmod 600 (current: ${PERMS})"
fi

log "Checking required variables"
REQUIRED=(MIGRATION_PASSWORD DATABASE_PASSWORD REDIS_PASSWORD AUTH_SESSION_SIGNING_KEY
          AI_SECRET_ENCRYPTION_KEY AWS_REGION S3_BUCKET NGINX_SERVER_NAME GRAFANA_ADMIN_PASSWORD
          BACKUP_ENCRYPTION_KEY)
MISSING=()
for key in "${REQUIRED[@]}"; do
  value="$(read_env_value "${ENV_FILE}" "${key}")"
  if [[ -z "${value}" || "${value}" == replace-with-* ]]; then
    MISSING+=("${key}")
  fi
done
if [[ "${#MISSING[@]}" -gt 0 ]]; then
  die "Unset or placeholder variables in .env: ${MISSING[*]}"
fi

if [[ -n "${IMAGE_TAG:-}" ]]; then
  export IMAGE_TAG
  export DEVSPHERE_VERSION="${DEVSPHERE_VERSION:-${IMAGE_TAG}}"
fi

log "Validating compose file"
"${COMPOSE[@]}" config --quiet

if (( BUILD )); then
  log "Building images"
  "${COMPOSE[@]}" build --pull
else
  check_compose_images "$BACKEND_IMAGE" "$FRONTEND_IMAGE"
fi

log "Starting data stores"
"${COMPOSE[@]}" up -d --wait postgres redis clamav

if (( ! SKIP_BACKUP )); then
  backup_before_migration
  log "Re-applying least-privilege runtime role"
  "${COMPOSE[@]}" --profile tools run --rm database-setup
else
  log "Reusing unchanged images without running database setup"
fi

snapshot_previous_state "${PREV_ENV_IMAGE_TAG}"
log "Rolling out application and edge services"
"${COMPOSE[@]}" up -d --no-build --remove-orphans

if (( ! BUILD )); then
  verify_image backend "$BACKEND_IMAGE"
  verify_image frontend "$FRONTEND_IMAGE"
fi
verify_health
if (( ! BUILD )); then
  save_release_images
else
  rm -f "${ROOT_DIR}/.deploy-images"
fi

log "Deployment finished"
"${COMPOSE[@]}" ps
