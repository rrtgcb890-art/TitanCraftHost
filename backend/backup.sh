#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_DIR="${DATA_DIR:-$ROOT_DIR/data}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
COMPOSE_FILE="$ROOT_DIR/docker-compose.yml"

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "Run this backup as root so Docker volume data can be read safely." >&2
  exit 1
fi
if ! command -v docker >/dev/null || ! command -v tar >/dev/null || ! command -v flock >/dev/null; then
  echo "Required commands: docker, tar and flock." >&2
  exit 1
fi
if [[ ! "$RETENTION_DAYS" =~ ^[0-9]+$ ]]; then
  echo "BACKUP_RETENTION_DAYS must be a whole number." >&2
  exit 1
fi
docker compose -f "$COMPOSE_FILE" config -q
mkdir -p "$BACKUP_DIR"
exec 9>"$BACKUP_DIR/.backup.lock"
flock -n 9 || { echo "Another backup is already running."; exit 0; }

compose_services=(titancraft-api titancraft-gateway titancraft-restart-scheduler)
compose_running=()
game_running=()
stage=""
restart_services() {
  for id in "${game_running[@]}"; do docker start "$id" >/dev/null 2>&1 || true; done
  for service in "${compose_running[@]}"; do docker compose -f "$COMPOSE_FILE" start "$service" >/dev/null 2>&1 || true; done
}
cleanup() {
  restart_services
  if [[ -n "$stage" && -d "$stage" ]]; then rm -rf "$stage"; fi
}
trap cleanup EXIT INT TERM

# Stop control-plane writers first, then game containers for a consistent world snapshot.
for service in "${compose_services[@]}"; do
  id="$(docker compose -f "$COMPOSE_FILE" ps -q "$service" 2>/dev/null || true)"
  if [[ -n "$id" ]] && [[ "$(docker inspect -f '{{.State.Running}}' "$id" 2>/dev/null || true)" == "true" ]]; then
    compose_running+=("$service")
  fi
done
docker compose -f "$COMPOSE_FILE" stop "${compose_services[@]}" >/dev/null

mapfile -t managed < <(docker ps -aq --filter label=app.titancrafthost.managed=true)
for id in "${managed[@]}"; do
  if [[ "$(docker inspect -f '{{.State.Running}}' "$id")" == "true" ]]; then
    game_running+=("$id")
    docker stop --time 60 "$id" >/dev/null
  fi
done

stage="$(mktemp -d "$BACKUP_DIR/.tch-backup.XXXXXX")"
mkdir -p "$stage/database" "$stage/worlds"
for file in servers.json users.json sessions.json; do
  if [[ -f "$DATA_DIR/$file" ]]; then cp -p "$DATA_DIR/$file" "$stage/database/$file"; fi
done

# Minecraft worlds are bind-mounted from WORLD_ROOT into each container's /data.
# Use Docker's resolved mount source so both bind mounts and named volumes are backed up.
for id in "${managed[@]}"; do
  world_source="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$id")"
  [[ -n "$world_source" && -d "$world_source" ]] || { echo "Missing /data mount source for managed container: $id" >&2; exit 1; }
  tar -C "$world_source" -czf "$stage/worlds/$id.tar.gz" .
done

archive="$BACKUP_DIR/titancrafthost-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
tar -C "$stage" -czf "$archive.tmp" .
mv "$archive.tmp" "$archive"
rm -rf "$stage"
stage=""
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'titancrafthost-*.tar.gz' -mtime "+$RETENTION_DAYS" -delete
printf 'Backup created: %s\n' "$archive"
