#!/usr/bin/env bash
# Switch the app to the restricted database role, so row-level security applies to it.
# Run once as root, after a deploy that includes migration 0003_rls: bash /opt/questline/deploy/app-role.sh
# To undo: remove the APP_DATABASE_URL line from the env file and restart the services.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }
APP=/opt/questline
ENV_FILE=/etc/questline/questline.env
psql_db() { sudo -u postgres psql -q -v ON_ERROR_STOP=1 -d questline "$@"; }

[ "$(psql_db -Atc "select count(*) > 0 from pg_policies where schemaname = 'public'")" = t ] ||
  { echo "No policies in the database. Run deploy/deploy.sh first." >&2; exit 1; }

# Fed on stdin: the postgres user may not be able to read the checkout.
psql_db < "$APP/packages/db/sql/app-role.sql"

if ! grep -q '^APP_DATABASE_URL=' "$ENV_FILE"; then
  PASS="$(openssl rand -hex 24)"
  psql_db <<SQL
alter role questline_app password '${PASS}';
SQL
  printf '\nAPP_DATABASE_URL=postgresql://questline_app:%s@127.0.0.1:5432/questline\n' "$PASS" >> "$ENV_FILE"
fi

SERVICES="questline-web questline-mcp"
systemctl is-enabled --quiet questline-runner 2>/dev/null && SERVICES="$SERVICES questline-runner"
systemctl restart $SERVICES
sleep 3
systemctl is-active $SERVICES
