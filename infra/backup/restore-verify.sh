#!/usr/bin/env bash
# Production PostgreSQL automated restore and integrity verification script.
# Decrypts an AES-256 encrypted dump, verifies SHA-256 integrity, creates an isolated
# temporary database, performs full restore, and verifies the V010 through V027 schema,
# measures Recovery Time Objective (RTO), and cleans up all temporary resources.
#
# Usage:
#   ./restore-verify.sh [--file <path>] [--keep-temp-db]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/backup-common.sh"

BACKUP_FILE=""
KEEP_TEMP_DB=0
TARGET_DIR="${BACKUP_DIR:-$(env_default BACKUP_HOST_DIR /var/backups/devsphere)}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --file)
      BACKUP_FILE="$2"
      shift 2
      ;;
    --keep-temp-db)
      KEEP_TEMP_DB=1
      shift
      ;;
    -h|--help)
      cat <<EOF
Usage: $0 [options]
  --file <path>       Path to .dump.enc backup file (default: latest in BACKUP_DIR)
  --keep-temp-db      Do not drop the temporary verification database on exit
  -h, --help          Show this help message
EOF
      exit 0
      ;;
    *)
      die "Unknown option: $1"
      ;;
  esac
done

require_encryption_key
load_db_settings

if [[ -z "${BACKUP_FILE}" ]]; then
  BACKUP_FILE="$(find "${TARGET_DIR}" -maxdepth 1 -name "devsphere_backup_*.dump.enc" | sort -r | head -n 1 || true)"
  [[ -n "${BACKUP_FILE}" ]] || die "No backup file found in ${TARGET_DIR}"
fi

[[ -f "${BACKUP_FILE}" ]] || die "Backup file does not exist: ${BACKUP_FILE}"

# Verify SHA-256 checksum (prefer .sha256 sidecar, fallback to .meta.json)
SHA_FILE="${BACKUP_FILE}.sha256"
META_FILE="${BACKUP_FILE%.dump.enc}.meta.json"
if [[ -f "${SHA_FILE}" ]]; then
  log "Verifying SHA-256 checksum against ${SHA_FILE}..."
  EXPECTED_HASH="$(awk '{print $1}' "${SHA_FILE}")"
  ACTUAL_HASH="$(sha256_of "${BACKUP_FILE}")"
  if [[ "${EXPECTED_HASH}" != "${ACTUAL_HASH}" ]]; then
    die "SHA-256 checksum mismatch! Expected ${EXPECTED_HASH}, got ${ACTUAL_HASH}"
  fi
  log "Checksum OK: ${ACTUAL_HASH}"
elif [[ -f "${META_FILE}" ]]; then
  EXPECTED_HASH="$(sed -nE 's/.*"sha256"[[:space:]]*:[[:space:]]*"([0-9a-fA-F]{64})".*/\1/p' "${META_FILE}" | head -n 1 || true)"
  if [[ -n "${EXPECTED_HASH}" ]]; then
    log "Verifying SHA-256 checksum against ${META_FILE}..."
    ACTUAL_HASH="$(sha256_of "${BACKUP_FILE}")"
    if [[ "${EXPECTED_HASH}" != "${ACTUAL_HASH}" ]]; then
      die "SHA-256 checksum mismatch! Expected ${EXPECTED_HASH}, got ${ACTUAL_HASH}"
    fi
    log "Checksum OK: ${ACTUAL_HASH}"
  else
    log "WARNING: No sha256 field in ${META_FILE}; proceeding with decryption."
  fi
else
  log "WARNING: Checksum file ${SHA_FILE} not found; proceeding with decryption."
fi

# Set up isolated scratch directory and temporary database
TEMP_RESTORE_DIR="$(mktemp -d "/tmp/devsphere-restore-XXXXXX")"
chmod 700 "${TEMP_RESTORE_DIR}"
DECRYPTED_DUMP="${TEMP_RESTORE_DIR}/dump.custom"

