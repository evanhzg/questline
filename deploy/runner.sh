#!/usr/bin/env bash
# The AI runner's commands, run as the questline user. As root:
#   bash /opt/questline/deploy/runner.sh status
#   bash /opt/questline/deploy/runner.sh enqueue ping
#   bash /opt/questline/deploy/runner.sh approve <runId>
#   bash /opt/questline/deploy/runner.sh cancel <runId>
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }
set -a
# shellcheck source=/dev/null
. /etc/questline/questline.env
set +a
cd /opt/questline/apps/runner
exec sudo -u questline -H \
  --preserve-env=DATABASE_URL,APP_DATABASE_URL,OWNER_STEAM_ID,RUNNER_MCP_TOKEN,RUNNER_MCP_URL,RUNNER_AGY_BIN,RUNNER_AGY_MODEL,RUNNER_PREFER,RUNNER_EXECUTOR,MCP_PORT,TZ \
  env PATH=/var/lib/questline/.local/bin:/usr/local/bin:/usr/bin:/bin DISABLE_AUTOUPDATER=1 \
  node --import tsx src/cli.ts "$@"
