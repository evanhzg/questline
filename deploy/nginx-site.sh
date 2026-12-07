#!/usr/bin/env bash
# Questline's nginx site and its HTTPS certificate, for exactly one address. Safe to run again.
# As root, with your full Questline address (not the main domain):
#   bash /opt/questline/deploy/nginx-site.sh questline.example.com
# It never edits another site's file. The previous Questline file is saved under /root/nginx-backup-*.
set -euo pipefail
die() { echo "nginx-site: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "run as root."
APP=/opt/questline
SITE=/etc/nginx/sites-available/questline
LINK=/etc/nginx/sites-enabled/questline
ENV_FILE=/etc/questline/questline.env

[ $# -eq 1 ] || die "usage: bash $0 <your Questline address>, for example: bash $0 questline.example.com"
DOMAIN=${1,,}
DOMAIN=${DOMAIN#https://}
DOMAIN=${DOMAIN#http://}
DOMAIN=${DOMAIN%%/*}
[[ $DOMAIN =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] ||
  die "\"$1\" is not an address. Example: questline.example.com"
[ "$DOMAIN" != questline.example.com ] || die "use your own address, not the example."

# The name must not belong to another site on this server (for example your main domain).
ESCAPED=${DOMAIN//./\\.}
OTHER=$(grep -RlsE "server_name[^;]*[[:space:]]$ESCAPED([[:space:]]|;)" /etc/nginx/sites-enabled/ /etc/nginx/conf.d/ |
  grep -v '/questline$' || true)
[ -z "$OTHER" ] ||
  die "$DOMAIN is already served by $OTHER. Questline needs an address of its own, like questline.example.com."

# The name must point at this server, or the certificate cannot be issued.
IP=$(getent ahostsv4 "$DOMAIN" | awk 'NR == 1 { print $1 }')
[ -n "$IP" ] || die "$DOMAIN does not resolve yet. Add its A record, wait a few minutes, then run this again."
hostname -I | tr ' ' '\n' | grep -qxF "$IP" ||
  die "$DOMAIN points to $IP, which is not this server ($(hostname -I | cut -d' ' -f1)). Fix the A record first."

TMP=$(mktemp)
trap 'rm -f "$TMP"' EXIT
sed "s/questline\.example\.com/$DOMAIN/g" "$APP/deploy/nginx/questline.conf" > "$TMP"
grep -q "server_name $DOMAIN;" "$TMP" || die "could not prepare the nginx file."

BACKUP=""
if [ -s "$SITE" ]; then
  BACKUP=/root/nginx-backup-$(date +%Y%m%d-%H%M%S)
  mkdir -p "$BACKUP"
  cp -a "$SITE" "$BACKUP/"
  echo "Previous Questline site file saved in $BACKUP/questline"
fi
install -m 0644 "$TMP" "$SITE"
ln -sfn "$SITE" "$LINK"
restore() {
  echo "nginx refused the configuration; putting the previous Questline file back." >&2
  if [ -n "$BACKUP" ]; then cp -a "$BACKUP/questline" "$SITE"; else rm -f "$SITE" "$LINK"; fi
  nginx -t && systemctl reload nginx
  exit 1
}
nginx -t || restore
systemctl reload nginx

# HTTPS. An existing certificate for this exact name is reused; otherwise one is issued.
if [ -d "/etc/letsencrypt/live/$DOMAIN" ]; then
  certbot install --nginx --cert-name "$DOMAIN" -d "$DOMAIN" --redirect --non-interactive
else
  echo "Requesting a certificate for $DOMAIN. The first time, certbot asks for an email and the terms."
  certbot --nginx --cert-name "$DOMAIN" -d "$DOMAIN" --redirect
fi
nginx -t || restore
systemctl reload nginx

CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/login" || true)
echo
echo "nginx serves https://$DOMAIN (the app answered $CODE; 502 only means deploy.sh has not run yet)."
APP_URL=$(sed -n 's/^APP_URL=//p' "$ENV_FILE" 2>/dev/null || true)
if [ "$APP_URL" != "https://$DOMAIN" ]; then
  echo "APP_URL is \"$APP_URL\". Set it to match: bash $APP/deploy/set-env.sh APP_URL https://$DOMAIN"
fi