VERIFY_TS="$(date +%s)"
VERIFY_DB="devsphere_verify_${VERIFY_TS}_${RANDOM}"

cleanup() {
  log "Cleaning up restore verification resources..."
  rm -rf "${TEMP_RESTORE_DIR}"
  if [[ "${KEEP_TEMP_DB}" -eq 0 ]]; then
    log "Dropping temporary database ${VERIFY_DB}..."
    if [[ "${PG_MODE}" == "local" ]]; then
      PGPASSWORD="${PGPASSWORD}" psql -h "${PGHOST}" -p "${PGPORT}" -U "${DB_USER}" -d postgres -c "DROP DATABASE IF EXISTS \"${VERIFY_DB}\" WITH (FORCE);" >/dev/null 2>&1 || true
    else
      docker exec -i -e PGPASSWORD "${PG_CONTAINER}" psql -U "${DB_USER}" -d postgres -c "DROP DATABASE IF EXISTS \"${VERIFY_DB}\" WITH (FORCE);" >/dev/null 2>&1 || true
    fi
  else
    log "Preserved temporary database: ${VERIFY_DB}"
  fi
}
trap cleanup EXIT

log "Starting restore drill test: source=${BACKUP_FILE}, target_db=${VERIFY_DB}"
START_SECONDS="$(date +%s)"

# Decrypt
log "Decrypting backup file..."
openssl enc -d "${ENC_ARGS[@]}" -in "${BACKUP_FILE}" -out "${DECRYPTED_DUMP}"
DUMP_SIZE="$(wc -c < "${DECRYPTED_DUMP}" | tr -d ' ')"
log "Decrypted dump size: ${DUMP_SIZE} bytes"
[[ "${DUMP_SIZE}" -gt 1024 ]] || die "Decrypted dump file is invalid or empty"

# Create temporary database
log "Creating temporary database ${VERIFY_DB}..."
if [[ "${PG_MODE}" == "local" ]]; then
  PGPASSWORD="${PGPASSWORD}" psql -h "${PGHOST}" -p "${PGPORT}" -U "${DB_USER}" -d postgres -c "CREATE DATABASE \"${VERIFY_DB}\" OWNER \"${DB_USER}\";"
else
  docker exec -i -e PGPASSWORD "${PG_CONTAINER}" psql -U "${DB_USER}" -d postgres -c "CREATE DATABASE \"${VERIFY_DB}\" OWNER \"${DB_USER}\";"
fi

# Restore into temporary database (pre-data -> function search_path hardening -> data + post-data)
log "Restoring database dump into ${VERIFY_DB}..."
FUNCTION_SEARCH_PATH_SQL="DO \$\$ DECLARE fn record; BEGIN FOR fn IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prokind = 'f' LOOP EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_catalog', fn.sig); END LOOP; END \$\$;"
if [[ "${PG_MODE}" == "local" ]]; then
  PGPASSWORD="${PGPASSWORD}" pg_restore -h "${PGHOST}" -p "${PGPORT}" -U "${DB_USER}" -d "${VERIFY_DB}" --section=pre-data --no-owner --no-privileges --exit-on-error "${DECRYPTED_DUMP}"
  PGPASSWORD="${PGPASSWORD}" psql -h "${PGHOST}" -p "${PGPORT}" -U "${DB_USER}" -d "${VERIFY_DB}" -v ON_ERROR_STOP=1 -c "${FUNCTION_SEARCH_PATH_SQL}" >/dev/null
  PGPASSWORD="${PGPASSWORD}" pg_restore -h "${PGHOST}" -p "${PGPORT}" -U "${DB_USER}" -d "${VERIFY_DB}" --section=data --section=post-data --no-owner --no-privileges --exit-on-error "${DECRYPTED_DUMP}"
