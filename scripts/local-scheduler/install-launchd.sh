#!/bin/bash
# Installs two macOS LaunchAgents that drive the app's cron endpoints locally:
#   - publish worker      every 2 minutes   (posts due publish jobs to FB pages)
#   - meta token health   every 20 hours    (refreshes page access tokens)
# Only runs while this Mac is on AND `npm run dev` (or a prod server) is serving.
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
TICK="$PROJECT_DIR/scripts/local-scheduler/tick.sh"
AGENTS_DIR="$HOME/Library/LaunchAgents"
UID_NUM="$(id -u)"
PUBLISH_INTERVAL="${PUBLISH_INTERVAL:-120}"        # 2 min
TOKEN_INTERVAL="${TOKEN_INTERVAL:-72000}"          # 20 h

chmod +x "$TICK"
mkdir -p "$AGENTS_DIR" "$PROJECT_DIR/.local-scheduler"

make_plist() {
  local label="$1" endpoint="$2" secret_var="$3" interval="$4"
  local plist="$AGENTS_DIR/$label.plist"
  cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key><string>$label</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/bash</string>
        <string>$TICK</string>
        <string>$endpoint</string>
        <string>$secret_var</string>
    </array>
    <key>StartInterval</key><integer>$interval</integer>
    <key>RunAtLoad</key><true/>
    <key>StandardOutPath</key><string>$PROJECT_DIR/.local-scheduler/$label.out.log</string>
    <key>StandardErrorPath</key><string>$PROJECT_DIR/.local-scheduler/$label.err.log</string>
</dict>
</plist>
PLIST
  # Reload cleanly (ignore errors if not currently loaded)
  launchctl bootout "gui/$UID_NUM/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$UID_NUM" "$plist"
  launchctl enable "gui/$UID_NUM/$label" 2>/dev/null || true
  echo "loaded $label (every ${interval}s) -> /api/cron/$endpoint"
}

make_plist "com.tdp.publish-worker"     "publish-jobs"      "PUBLISH_CRON_SECRET"    "$PUBLISH_INTERVAL"
make_plist "com.tdp.meta-token-health"  "meta-token-health" "META_TOKEN_CRON_SECRET" "$TOKEN_INTERVAL"

echo "Done. Logs: $PROJECT_DIR/.local-scheduler/"
