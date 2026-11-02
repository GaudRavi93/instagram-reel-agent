#!/bin/bash
# G1/G2 — install the hourly + daily launchd jobs for this Mac user.
#   npm run schedule -- install     copy plists to ~/Library/LaunchAgents and load them
#   npm run schedule -- uninstall   unload + remove
#   npm run schedule -- status      loaded? last exit code, next runs, last log lines
#   npm run schedule -- run-now     start the hourly job immediately (same as a tick)
#   npm run schedule -- check       verify claude / node / ffmpeg are reachable the way launchd sees them
# launchd runs missed calendar ticks when the Mac wakes, and never runs while it sleeps (R10).
set -u
CMD="${1:-status}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
AGENTS="$HOME/Library/LaunchAgents"
DOMAIN="gui/$(id -u)"
LABELS="com.ima.hourly com.ima.daily com.ima.watcher"

if [ "$(uname)" != "Darwin" ]; then echo "launchd jobs are macOS only"; exit 1; fi

tcc_hint() {
  case "$ROOT" in
    "$HOME/Desktop"*|"$HOME/Documents"*|"$HOME/Downloads"*)
      echo "NOTE: the project lives in a privacy-protected folder ($ROOT)."
      echo "      launchd jobs get 'Operation not permitted' there until /bin/bash has Full Disk Access:"
      echo "      System Settings → Privacy & Security → Full Disk Access → + → ⌘⇧G → /bin/bash → Open (switch on)."
      echo "      (Or move the project to e.g. ~/Projects and run install again.)" ;;
  esac
}

install() {
  tcc_hint
  mkdir -p "$AGENTS" "$ROOT/projects/.runs"
  chmod +x "$ROOT/scripts/run-cycle.sh" "$ROOT/scripts/run-watcher.sh"
  for L in $LABELS; do
    sed "s#__ROOT__#$ROOT#g" "$ROOT/scripts/launchd/$L.plist" > "$AGENTS/$L.plist"
    launchctl bootout "$DOMAIN/$L" 2>/dev/null
    launchctl bootstrap "$DOMAIN" "$AGENTS/$L.plist" && echo "loaded $L"
  done
  echo "watcher: always on — starts a cycle the moment a topic is added / approved / due to publish or Run now is pressed"
  echo "cycle: fallback tick every 5 min at the interval set in the dashboard (Logs → Run every) · daily: 08:30 (insights, cleanup, daily report)"
  echo "logs: $ROOT/projects/.runs/"
}

uninstall() {
  for L in $LABELS; do
    launchctl bootout "$DOMAIN/$L" 2>/dev/null && echo "unloaded $L"
    rm -f "$AGENTS/$L.plist"
  done
}

status() {
  for L in $LABELS; do
    if launchctl print "$DOMAIN/$L" >/dev/null 2>&1; then
      echo "$L: loaded"
      launchctl print "$DOMAIN/$L" | grep -E 'state =|last exit code|run interval|minute =|hour =' | sed 's/^/   /'
    else
      echo "$L: not loaded (run: npm run schedule -- install)"
    fi
  done
  if grep -q "Operation not permitted" "$ROOT/projects/.runs/launchd-hourly.log" 2>/dev/null; then
    echo "launchd log shows 'Operation not permitted' → macOS blocked the job:"
    tcc_hint
  fi
  LAST="$(ls -t "$ROOT"/projects/.runs/hourly-*.log 2>/dev/null | head -1)"
  if [ -n "$LAST" ]; then
    echo "last hourly log: $LAST"
    tail -n 8 "$LAST" | sed 's/^/   /'
  else
    echo "no hourly run has happened yet"
  fi
}

check() {
  tcc_hint
  echo "PATH launchd will use: /opt/homebrew/bin:/usr/local/bin + ~/.local/bin + ~/.claude/local + nvm/fnm/volta node (set in run-cycle.sh)"
  export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.claude/local:$HOME/.npm-global/bin:/usr/bin:/bin"
  # same Node discovery as run-cycle.sh
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  set +u
  if ! command -v node >/dev/null 2>&1 && [ -s "$NVM_DIR/nvm.sh" ]; then . "$NVM_DIR/nvm.sh" >/dev/null 2>&1; nvm use default >/dev/null 2>&1 || nvm use node >/dev/null 2>&1; fi
  set -u
  if ! command -v node >/dev/null 2>&1; then
    NODE_BIN="$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -1)"
    [ -n "$NODE_BIN" ] && export PATH="$NODE_BIN:$PATH"
  fi
  if ! command -v node >/dev/null 2>&1 && command -v fnm >/dev/null 2>&1; then eval "$(fnm env)"; fi
  [ -d "$HOME/.volta/bin" ] && export PATH="$HOME/.volta/bin:$PATH"
  for B in claude node npm ffmpeg ffprobe; do
    P="$(command -v $B || true)"
    [ -n "$P" ] && echo "  ok   $B → $P" || echo "  MISSING  $B"
  done
  if command -v claude >/dev/null; then
    echo "claude auth check (takes ~10 s; should print OK, not a login prompt):"
    claude -p "Reply with the single word OK" --max-turns 1 2>&1 | tail -n 2 | sed 's/^/   /'
  fi
}

case "$CMD" in
  install) install ;;
  uninstall) uninstall ;;
  status) status ;;
  run-now) launchctl kickstart "$DOMAIN/com.ima.hourly" && echo "hourly run started — watch projects/.runs/" ;;
  check) check ;;
  *) echo "usage: schedule.sh install|uninstall|status|run-now|check"; exit 2 ;;
esac
