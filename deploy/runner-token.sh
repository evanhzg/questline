#!/usr/bin/env bash
# Gives the AI runner its MCP token and writes it to the env file. As root:
#   bash /opt/questline/deploy/runner-token.sh          once; does nothing if a token is already set
#   bash /opt/questline/deploy/runner-token.sh --new    replace the token
set -euo pipefail
die() { echo "runner-token: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "run as root."
APP=/opt/questline
ENV_FILE=/etc/questline/questline.env
CLAUDE=/var/lib/questline/.local/bin/claude
set -a
# shellcheck source=/dev/null
. "$ENV_FILE"
set +a

if [ -n "${RUNNER_MCP_TOKEN:-}" ] && [ "${1:-}" != "--new" ]; then
  echo "RUNNER_MCP_TOKEN is already set. Nothing to do. (To replace it: bash $0 --new)"
  exit 0
fi

# Claude must be signed in for the questline user, with the subscription.
[ -x "$CLAUDE" ] || die "Claude Code is not installed for questline. See deploy/README.md, AI runner, step 1."
STATUS=$(sudo -u questline -H "$CLAUDE" auth status --json 2>/dev/null || true)
grep -q '"loggedIn": *true' <<< "$STATUS" ||
  die "Claude Code is not signed in for questline. See deploy/README.md, AI runner, step 2."
grep -q '"authMethod": *"claude.ai"' <<< "$STATUS" ||
  die "Claude Code for questline is signed in, but not with your Claude subscription. Sign in again with: sudo -u questline -H $CLAUDE auth login --claudeai"

[[ ${OWNER_STEAM_ID:-} =~ ^[0-9]{17}$ ]] || die "OWNER_STEAM_ID is not set. See deploy/README.md, First time, step 4."
ACCOUNT_ID=$(sudo -u postgres psql -d questline -Atc \
  "SELECT id FROM \"Account\" WHERE \"steamId\" = '$OWNER_STEAM_ID' AND \"isOwner\"")
[ -n "$ACCOUNT_ID" ] || die "your Questline account does not exist yet. Sign in once at ${APP_URL:-your Questline address}, then run this again."

OUT=$(cd "$APP" && sudo -u questline --preserve-env=DATABASE_URL,APP_DATABASE_URL \
  pnpm --silent --filter @questline/mcp token "$ACCOUNT_ID" "AI runner")
TOKEN=$(tail -n 1 <<< "$OUT")
[[ $TOKEN =~ ^qlt_ ]] || die "could not create the token: $OUT"
bash "$APP/deploy/set-env.sh" RUNNER_MCP_TOKEN "$TOKEN" > /dev/null
echo "RUNNER_MCP_TOKEN is set. Next: bash $APP/deploy/deploy.sh"
