#!/usr/bin/env bash
# Production AWS Secrets Manager key-rotation helper for DevSphere.
#
#   infra/aws/rotate-secrets.sh --secret-id <id> --rotate <KEY> [--dry-run] [--redeploy]
#
#   --secret-id <id>   AWS Secrets Manager secret ID or ARN
#   --rotate <KEY>     Secret key to rotate. Allowed values:
#                        AUTH_SESSION_SIGNING_KEY
#                        AUTH_OTP_HMAC_KEY
#                        BACKUP_ENCRYPTION_KEY
#                        STORAGE_SIGNING_SECRET
#   --dry-run          Validate secret JSON and key rotation in memory without writing to AWS
#   --redeploy         Invoke infra/aws/deploy.sh --from-secrets-manager <id> --skip-build --skip-backup
#
# Generated secrets are never printed, logged, or passed on command-line arguments.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SECRET_ID=""
ROTATE_KEY=""
DRY_RUN=0
REDEPLOY=0

log() { printf '==> %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --secret-id)
      [[ $# -ge 2 ]] || die "--secret-id requires a value"
      SECRET_ID="$2"
      shift 2
      ;;
    --secret-id=*)
      SECRET_ID="${1#*=}"
      shift
      ;;
    --rotate)
      [[ $# -ge 2 ]] || die "--rotate requires a key name"
      ROTATE_KEY="$2"
      shift 2
      ;;
    --rotate=*)
      ROTATE_KEY="${1#*=}"
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --redeploy)
      REDEPLOY=1
      shift
      ;;
    -h|--help)
      sed -n '2,16p' "${BASH_SOURCE[0]}"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 64
      ;;
  esac
done

[[ -n "${SECRET_ID}" ]] || die "--secret-id is required"
[[ "${SECRET_ID}" =~ ^[A-Za-z0-9/_+=.@:-]{1,512}$ ]] || die "Invalid --secret-id format"

case "${ROTATE_KEY}" in
  AUTH_SESSION_SIGNING_KEY|AUTH_OTP_HMAC_KEY|BACKUP_ENCRYPTION_KEY|STORAGE_SIGNING_SECRET) ;;
  "")
    die "--rotate is required"
    ;;
  *)
    die "Unsupported --rotate key '${ROTATE_KEY}'. Allowed: AUTH_SESSION_SIGNING_KEY, AUTH_OTP_HMAC_KEY, BACKUP_ENCRYPTION_KEY, STORAGE_SIGNING_SECRET"
    ;;
esac

command -v aws >/dev/null || die "aws CLI not installed"
command -v openssl >/dev/null || die "openssl not installed"
command -v python3 >/dev/null || die "python3 not installed"

log "Rotating ${ROTATE_KEY} in AWS Secrets Manager (${SECRET_ID})"
{
  openssl rand -base64 48 | tr -d '\r\n'
  printf '\n'
  aws secretsmanager get-secret-value --secret-id "${SECRET_ID}" --query SecretString --output text
} | python3 -c '
import json
import re
import subprocess
import sys

secret_id, rotate_key, dry_run = sys.argv[1], sys.argv[2], sys.argv[3]
new_secret = sys.stdin.readline().rstrip("\r\n")
raw_json = sys.stdin.read()

if not new_secret or "\n" in new_secret or "\r" in new_secret or "\x00" in new_secret:
    raise SystemExit("ERROR: Generated secret failed validation")

if not raw_json.strip():
    raise SystemExit("ERROR: Empty SecretString returned from AWS Secrets Manager")

try:
    data = json.loads(raw_json)
except json.JSONDecodeError as exc:
    raise SystemExit(f"ERROR: Existing SecretString is not valid JSON: {exc}")

if not isinstance(data, dict):
    raise SystemExit("ERROR: Existing SecretString must be a JSON object")

key_re = re.compile(r"^[A-Z_][A-Z0-9_]*$")
for k, v in data.items():
    if not isinstance(k, str) or not key_re.match(k):
        raise SystemExit(f"ERROR: Invalid environment variable name in secret: {k!r}")
    sv = "" if v is None else str(v)
    if "\n" in sv or "\r" in sv or "\x00" in sv:
        raise SystemExit(f"ERROR: Existing value for {k} contains forbidden control characters")

data[rotate_key] = new_secret
updated_payload = json.dumps(data, separators=(",", ":"))

if dry_run == "1":
    print(f"DRY-RUN: validated secret update for {rotate_key} (no changes written)")
else:
    subprocess.run(
        [
            "aws",
            "secretsmanager",
            "put-secret-value",
            "--secret-id",
            secret_id,
            "--secret-string",
            "file:///dev/stdin",
        ],
        input=updated_payload,
        text=True,
        stdout=subprocess.DEVNULL,
        check=True,
    )
' "${SECRET_ID}" "${ROTATE_KEY}" "${DRY_RUN}"

if [[ "${REDEPLOY}" -eq 1 ]]; then
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log "Dry-run enabled; skipping redeploy"
  else
    log "Triggering zero-build redeploy from Secrets Manager"
    "${SCRIPT_DIR}/deploy.sh" --from-secrets-manager "${SECRET_ID}" --skip-build --skip-backup
  fi
fi

log "Key rotation complete for ${ROTATE_KEY}"
