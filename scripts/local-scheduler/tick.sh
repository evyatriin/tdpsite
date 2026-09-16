#!/bin/bash
# Local scheduler tick — hits one of the app's cron endpoints.
# Reads the shared secret from the project's .env.development.local so no
# secret is baked into this (committable) script or the launchd plists.
#
# Usage: tick.sh <endpoint> <secret-env-var>
#   tick.sh publish-jobs        PUBLISH_CRON_SECRET
#   tick.sh meta-token-health   META_TOKEN_CRON_SECRET
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
ENDPOINT="${1:-publish-jobs}"
SECRET_VAR="${2:-PUBLISH_CRON_SECRET}"
BASE_URL="${TDP_BASE_URL:-http://localhost:3000}"
ENV_FILE="$PROJECT_DIR/.env.development.local"
LOG_DIR="$PROJECT_DIR/.local-scheduler"
LOG_FILE="$LOG_DIR/${ENDPOINT}.log"

mkdir -p "$LOG_DIR"

secret="$(grep -E "^${SECRET_VAR}=" "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"' || true)"
ts="$(date '+%Y-%m-%d %H:%M:%S')"

if [ -z "$secret" ]; then
  echo "[$ts] $ENDPOINT SKIPPED: $SECRET_VAR not found in $ENV_FILE" >> "$LOG_FILE"
  exit 0
fi

resp="$(curl -s -m 30 -w $'\nHTTP %{http_code}' \
  "$BASE_URL/api/cron/${ENDPOINT}?secret=${secret}" 2>&1 || echo 'curl-failed')"

echo "[$ts] $ENDPOINT -> ${resp//$'\n'/ }" >> "$LOG_FILE"
