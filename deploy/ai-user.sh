#!/usr/bin/env bash
# Moves the AI CLIs (claude, agy) to their own user, questline-ai, behind the AI executor service.
# That user cannot read /etc/questline (database passwords, session secret), so neither can the AI.
# As root, once: bash /opt/questline/deploy/ai-user.sh
# Safe to run again. To go back: bash /opt/questline/deploy/ai-user.sh --undo
set -euo pipefail
die() { echo "ai-user: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "run as root."
APP=/opt/questline
OLD=/var/lib/questline
NEW=/var/lib/questline-ai
SOCKET=/run/questline-ai/executor.sock
# What the CLIs keep in their user's home: programs, versions, sign-ins and settings.
ITEMS=(.local/bin/claude .local/share/claude .claude .claude.json .local/bin/agy .gemini .config/antigravity)
id questline > /dev/null 2>&1 || die "the questline user does not exist. Run deploy/bootstrap.sh first."

# Moves each item from one home to the other, unless the target already has it.
move_items() {
  local from=$1 to=$2 owner=$3
  for item in "${ITEMS[@]}"; do
    [ -e "$from/$item" ] || [ -L "$from/$item" ] || continue
    if [ -e "$to/$item" ] || [ -L "$to/$item" ]; then
      echo "  $item: already in $to, left as is"
      continue
    fi
    mkdir -p "$(dirname "$to/$item")"
    mv "$from/$item" "$to/$item"
    # claude's program is a link into its versions folder: point it at the new home.
    if [ -L "$to/$item" ]; then
      target=$(readlink "$to/$item")
      [[ $target == "$from/"* ]] && ln -sfn "$to/${target#"$from/"}" "$to/$item"
    fi
    echo "  moved $item"
  done
  chown -R "$owner:$owner" "$to"
}

if [ "${1:-}" = "--undo" ]; then
  systemctl stop questline-runner 2> /dev/null || true
  bash "$APP/deploy/set-env.sh" RUNNER_EXECUTOR "" > /dev/null
  systemctl disable --now questline-ai 2> /dev/null || true
  [ -d "$NEW" ] && move_items "$NEW" "$OLD" questline
  systemctl is-enabled --quiet questline-runner 2> /dev/null && systemctl start questline-runner
  echo "Back to one user: the runner runs claude and agy itself again."
  exit 0
fi

# 1. The user. No login shell, home readable by itself only.
if ! id questline-ai > /dev/null 2>&1; then
  useradd --system --home-dir "$NEW" --create-home --shell /usr/sbin/nologin questline-ai
  echo "Created the questline-ai user."
fi
chmod 0700 "$NEW"
# The runner talks to the executor through a socket owned by this group.
usermod -aG questline-ai questline

# 2. Move the CLIs and their sign-ins, with the runner stopped so no run is cut in half.
systemctl stop questline-runner 2> /dev/null || true
echo "Moving claude and agy from $OLD to $NEW:"
move_items "$OLD" "$NEW" questline-ai
# Per-run files the old setup may have left behind hold an MCP token.
rm -f "$OLD"/runner-workspace/run-*.mcp.json

# 3. The executor service.
install -m 0644 "$APP/deploy/systemd/questline-ai.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable questline-ai > /dev/null
systemctl restart questline-ai
for _ in $(seq 20); do [ -S "$SOCKET" ] && break; sleep 0.5; done
[ -S "$SOCKET" ] || die "the executor did not start. Look at: journalctl -u questline-ai -n 30 --no-pager"

# 4. Point the runner at it, and start the runner again.
bash "$APP/deploy/set-env.sh" RUNNER_EXECUTOR "$SOCKET" > /dev/null
systemctl is-enabled --quiet questline-runner 2> /dev/null && systemctl start questline-runner

# 5. Report.
CLAUDE="$NEW/.local/bin/claude"
if [ -x "$CLAUDE" ] && sudo -u questline-ai -H "$CLAUDE" auth status --json 2> /dev/null | grep -q '"loggedIn": *true'; then
  echo "Claude Code: signed in for questline-ai."
else
  echo "Claude Code: not signed in for questline-ai. See deploy/README.md, AI runner, steps 1 and 2."
fi
[ -x "$NEW/.local/bin/agy" ] && echo "Gemini (agy): installed for questline-ai." ||
  echo "Gemini (agy): not installed for questline-ai (optional; deploy/README.md, Gemini)."
sleep 2
journalctl -u questline-ai -n 2 --no-pager -o cat
journalctl -u questline-runner -n 4 --no-pager -o cat 2> /dev/null || true
