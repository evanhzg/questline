#!/usr/bin/env bash
# Update the running install to the latest main. Run as root from anywhere: bash /opt/questline/deploy/deploy.sh
# Order matters: install, migrate the database, build, then restart. If a step fails nothing is restarted.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }
APP=/opt/questline
run() { sudo -u questline --preserve-env=DATABASE_URL bash -c "cd $APP && $*"; }

[ -d "$APP/.git" ] || { echo "$APP is not a checkout. See deploy/README.md." >&2; exit 1; }
set -a
# shellcheck source=/dev/null
. /etc/questline/questline.env
set +a

run git fetch origin main
run git merge --ff-only origin/main
run pnpm install --frozen-lockfile
run pnpm --filter @questline/db exec prisma migrate deploy
run pnpm --filter @questline/db seed
run pnpm --filter @questline/mw4 pack:load
run pnpm --filter @questline/gta6 pack:load
run pnpm build

install -m 0644 "$APP/deploy/systemd/questline-web.service" /etc/systemd/system/
install -m 0644 "$APP/deploy/systemd/questline-mcp.service" /etc/systemd/system/
install -m 0644 "$APP/deploy/systemd/questline-backup.service" "$APP/deploy/systemd/questline-backup.timer" /etc/systemd/system/
install -m 0644 "$APP/deploy/systemd/questline-runner.service" /etc/systemd/system/
install -m 0644 "$APP/deploy/systemd/questline-ai.service" /etc/systemd/system/
install -m 0644 "$APP/deploy/systemd/questline-key-runner.service" /etc/systemd/system/
# Friends' own keys (7.5): its user, its Claude Code and its key pair. Once the AI executor exists.
id questline-ai > /dev/null 2>&1 && bash "$APP/deploy/key-runner.sh"
set -a
# shellcheck source=/dev/null
. /etc/questline/questline.env
set +a
systemctl daemon-reload
systemctl enable --now questline-backup.timer
SERVICES="questline-web questline-mcp"
# The AI executor runs once deploy/ai-user.sh has created its user (deploy/README.md, "AI runner").
id questline-ai > /dev/null 2>&1 && SERVICES="$SERVICES questline-ai"
# The AI runner starts once its MCP token is set (deploy/README.md, "AI runner").
[ -n "${RUNNER_MCP_TOKEN:-}" ] && SERVICES="$SERVICES questline-runner"
[ -s /etc/questline/key-runner.env ] && SERVICES="$SERVICES questline-key-runner"
systemctl enable $SERVICES
systemctl restart $SERVICES
sleep 3
systemctl is-active $SERVICES
curl -fsS "http://127.0.0.1:${MCP_PORT:-3801}/healthz" && echo
