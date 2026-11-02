#!/bin/bash
# G1c — launchd entry point for the always-on watcher (`ima watch`). Same PATH / node setup as run-cycle.sh.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.npm-global/bin:$PATH"
export LANG="${LANG:-en_US.UTF-8}"
if ! command -v node >/dev/null 2>&1; then
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  set +u
  if [ -s "$NVM_DIR/nvm.sh" ]; then . "$NVM_DIR/nvm.sh" >/dev/null 2>&1; nvm use default >/dev/null 2>&1 || nvm use node >/dev/null 2>&1; fi
  set -u
fi
if ! command -v node >/dev/null 2>&1; then
  NODE_BIN="$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -1)"
  [ -n "$NODE_BIN" ] && export PATH="$NODE_BIN:$PATH"
fi
[ -d "$HOME/.volta/bin" ] && export PATH="$HOME/.volta/bin:$PATH"
mkdir -p projects/.runs
# keep the log small (launchd appends forever)
if [ -f projects/.runs/watcher.log ] && [ "$(wc -c < projects/.runs/watcher.log)" -gt 2000000 ]; then
  tail -c 500000 projects/.runs/watcher.log > projects/.runs/watcher.log.tmp && mv projects/.runs/watcher.log.tmp projects/.runs/watcher.log
fi
echo "== $(date '+%F %T') watcher start on $(hostname -s) =="
exec npm run ima --silent -- watch
