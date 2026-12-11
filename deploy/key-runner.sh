#!/usr/bin/env bash
# Sets up the key runner (7.5): friends' AI jobs on their own Anthropic API key. deploy.sh runs it each
# time; it changes only what is missing or out of date. As root: bash /opt/questline/deploy/key-runner.sh
#
# - User questline-keys: no sign-in to any AI plan, no shell, its own home, nothing else.
# - Claude Code: a copy of the AI executor's tested version, owned by root, in /usr/local/lib/questline-keys.
# - A key pair, made once: the public key goes to the website (KEY_RUNNER_PUBLIC_KEY in questline.env) to
#   seal friends' keys; the private key stays in /etc/questline/key-runner.env, readable by root and
#   questline-keys only. Losing it means friends save their key again; it is never shown or copied.
set -euo pipefail
die() { echo "key-runner: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "run as root."
APP=/opt/questline
USER_NAME=questline-keys
HOME_DIR=/var/lib/questline-keys
BIN_DIR=/usr/local/lib/questline-keys
ENV_FILE=/etc/questline/questline.env
KEY_ENV=/etc/questline/key-runner.env

if ! id "$USER_NAME" > /dev/null 2>&1; then
  useradd --system --home-dir "$HOME_DIR" --create-home --shell /usr/sbin/nologin "$USER_NAME"
  echo "Made user $USER_NAME."
fi
install -d -m 0700 -o "$USER_NAME" -g "$USER_NAME" "$HOME_DIR"

# Claude Code: the AI executor's version, so both runners stay on the one that was tested.
SRC=$(readlink -f /var/lib/questline-ai/.local/bin/claude 2> /dev/null || true)
[ -n "$SRC" ] && [ -x "$SRC" ] || die "no Claude Code at /var/lib/questline-ai/.local/bin/claude (deploy/ai-user.sh)."
install -d -m 0755 "$BIN_DIR"
if ! cmp -s "$SRC" "$BIN_DIR/claude"; then
  install -m 0755 -o root -g root "$SRC" "$BIN_DIR/claude"
  echo "Claude Code for the key runner: $("$BIN_DIR/claude" --version 2> /dev/null | head -1)."
fi

# The key pair, as one line of base64 DER each (safe in files read by bash and by systemd).
set -a
# shellcheck source=/dev/null
. "$ENV_FILE"
set +a
if [ ! -s "$KEY_ENV" ]; then
  TMP=$(mktemp -d)
  trap 'rm -rf "$TMP"' EXIT
  openssl genpkey -algorithm X25519 -out "$TMP/key.pem"
  PRIV=$(openssl pkey -in "$TMP/key.pem" -outform DER | base64 -w0)
  PUB=$(openssl pkey -in "$TMP/key.pem" -pubout -outform DER | base64 -w0)
  umask 077
  printf 'KEY_RUNNER_PRIVATE_KEY=%s\n' "$PRIV" > "$TMP/env"
  install -m 0640 -o root -g "$USER_NAME" "$TMP/env" "$KEY_ENV"
  bash "$APP/deploy/set-env.sh" KEY_RUNNER_PUBLIC_KEY "$PUB" > /dev/null
  KEY_RUNNER_PUBLIC_KEY=$PUB
  echo "Made the key runner's key pair. Its public key is in questline.env."
fi
[ -n "${KEY_RUNNER_PUBLIC_KEY:-}" ] ||
  die "$KEY_ENV exists but questline.env has no KEY_RUNNER_PUBLIC_KEY. Move $KEY_ENV away and run again (friends save their key again)."

# What else the key runner reads, copied from questline.env each time: the restricted database role (row
# level security applies to it), where the MCP server is, the time zone. Never DATABASE_URL or the
# session secret.
TMP2=$(mktemp)
grep '^KEY_RUNNER_PRIVATE_KEY=' "$KEY_ENV" > "$TMP2"
for K in APP_DATABASE_URL MCP_PORT TZ; do
  [ -n "${!K:-}" ] && printf '%s=%s\n' "$K" "${!K}" >> "$TMP2"
done
grep -q '^APP_DATABASE_URL=' "$TMP2" || die "questline.env has no APP_DATABASE_URL (deploy/app-role.sh)."
if ! cmp -s "$TMP2" "$KEY_ENV"; then install -m 0640 -o root -g "$USER_NAME" "$TMP2" "$KEY_ENV"; fi
rm -f "$TMP2"