else
  docker exec -i -e PGPASSWORD "${PG_CONTAINER}" pg_restore -U "${DB_USER}" -d "${VERIFY_DB}" --section=pre-data --no-owner --no-privileges --exit-on-error < "${DECRYPTED_DUMP}"
  docker exec -i -e PGPASSWORD "${PG_CONTAINER}" psql -U "${DB_USER}" -d "${VERIFY_DB}" -v ON_ERROR_STOP=1 -c "${FUNCTION_SEARCH_PATH_SQL}" >/dev/null
  docker exec -i -e PGPASSWORD "${PG_CONTAINER}" pg_restore -U "${DB_USER}" -d "${VERIFY_DB}" --section=data --section=post-data --no-owner --no-privileges --exit-on-error < "${DECRYPTED_DUMP}"
fi

# Integrity Checks
log "Running schema and data integrity checks on ${VERIFY_DB}..."

SCHEMA_QUERY="SELECT count(*) || ':' || count(*) FILTER (WHERE table_name = 'project_invitations') || ':' || count(*) FILTER (WHERE table_name IN ('project_ai_access', 'project_ai_roadmaps', 'project_ai_roadmap_proposals')) || ':' || count(*) FILTER (WHERE table_name IN ('ai_provider_policy','user_ai_connections','project_ai_preferences')) || ':' || count(*) FILTER (WHERE table_name IN ('ai_source_scans','ai_source_heads','ai_source_graphs')) || ':' || count(*) FILTER (WHERE table_name IN ('system_ai_providers','system_ai_quota_config','user_system_ai_quotas','user_ai_preferences')) || ':' || count(*) FILTER (WHERE table_name IN ('user_avatars','attachment_blobs')) || ':' || count(*) FILTER (WHERE table_name IN ('board_workflows','board_ai_checks')) || ':' || count(*) FILTER (WHERE table_name='project_file_retention') FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'flyway_schema_history';"
if [[ "${PG_MODE}" == "local" ]]; then
  SCHEMA_STATUS="$(PGPASSWORD="${PGPASSWORD}" psql -h "${PGHOST}" -p "${PGPORT}" -U "${DB_USER}" -d "${VERIFY_DB}" -t -A -c "${SCHEMA_QUERY}")"
else
  SCHEMA_STATUS="$(docker exec -i -e PGPASSWORD "${PG_CONTAINER}" psql -U "${DB_USER}" -d "${VERIFY_DB}" -t -A -c "${SCHEMA_QUERY}")"
fi
IFS=':' read -r TABLE_COUNT INVITATION_TABLE_COUNT AI_TABLE_COUNT PROVIDER_TABLE_COUNT INDEX_TABLE_COUNT SYSTEM_AI_TABLE_COUNT CHAT_AVATAR_TABLE_COUNT BOARD_TABLE_COUNT RETENTION_COUNT <<< "${SCHEMA_STATUS}"
log "Restored base tables in public schema (excluding Flyway history): ${TABLE_COUNT}"

FLYWAY_QUERY="SELECT version || ':' || success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1;"
if [[ "${PG_MODE}" == "local" ]]; then
  FLYWAY_STATUS="$(PGPASSWORD="${PGPASSWORD}" psql -h "${PGHOST}" -p "${PGPORT}" -U "${DB_USER}" -d "${VERIFY_DB}" -t -A -c "${FLYWAY_QUERY}")"
else
  FLYWAY_STATUS="$(docker exec -i -e PGPASSWORD "${PG_CONTAINER}" psql -U "${DB_USER}" -d "${VERIFY_DB}" -t -A -c "${FLYWAY_QUERY}")"
fi
log "Latest Flyway migration status: ${FLYWAY_STATUS}"

