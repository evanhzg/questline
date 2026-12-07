#!/usr/bin/env bash
# One-time server setup for Debian 13 or Ubuntu 24.04+. Run as root: bash deploy/bootstrap.sh
# It installs packages, creates the questline user and the database, and writes /etc/questline/questline.env.
# It does not touch the firewall, TLS or nginx: those are separate steps in deploy/README.md.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-upgrade ca-certificates curl gnupg git openssl nginx postgresql certbot python3-certbot-nginx

# Node 22 from NodeSource (the distro package may be older). Skipped if Node 22 is already there.
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" != "22" ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
corepack enable
corepack prepare pnpm@10.28.0 --activate

id questline >/dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/questline --shell /usr/sbin/nologin questline
mkdir -p /opt/questline /etc/questline
chown questline:questline /opt/questline

# Database role and database, once. The password is generated and only written to the env file.
if ! sudo -u postgres psql -Atc "select 1 from pg_roles where rolname='questline'" | grep -q 1; then
  DB_PASS="$(openssl rand -hex 24)"
  sudo -u postgres psql -v ON_ERROR_STOP=1 -c "create role questline login password '${DB_PASS}'"
  sudo -u postgres createdb -O questline questline
  if [ ! -f /etc/questline/questline.env ]; then
    install -m 0640 -o root -g questline /dev/null /etc/questline/questline.env
    cat > /etc/questline/questline.env <<ENV
DATABASE_URL=postgresql://questline:${DB_PASS}@127.0.0.1:5432/questline
SESSION_SECRET=$(openssl rand -hex 32)
OWNER_STEAM_ID=
APP_URL=https://questline.example.com
PORT=3800
HOST=127.0.0.1
MCP_PORT=3801
MCP_HOST=127.0.0.1
ENV
  fi
fi

echo
echo "Done. Next: edit /etc/questline/questline.env (OWNER_STEAM_ID and APP_URL), then follow deploy/README.md."
