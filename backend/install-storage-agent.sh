#!/usr/bin/env bash
set -Eeuo pipefail
if [[ ${EUID:-$(id -u)} -ne 0 ]]; then echo 'Run as root.' >&2; exit 1; fi
command -v node >/dev/null || { echo 'Install Node.js 20+ first.' >&2; exit 1; }
command -v xfs_quota >/dev/null || { echo 'Install xfsprogs first.' >&2; exit 1; }
command -v findmnt >/dev/null || exit 1
MOUNT="${XFS_MOUNTPOINT:-/srv}"
INFO="$(findmnt -n -o FSTYPE,OPTIONS --target "$MOUNT")"
read -r FSTYPE OPTIONS <<<"$INFO"
[[ "$FSTYPE" == xfs && ",$OPTIONS," == *,prjquota,* || "$FSTYPE" == xfs && ",$OPTIONS," == *,pquota,* ]] || {
  echo "The selected mount ($MOUNT) must be XFS mounted with prjquota/pquota. Do not proceed with customer data." >&2; exit 1;
}
getent group docker >/dev/null || { echo 'Docker group is missing; install Docker Engine first.' >&2; exit 1; }
touch /etc/projects /etc/projid
chmod 0600 /etc/projects /etc/projid
install -d -m 0700 /srv/titancrafthost/worlds /run/titancrafthost-storage
install -m 0644 "$(dirname "$0")/storage-agent.service" /etc/systemd/system/titancrafthost-storage-agent.service
systemctl daemon-reload
systemctl enable --now titancrafthost-storage-agent.service
systemctl is-active --quiet titancrafthost-storage-agent.service
DOCKER_GID="$(getent group docker | cut -d: -f3)"
printf 'Quota agent installed. Set DOCKER_GID=%s in backend/.env before starting Compose.\n' "$DOCKER_GID"
printf 'Verify with: systemctl status titancrafthost-storage-agent\n'