ENTITY_COUNTS_QUERY="SELECT (SELECT count(*) FROM users) || ',' || (SELECT count(*) FROM projects) || ',' || (SELECT count(*) FROM work_items);"
if [[ "${PG_MODE}" == "local" ]]; then
  ENTITY_COUNTS="$(PGPASSWORD="${PGPASSWORD}" psql -h "${PGHOST}" -p "${PGPORT}" -U "${DB_USER}" -d "${VERIFY_DB}" -t -A -c "${ENTITY_COUNTS_QUERY}")"
else
  ENTITY_COUNTS="$(docker exec -i -e PGPASSWORD "${PG_CONTAINER}" psql -U "${DB_USER}" -d "${VERIFY_DB}" -t -A -c "${ENTITY_COUNTS_QUERY}")"
fi
IFS=',' read -r USERS_COUNT PROJECTS_COUNT WORK_ITEMS_COUNT <<< "${ENTITY_COUNTS}"
log "Restored entity rows: users=${USERS_COUNT} projects=${PROJECTS_COUNT} work_items=${WORK_ITEMS_COUNT}"

END_SECONDS="$(date +%s)"
RTO_SECONDS="$((END_SECONDS - START_SECONDS))"

# Validations
case "${FLYWAY_STATUS}" in
  010:t|010:true|10:t|10:true)
    [[ "${TABLE_COUNT}" == "36" ]] || die "Restore verification FAILED: V010 requires 36 domain tables, found ${TABLE_COUNT}"
    ;;
  011:t|011:true|11:t|11:true|012:t|012:true|12:t|12:true|013:t|013:true|13:t|13:true|014:t|014:true|14:t|14:true|015:t|015:true|15:t|15:true|016:t|016:true|16:t|16:true|017:t|017:true|17:t|17:true|018:t|018:true|18:t|18:true)
    [[ "${TABLE_COUNT}" == "37" ]] || die "Restore verification FAILED: V011 through V018 require 37 domain tables, found ${TABLE_COUNT}"
    [[ "${INVITATION_TABLE_COUNT}" == "1" ]] || die "Restore verification FAILED: V011 through V018 require public.project_invitations"
    log "Verified public.project_invitations"
    ;;
  019:t|019:true|19:t|19:true)
    [[ "${TABLE_COUNT}" == "40" ]] || die "Restore verification FAILED: V019 requires 40 domain tables, found ${TABLE_COUNT}"
    [[ "${INVITATION_TABLE_COUNT}" == "1" && "${AI_TABLE_COUNT}" == "3" ]] || die "Restore verification FAILED: V019 requires project invitations and all three project AI tables"
    log "Verified public.project_invitations and all three project AI tables"
    ;;
  020:t|020:true|20:t|20:true|021:t|021:true|21:t|21:true)
    [[ "${TABLE_COUNT}" == "43" && "${PROVIDER_TABLE_COUNT}" == "3" ]] || die "Restore verification FAILED: V020 and V021 require 43 tables including AI provider controls"
    [[ "${INVITATION_TABLE_COUNT}" == "1" && "${AI_TABLE_COUNT}" == "3" ]] || die "Restore verification FAILED: missing project invitations or AI tables"
    log "Verified public.project_invitations and all three project AI tables plus AI provider controls"
    ;;
  022:t|022:true|22:t|22:true)
    [[ "${TABLE_COUNT}" == "46" && "${INDEX_TABLE_COUNT}" == "3" ]] || die "Restore verification FAILED: V022 requires 46 tables including all three repository index tables"
    [[ "${INVITATION_TABLE_COUNT}" == "1" && "${AI_TABLE_COUNT}" == "3" && "${PROVIDER_TABLE_COUNT}" == "3" ]] || die "Restore verification FAILED: missing project invitations or AI tables"
    log "Verified public.project_invitations and all three project AI tables plus AI provider controls and all three repository index tables"
    ;;
  023:t|023:true|23:t|23:true)
    [[ "${TABLE_COUNT}" == "50" && "${SYSTEM_AI_TABLE_COUNT}" == "4" ]] || die "Restore verification FAILED: V023 requires 50 tables including all four System AI and dual-connection tables"
    [[ "${INVITATION_TABLE_COUNT}" == "1" && "${AI_TABLE_COUNT}" == "3" && "${PROVIDER_TABLE_COUNT}" == "3" && "${INDEX_TABLE_COUNT}" == "3" ]] || die "Restore verification FAILED: missing project invitations, AI, or repository index tables"
    log "Verified public.project_invitations and all three project AI tables plus AI provider controls, all three repository index tables, and all four System AI tables"
    ;;
  024:t|024:true|24:t|24:true|025:t|025:true|25:t|25:true)
    [[ "${TABLE_COUNT}" == "52" && "${CHAT_AVATAR_TABLE_COUNT}" == "2" ]] || die "Restore verification FAILED: V024/V025 requires 52 tables including user_avatars and attachment_blobs"
    [[ "${INVITATION_TABLE_COUNT}" == "1" && "${AI_TABLE_COUNT}" == "3" && "${PROVIDER_TABLE_COUNT}" == "3" && "${INDEX_TABLE_COUNT}" == "3" && "${SYSTEM_AI_TABLE_COUNT}" == "4" ]] || die "Restore verification FAILED: missing project invitations, AI, repository index, or System AI tables"
    log "Verified public.project_invitations and all three project AI tables plus AI provider controls, all three repository index tables, all four System AI tables, and user_avatars/attachment_blobs"
    ;;
  026:t|026:true|26:t|26:true)
    [[ "${TABLE_COUNT}" == "54" && "${BOARD_TABLE_COUNT}" == "2" && "${CHAT_AVATAR_TABLE_COUNT}" == "2" ]] || die "Restore verification FAILED: V026 requires 54 tables including board_workflows, board_ai_checks, user_avatars and attachment_blobs"
    [[ "${INVITATION_TABLE_COUNT}" == "1" && "${AI_TABLE_COUNT}" == "3" && "${PROVIDER_TABLE_COUNT}" == "3" && "${INDEX_TABLE_COUNT}" == "3" && "${SYSTEM_AI_TABLE_COUNT}" == "4" ]] || die "Restore verification FAILED: missing project invitations, AI, repository index, or System AI tables"
    log "Verified public.project_invitations and all three project AI tables plus AI provider controls, all three repository index tables, all four System AI tables, and user_avatars/attachment_blobs"
    ;;
  027:t|027:true|27:t|27:true)
    [[ "${TABLE_COUNT}" == "55" && "${RETENTION_COUNT}" == "1" && "${BOARD_TABLE_COUNT}" == "2" && "${CHAT_AVATAR_TABLE_COUNT}" == "2" ]] || die "Restore verification FAILED: V027 requires 55 tables including board_workflows, board_ai_checks, user_avatars and attachment_blobs"
    [[ "${INVITATION_TABLE_COUNT}" == "1" && "${AI_TABLE_COUNT}" == "3" && "${PROVIDER_TABLE_COUNT}" == "3" && "${INDEX_TABLE_COUNT}" == "3" && "${SYSTEM_AI_TABLE_COUNT}" == "4" ]] || die "Restore verification FAILED: missing project invitations, AI, repository index, or System AI tables"
    log "Verified public.project_invitations and all three project AI tables plus AI provider controls, all three repository index tables, all four System AI tables, and user_avatars/attachment_blobs"
    ;;
  *)
    die "Restore verification FAILED: Expected successful Flyway V010 through V027 (found ${FLYWAY_STATUS})"
    ;;
esac

log "=========================================================="
log "RESTORE VERIFICATION DRILL: PASS"
log "  Database:             ${VERIFY_DB}"
log "  Base tables verified: ${TABLE_COUNT} (excluding Flyway history)"
log "  Flyway version:       ${FLYWAY_STATUS}"
log "  Recovery Time (RTO):  ${RTO_SECONDS} seconds"
log "=========================================================="
