#!/usr/bin/env bash
# One-time host preparation for a general Linux VPS (Ubuntu 22.04/24.04 or Debian 12,
# tuned for 6 GB RAM / 4 vCPU / 66 GB SSD).
#
#   sudo infra/vps/vps-bootstrap.sh
#
# Installs Docker Engine + Compose v2, configures UFW (ports 22/80/443), fail2ban,
# 4 GB swapfile, vm.swappiness=10, Docker log rotation, the `devsphere` deploy user,
# backup directory (GID 10001), and the systemd unit using compose.prod.yaml + compose.vps.yaml.
# Unlike ec2-bootstrap.sh, SSH password login is left untouched unless HARDEN_SSH=1 is passed,
# so VPS providers that initialize SSH with root/password will not lock you out.
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root (sudo)." >&2
  exit 1
fi

APP_USER="${APP_USER:-devsphere}"
APP_DIR="${APP_DIR:-/opt/devsphere}"
SWAP_SIZE_GB="${SWAP_SIZE_GB:-4}"
HARDEN_SSH="${HARDEN_SSH:-0}"
BACKUP_HOST_DIR="${BACKUP_HOST_DIR:-/var/backups/devsphere}"
BACKUP_READER_GID="${BACKUP_READER_GID:-10001}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export DEBIAN_FRONTEND=noninteractive

[[ "${SWAP_SIZE_GB}" =~ ^[1-9][0-9]*$ ]] || { echo "Invalid SWAP_SIZE_GB" >&2; exit 1; }
[[ "${BACKUP_READER_GID}" =~ ^[1-9][0-9]*$ ]] || { echo "Invalid BACKUP_READER_GID" >&2; exit 1; }

# Detect Ubuntu vs Debian for the official Docker apt repository
# shellcheck disable=SC1091
source /etc/os-release
DISTRO_ID="${ID:-ubuntu}"
case "${DISTRO_ID}" in
  ubuntu|debian) ;;
  *)
    echo "Unsupported Linux distro '${DISTRO_ID}'. Install Docker Engine + Compose v2 manually." >&2
    exit 1
    ;;
esac

echo "==> Updating base packages (${DISTRO_ID} ${VERSION_CODENAME:-})"
apt-get update -y
apt-get upgrade -y
apt-get install -y --no-install-recommends \
  ca-certificates curl gnupg ufw fail2ban unattended-upgrades \
  jq openssl cron git python3 util-linux

echo "==> Installing Docker Engine and Compose v2 plugin"
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${DISTRO_ID}/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${DISTRO_ID} ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker

echo "==> Creating deploy user and directories"
if ! id "${APP_USER}" >/dev/null 2>&1; then
  useradd --system --create-home --shell /bin/bash --groups docker "${APP_USER}"
else
  usermod --append --groups docker "${APP_USER}"
fi

if ! getent group devsphere-backup >/dev/null; then
  groupadd --gid "${BACKUP_READER_GID}" devsphere-backup
fi
if [[ "$(getent group devsphere-backup | cut -d: -f3)" != "${BACKUP_READER_GID}" ]]; then
  echo "Existing devsphere-backup group does not match BACKUP_READER_GID" >&2
  exit 1
fi
usermod --append --groups devsphere-backup "${APP_USER}"
install -d -o "${APP_USER}" -g "${APP_USER}" -m 0750 "${APP_DIR}"
install -d -o "${APP_USER}" -g devsphere-backup -m 0750 "${BACKUP_HOST_DIR}"

echo "==> Configuring firewall (SSH, HTTP, HTTPS only)"
ufw --force reset
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

if [[ "${HARDEN_SSH}" == "1" ]]; then
  echo "==> Hardening SSH (key-only authentication)"
  install -d -m 0755 /etc/ssh/sshd_config.d
  cat > /etc/ssh/sshd_config.d/99-devsphere.conf <<'SSHD'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
X11Forwarding no
MaxAuthTries 3
SSHD
  systemctl reload ssh || systemctl reload sshd || true
fi
systemctl enable --now fail2ban

echo "==> Enabling automatic security updates"
dpkg-reconfigure -f noninteractive unattended-upgrades

echo "==> Kernel and Docker log tuning for 6 GB VPS"
cat > /etc/sysctl.d/99-devsphere.conf <<'SYSCTL'
vm.swappiness = 10
vm.max_map_count = 262144
net.core.somaxconn = 1024
SYSCTL
sysctl --system >/dev/null

install -d -m 0755 /etc/docker
cat > /etc/docker/daemon.json <<'DOCKER'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" },
  "live-restore": true
}
DOCKER
systemctl restart docker

if ! swapon --show | grep -q .; then
  echo "==> Creating ${SWAP_SIZE_GB}G swap file"
  fallocate -l "${SWAP_SIZE_GB}G" /swapfile || dd if=/dev/zero of=/swapfile bs=1M count="$((SWAP_SIZE_GB * 1024))"
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if [[ -f "${SCRIPT_DIR}/devsphere-vps.service" ]]; then
  echo "==> Installing systemd unit devsphere-vps.service"
  install -m 0644 "${SCRIPT_DIR}/devsphere-vps.service" /etc/systemd/system/devsphere-vps.service
  systemctl daemon-reload
  systemctl enable devsphere-vps.service
fi

echo "==> VPS bootstrap complete."
echo "Next steps:"
echo "  1. Clone repo to ${APP_DIR} as ${APP_USER}"
echo "  2. Copy .env.example -> ${APP_DIR}/.env (chmod 600) and fill all secrets + S3/R2 config"
echo "  3. Run: sudo -u ${APP_USER} bash -lc 'cd ${APP_DIR} && ./infra/nginx/init-letsencrypt.sh'"
echo "  4. Run: sudo -u ${APP_USER} bash -lc 'cd ${APP_DIR} && ./infra/aws/deploy.sh --vps'"
