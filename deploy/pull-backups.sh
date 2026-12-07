#!/usr/bin/env bash
# Copies the nightly database dumps from the VPS to this computer, so they survive losing the server.
# Run it on your PC (Linux, macOS or WSL), not on the VPS. It needs your usual SSH access to the server
# as root, through an SSH alias or user@host:
#   bash deploy/pull-backups.sh <ssh-host> [folder]
# The folder defaults to ~/questline-backups. Dumps already copied are skipped; local dumps older than
# 60 days are deleted. Safe to run again, and from a scheduled task (deploy/README.md, "Backups").
set -euo pipefail
die() { echo "pull-backups: $*" >&2; exit 1; }
[ $# -ge 1 ] && [ $# -le 2 ] || die "usage: bash $0 <ssh-host> [folder]"
HOST=$1
DEST=${2:-$HOME/questline-backups}
REMOTE=/var/lib/questline-backup
KEEP_DAYS=60

mkdir -p "$DEST"
chmod 700 "$DEST"
# BatchMode: a scheduled run fails at once instead of waiting for a password.
SSH=(ssh -o BatchMode=yes "$HOST")

FILES=$("${SSH[@]}" "ls -1 $REMOTE" | grep -E '^questline-[0-9]{4}-[0-9]{2}-[0-9]{2}\.dump$' || true)
[ -n "$FILES" ] || die "no dumps found in $REMOTE on $HOST. Is questline-backup.timer on? (systemctl list-timers questline-backup.timer)"

copied=0
for f in $FILES; do
  [ -s "$DEST/$f" ] && continue
  "${SSH[@]}" "cat $REMOTE/$f" > "$DEST/$f.part"
  [ -s "$DEST/$f.part" ] || { rm -f "$DEST/$f.part"; die "$f came back empty"; }
  # A custom-format pg_dump file starts with PGDMP.
  [ "$(head -c 5 "$DEST/$f.part")" = PGDMP ] || { rm -f "$DEST/$f.part"; die "$f is not a pg_dump file"; }
  mv "$DEST/$f.part" "$DEST/$f"
  chmod 600 "$DEST/$f"
  copied=$((copied + 1))
done
find "$DEST" -name 'questline-*.dump' -mtime +$KEEP_DAYS -delete

newest=$(ls -1 "$DEST" | grep -E '^questline-.*\.dump$' | sort | tail -1)
echo "Copied $copied new dump(s) to $DEST. Newest: $newest"
