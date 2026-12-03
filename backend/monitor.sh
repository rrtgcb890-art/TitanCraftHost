#!/usr/bin/env bash
set -Eeuo pipefail

# Host-side watchdog. It only manages the two platform containers; it never
# restarts customer Minecraft containers.
API_CONTAINER=${API_CONTAINER:-titancraft-api}
GATEWAY_CONTAINER=${GATEWAY_CONTAINER:-titancraft-gateway}
API_URL=${API_URL:-http://127.0.0.1:3000/health}
GATEWAY_URL=${GATEWAY_URL:-http://127.0.0.1:3001/health}
STATE_DIR=${STATE_DIR:-/var/lib/titancrafthost-watchdog}
FAIL_THRESHOLD=${FAIL_THRESHOLD:-3}
RESTART_COOLDOWN_SECONDS=${RESTART_COOLDOWN_SECONDS:-300}

for value in "$FAIL_THRESHOLD" "$RESTART_COOLDOWN_SECONDS"; do
  [[ "$value" =~ ^[0-9]+$ ]] || { echo "Watchdog thresholds must be non-negative integers." >&2; exit 2; }
done
(( FAIL_THRESHOLD >= 1 && RESTART_COOLDOWN_SECONDS >= 1 )) || exit 2
command -v docker >/dev/null 2>&1 || { echo "docker CLI is required." >&2; exit 1; }
command -v curl >/dev/null 2>&1 || { echo "curl is required." >&2; exit 1; }
mkdir -p "$STATE_DIR"
exec 9>"$STATE_DIR/lock"
flock -n 9 || exit 0

container_running() {
  local state
  state=$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null || true)
  [[ "$state" == "true" ]]
}

recover_if_needed() {
  local name=$1 url=$2 key=$3 now count last
  now=$(date +%s)
  if ! container_running "$name"; then
    echo "Watchdog: starting stopped platform container $name"
    docker start "$name"
    printf '0\n' > "$STATE_DIR/$key.failures"
    printf '%s\n' "$now" > "$STATE_DIR/$key.last-recovery"
    return
  fi
  if curl --fail --silent --show-error --max-time 5 "$url" >/dev/null 2>&1; then
    printf '0\n' > "$STATE_DIR/$key.failures"
    return
  fi
  count=0
  [[ -f "$STATE_DIR/$key.failures" ]] && read -r count < "$STATE_DIR/$key.failures" || true
  [[ "$count" =~ ^[0-9]+$ ]] || count=0
  count=$((count + 1))
  printf '%s\n' "$count" > "$STATE_DIR/$key.failures"
  echo "Watchdog: $name health probe failed ($count/$FAIL_THRESHOLD)"
  (( count >= FAIL_THRESHOLD )) || return 0
  last=0
  [[ -f "$STATE_DIR/$key.last-recovery" ]] && read -r last < "$STATE_DIR/$key.last-recovery" || true
  [[ "$last" =~ ^[0-9]+$ ]] || last=0
  (( now - last >= RESTART_COOLDOWN_SECONDS )) || return 0
  echo "Watchdog: restarting unhealthy platform container $name"
  docker restart "$name"
  printf '0\n' > "$STATE_DIR/$key.failures"
  printf '%s\n' "$now" > "$STATE_DIR/$key.last-recovery"
}

recover_if_needed "$API_CONTAINER" "$API_URL" api
recover_if_needed "$GATEWAY_CONTAINER" "$GATEWAY_URL" gateway
