#!/usr/bin/env bash
# DevSphere v1.0 release readiness verification gate.
# Validates governance files, Flyway/JPA schema alignment, test hygiene,
# Docker/Nginx/Prometheus hardening, JSON/shell script validity, and zero secrets.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
cd "${REPO_ROOT}"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

info() {
  printf '[verify-release-v1] %s\n' "$*"
}

# 1. Required repository & architecture documentation files
required_files=(
  "LICENSE"
  "SECURITY.md"
  "CONTRIBUTING.md"
  "CODE_OF_CONDUCT.md"
  "README.md"
  ".env.example"
  "compose.yaml"
  "compose.prod.yaml"
  "docs/architecture.md"
  "docs/database.md"
  "docs/api.md"
  "tests/ai-evals/golden_dataset.json"
  "src/main/resources/application-local.properties"
  "src/main/resources/application-staging.properties"
  "src/main/resources/application-prod.properties"
)
for f in "${required_files[@]}"; do
  [[ -s "${f}" ]] || fail "Missing or empty required file: ${f}"
done
info "Verified ${#required_files[@]} required governance, config, and profile files."

# 2. Flyway migrations V001..V010
migration_count=0
for n in $(seq -w 1 10); do
  matches=(src/main/resources/db/migration/V0"${n}"__*.sql)
  [[ -e "${matches[0]}" ]] || fail "Missing Flyway migration V0${n}__*.sql"
  migration_count=$((migration_count + 1))
done
total_migrations="$(find src/main/resources/db/migration -maxdepth 1 -type f -name 'V*.sql' | wc -l | tr -d ' ')"
[[ "${total_migrations}" -eq 10 ]] || fail "Expected 10 Flyway migrations V001..V010, found ${total_migrations}"
info "Verified ${migration_count} Flyway migrations (V001..V010)."

# 3. 36 @Entity classes
entity_count="$(grep -rn '@Entity' src/main/java | wc -l | tr -d ' ')"
[[ "${entity_count}" -eq 36 ]] || fail "Expected 36 @Entity classes, found ${entity_count}"
info "Verified ${entity_count} JPA @Entity classes."

# 4. Zero @Disabled tests in src/test/
disabled_count="$(grep -rn '@Disabled' src/test | wc -l | tr -d ' ' || true)"
[[ "${disabled_count}" -eq 0 ]] || fail "Found ${disabled_count} @Disabled test annotation(s) in src/test/"
info "Verified 0 @Disabled annotations in src/test/."

# 5. Dockerfile non-root UID 10001
for df in "Dockerfile" "frontend/Dockerfile"; do
  [[ -f "${df}" ]] || fail "Missing ${df}"
  grep -q '10001' "${df}" || fail "${df} must configure UID/GID 10001"
  grep -Eq '^USER ' "${df}" || fail "${df} must switch to a non-root USER"
done
info "Verified non-root UID 10001 in Dockerfile and frontend/Dockerfile."

# 6. Nginx WebSocket & Actuator protection
nginx_conf="infra/nginx/conf.d/devsphere.conf"
[[ -f "${nginx_conf}" ]] || fail "Missing ${nginx_conf}"
grep -q 'location = /ws' "${nginx_conf}" || fail "${nginx_conf} missing 'location = /ws'"
grep -q '/actuator/' "${nginx_conf}" || fail "${nginx_conf} missing '/actuator/' restriction"
grep -q 'deny all;' "${nginx_conf}" || fail "${nginx_conf} missing 'deny all;'"
info "Verified Nginx /ws and /actuator/ security configuration."

# 7. 14 Prometheus alert rules
alerts_file="infra/monitoring/prometheus/alerts.yml"
[[ -f "${alerts_file}" ]] || fail "Missing ${alerts_file}"
alert_count="$(grep -Ec '^[[:space:]]*-[[:space:]]*alert:' "${alerts_file}")"
[[ "${alert_count}" -eq 14 ]] || fail "Expected 14 Prometheus alert rules in ${alerts_file}, found ${alert_count}"
info "Verified ${alert_count} Prometheus alert rules."

# 8. Valid JSON across infra/**/*.json
json_count=0
while IFS= read -r -d '' json_file; do
  python3 -c 'import json, sys; json.load(open(sys.argv[1], encoding="utf-8"))' "${json_file}" \
    || fail "Invalid JSON in ${json_file}"
  json_count=$((json_count + 1))
done < <(find infra -type f -name '*.json' -print0)
[[ "${json_count}" -gt 0 ]] || fail "No JSON files found under infra/"
info "Verified ${json_count} valid JSON file(s) under infra/."

# 9. +x and bash -n across infra/**/*.sh
sh_count=0
while IFS= read -r -d '' sh_file; do
  [[ -x "${sh_file}" ]] || fail "Script is not executable (+x required): ${sh_file}"
  bash -n "${sh_file}" || fail "bash -n syntax check failed for ${sh_file}"
  sh_count=$((sh_count + 1))
done < <(find infra -type f -name '*.sh' -print0)
[[ "${sh_count}" -gt 0 ]] || fail "No shell scripts found under infra/"
info "Verified ${sh_count} executable, syntax-clean shell script(s) under infra/."

# 10. Zero secret patterns in .env.example, infra/, and .github/
python3 - <<'PY'
import re
import sys
from pathlib import Path

repo = Path(".")
targets = [repo / ".env.example"]
for folder in ("infra", ".github"):
    p = repo / folder
    if p.exists():
        targets.extend(f for f in p.rglob("*") if f.is_file())

# Build pattern dynamically so this script never embeds literal key header prefixes.
private_key_pat = re.compile(r"-----BEGIN " + r"(?:RSA|OPENSSH|EC|DSA|PRIVATE) KEY-----")
aws_key_pat = re.compile(r"AKIA" + r"[0-9A-Z]{16}")
openai_key_pat = re.compile(r"sk-[A-Za-z0-9_-]{12,}")
patterns = [private_key_pat, aws_key_pat, openai_key_pat]

for target in targets:
    if target.name == "verify-release-v1.sh":
        continue
    text = target.read_text(encoding="utf-8", errors="ignore")
    for pat in patterns:
        if pat.search(text):
            print(f"ERROR: Found secret-like pattern ({pat.pattern}) in {target}", file=sys.stderr)
            sys.exit(1)
PY
info "Verified zero hardcoded secret patterns in .env.example, infra/, and .github/."

info "All DevSphere v1.0 release readiness checks PASSED."
