#!/bin/bash
# G1 — one scheduled run of the agent on this Mac, driven by launchd (see scripts/schedule.sh).
#   scripts/run-cycle.sh hourly   → Claude Code runs the agent-cycle skill
#   scripts/run-cycle.sh daily    → Claude Code runs the daily-analytics skill (Phase 6)
# Runs Claude Code headless (`claude -p`) in the real macOS shell, so the pipeline has network,
# Chrome, ffmpeg and whisper. Afterwards it closes any run left "running" and sends alerts.
# Log: projects/.runs/<kind>-<date>.log (kept 14 days).
set -u
KIND="${1:-hourly}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1

# launchd starts with a bare PATH — add Homebrew, npm globals and the Claude Code installers
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.claude/local:$HOME/.npm-global/bin:$PATH"
export LANG="${LANG:-en_US.UTF-8}"
# Node installed with nvm / fnm / volta lives outside those folders — load it the way a login shell would
if ! command -v node >/dev/null 2>&1; then
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  set +u  # nvm.sh is not clean under `set -u`
  if [ -s "$NVM_DIR/nvm.sh" ]; then . "$NVM_DIR/nvm.sh" >/dev/null 2>&1; nvm use default >/dev/null 2>&1 || nvm use node >/dev/null 2>&1; fi
  set -u
fi
if ! command -v node >/dev/null 2>&1; then
  NODE_BIN="$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -1)"
  [ -n "$NODE_BIN" ] && export PATH="$NODE_BIN:$PATH"
fi
if ! command -v node >/dev/null 2>&1 && command -v fnm >/dev/null 2>&1; then eval "$(fnm env)"; fi
[ -d "$HOME/.volta/bin" ] && export PATH="$HOME/.volta/bin:$PATH"

case "$KIND" in
  hourly) SKILL="agent-cycle"; MAX_SECONDS=3300 ;;   # 55 min cap; ticks while a cycle runs are skipped by the lock
  daily)  SKILL="daily-analytics"; MAX_SECONDS=1500 ;;
  *) echo "usage: run-cycle.sh hourly|daily" >&2; exit 2 ;;
esac

mkdir -p projects/.runs
ima() { npm run ima --silent -- "$@"; }

# G1b — launchd ticks every 5 min; only start a cycle when the operator's interval (dashboard → Logs →
# "Run every") has elapsed or "Run now" queued a request. A skipped tick leaves one line in tick.log.
if [ "$KIND" = "hourly" ]; then
  DUE="$(ima run:due --kind hourly 2>/dev/null)"; RC=$?
  if [ "$RC" -eq 3 ]; then
    echo "$(date '+%F %T') not due — $DUE" >> projects/.runs/tick.log
    tail -n 200 projects/.runs/tick.log > projects/.runs/tick.log.tmp 2>/dev/null && mv projects/.runs/tick.log.tmp projects/.runs/tick.log
    exit 0
  fi
fi

LOG="projects/.runs/$KIND-$(date +%Y%m%d-%H%M).log"
find projects/.runs -name '*.log' -mtime +14 -delete 2>/dev/null
exec >>"$LOG" 2>&1
echo "== $(date '+%F %T') $KIND run on $(hostname -s) =="

if [ ! -f ".claude/skills/$SKILL/SKILL.md" ]; then
  echo "skill $SKILL is not installed yet — nothing to do"
  exit 0
fi

CLAUDE="$(command -v claude || true)"
if [ -z "$CLAUDE" ]; then
  echo "claude (Claude Code CLI) not found on PATH"
  ima alerts:send --runner-error "Claude Code CLI not found — install it (npm i -g @anthropic-ai/claude-code) and run 'claude' once to sign in"
  exit 1
fi

# close rows a previous crashed run left in "running" (older than 2 h)
ima run:reap --kind "$KIND"

PROMPT="This is the unattended, scheduled $KIND run of the Instagram Marketing Agent on this Mac. Use the $SKILL skill (.claude/skills/$SKILL/SKILL.md) and follow it exactly, step by step. Nobody is watching: never ask the operator anything here (use 'ima topic:ask' for questions about a topic), never wait for input, and always finish with run:end and the short report."

START=$(date +%s)
# perl alarm = portable timeout on macOS (coreutils' `timeout` is not installed by default)
perl -e 'alarm shift; exec @ARGV' "$MAX_SECONDS" \
  "$CLAUDE" -p "$PROMPT" \
    --output-format text \
    --max-turns 400 \
    --permission-mode acceptEdits \
    --allowedTools "Bash(npm run ima:*),Bash(npm run ima --silent:*),Bash(npx hyperframes:*),Bash(ffprobe:*),Bash(ffmpeg:*),Bash(ls:*),Bash(cat:*),Bash(mkdir:*),Bash(open:*),Read,Write,Edit,Glob,Grep,Skill"
CODE=$?
echo "== claude exited $CODE after $(( $(date +%s) - START )) s =="

if [ "$CODE" -ne 0 ]; then
  # Claude died or hit the time limit before run:end → close the row so the lock / Logs page are not stuck
  REASON="runner: claude exited with code $CODE"
  [ "$CODE" -eq 142 ] && REASON="runner: time limit of $MAX_SECONDS s reached (killed)"
  ima run:reap --kind "$KIND" --max-age 0 --reason "$REASON"
  rm -f "projects/.locks/$KIND.lock"
fi

ima alerts:send
exit "$CODE"
