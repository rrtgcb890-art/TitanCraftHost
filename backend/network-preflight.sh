#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
ENV_FILE="${ENV_FILE:-.env}"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: $ENV_FILE is missing. Copy .env.example to .env and configure it first." >&2
  exit 1
fi
command -v docker >/dev/null || { echo "ERROR: Docker is not installed." >&2; exit 1; }
command -v ss >/dev/null || { echo "ERROR: iproute2 (ss) is required." >&2; exit 1; }

# Load only the simple KEY=VALUE settings used by this deployment.
set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

if [[ -z "${API_TOKEN:-}" || "${API_TOKEN}" == *REPLACE_WITH* || ${#API_TOKEN} -lt 32 ]]; then
  echo "ERROR: API_TOKEN must be a private random secret of at least 32 characters." >&2
  exit 1
fi

valid_port() { [[ "$1" =~ ^[0-9]+$ ]] && (( 10#$1 >= 1 && 10#$1 <= 65535 )); }
JAVA_PORT="${JAVA_GATEWAY_PORT:-25565}"
BEDROCK_PORT="${BEDROCK_GATEWAY_PORT:-19132}"
HEALTH_PORT="${GATEWAY_HEALTH_PORT:-3001}"

valid_port "$JAVA_PORT" || { echo "ERROR: Invalid JAVA_GATEWAY_PORT." >&2; exit 1; }
valid_port "$BEDROCK_PORT" || { echo "ERROR: Invalid BEDROCK_GATEWAY_PORT." >&2; exit 1; }
valid_port "$HEALTH_PORT" || { echo "ERROR: Invalid GATEWAY_HEALTH_PORT." >&2; exit 1; }
[[ "$JAVA_PORT" != "$BEDROCK_PORT" && "$JAVA_PORT" != "$HEALTH_PORT" && "$BEDROCK_PORT" != "$HEALTH_PORT" ]] || {
  echo "ERROR: Gateway ports must be different." >&2; exit 1;
}

if [[ -n "${JAVA_DEFAULT_SERVER_ID:-}" && ! "$JAVA_DEFAULT_SERVER_ID" =~ ^[a-f0-9]{12}$ ]]; then
  echo "ERROR: JAVA_DEFAULT_SERVER_ID must be a 12-character lowercase hex server ID." >&2; exit 1
fi
if [[ -n "${BEDROCK_DEFAULT_SERVER_ID:-}" && ! "$BEDROCK_DEFAULT_SERVER_ID" =~ ^[a-f0-9]{12}$ ]]; then
  echo "ERROR: BEDROCK_DEFAULT_SERVER_ID must be a 12-character lowercase hex server ID." >&2; exit 1
fi
if [[ -z "${JAVA_DEFAULT_SERVER_ID:-}" && -z "${BEDROCK_DEFAULT_SERVER_ID:-}" ]]; then
  echo "ERROR: Configure at least one default Java or Bedrock server ID." >&2
  exit 1
fi

if ss -H -ltn "sport = :$JAVA_PORT" | grep -q .; then
  echo "ERROR: TCP port $JAVA_PORT is already in use." >&2; exit 1
fi
if ss -H -lun "sport = :$BEDROCK_PORT" | grep -q .; then
  echo "ERROR: UDP port $BEDROCK_PORT is already in use." >&2; exit 1
fi

docker compose --env-file "$ENV_FILE" config -q
echo "PASS: Compose configuration is valid."
echo "PASS: Gateway ports are available: TCP $JAVA_PORT and UDP $BEDROCK_PORT."
echo "NEXT: Permit TCP $JAVA_PORT and UDP $BEDROCK_PORT in the host firewall AND provider firewall."
echo "NEXT: Keep API port 3000, gateway health port $HEALTH_PORT, Docker socket, and storage-agent socket private."
echo "NEXT: After deployment, test from a separate network; local checks cannot prove public reachability."
