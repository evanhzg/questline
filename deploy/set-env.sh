#!/usr/bin/env bash
# Sets one value in /etc/questline/questline.env, replacing the old one. Safe to run again. As root:
#   bash /opt/questline/deploy/set-env.sh OWNER_STEAM_ID 76561198000000000
#   bash /opt/questline/deploy/set-env.sh APP_URL https://questline.example.com
#   bash /opt/questline/deploy/set-env.sh TZ Europe/London
set -euo pipefail
die() { echo "set-env: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "run as root."
ENV_FILE=/etc/questline/questline.env
[ -f "$ENV_FILE" ] || die "$ENV_FILE does not exist yet. Run deploy/bootstrap.sh first."
[ $# -eq 2 ] || die "usage: bash $0 <KEY> <value>"
KEY=$1
VALUE=$2
[[ $KEY =~ ^[A-Z][A-Z0-9_]*$ ]] || die "\"$KEY\" is not a setting name (capitals and _ only)."
[[ $VALUE != *$'\n'* ]] || die "the value must be on one line."

case "$KEY" in
  OWNER_STEAM_ID)
    [[ $VALUE =~ ^7656119[0-9]{10}$ ]] ||
      die "a Steam ID is 17 digits starting with 7656119 (your profile URL or steamid.io shows it)." ;;
  APP_URL)
    [[ $VALUE =~ ^https://[a-z0-9.-]+$ ]] ||
      die "APP_URL is https:// and your Questline address, nothing after it: https://questline.example.com" ;;
  TZ)
    [ -f "/usr/share/zoneinfo/$VALUE" ] || die "unknown time zone \"$VALUE\". Examples: Europe/London, Europe/Paris." ;;
  RUNNER_AGY_BIN)
    [ -x "$VALUE" ] || die "$VALUE is not an installed program. See deploy/README.md, Gemini, step 1." ;;
  RUNNER_EXECUTOR)
    [ -z "$VALUE" ] || [[ $VALUE =~ ^/run/questline-ai/[a-z.-]+\.sock$ ]] ||
      die "RUNNER_EXECUTOR is the AI executor's socket (deploy/ai-user.sh sets it), or empty." ;;
  RUNNER_PREFER)
    [[ $VALUE =~ ^(gemini|claude)$ ]] || die "RUNNER_PREFER is gemini (the default) or claude." ;;
  RUNNER_TRANSLATE_LANES)
    [ -z "$VALUE" ] || [[ $VALUE =~ ^(gemini|claude)(:[12])?(,(gemini|claude)(:[12])?)?$ ]] ||
      die "RUNNER_TRANSLATE_LANES is lanes per provider, 1 or 2 each: gemini:2,claude:2 (or empty)." ;;
  RUNNER_MCP_TOKEN)
    [[ $VALUE =~ ^qlt_[A-Za-z0-9_-]+$ ]] || die "that is not a Questline token (they start with qlt_)." ;;
esac

TMP=$(mktemp)
trap 'rm -f "$TMP"' EXIT
if grep -q "^$KEY=" "$ENV_FILE"; then
  K=$KEY V=$VALUE awk 'index($0, ENVIRON["K"] "=") == 1 { print ENVIRON["K"] "=" ENVIRON["V"]; next } { print }' \
    "$ENV_FILE" > "$TMP"
else
  cat "$ENV_FILE" > "$TMP"
  printf '%s=%s\n' "$KEY" "$VALUE" >> "$TMP"
fi
install -m 0640 -o root -g questline "$TMP" "$ENV_FILE"

case "$KEY" in
  *TOKEN* | *SECRET* | *PRIVATE* | *DATABASE_URL*) echo "Set $KEY (value hidden)." ;;
  *) echo "Set $KEY=$VALUE" ;;
esac
case "$KEY" in
  VAPID_*) echo "It applies after the next deploy.sh, or: systemctl restart questline-web questline-runner" ;;
  RUNNER_* | TZ) echo "It applies after the next deploy.sh, or: systemctl restart questline-runner" ;;
  *) echo "It applies after the next deploy.sh, or: systemctl restart questline-web questline-mcp" ;;
esac
