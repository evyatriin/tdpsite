#!/bin/bash
# Removes the local scheduler LaunchAgents installed by install-launchd.sh.
set -euo pipefail
AGENTS_DIR="$HOME/Library/LaunchAgents"
UID_NUM="$(id -u)"
for label in com.tdp.publish-worker com.tdp.meta-token-health; do
  launchctl bootout "gui/$UID_NUM/$label" 2>/dev/null || true
  rm -f "$AGENTS_DIR/$label.plist"
  echo "removed $label"
done
