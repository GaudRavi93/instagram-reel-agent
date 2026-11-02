# Setting up the Instagram Marketing Agent on a new Mac (from scratch)

Time: about 45 minutes, plus the Meta app if you want to publish. Everything runs on the Mac
(dashboard + agent); only the database and file storage live in Supabase. **macOS only** — the
scheduler is a launchd job and the renderer needs a local Chrome.

Checklist — tick as you go:

- [ ] 1. Tools: Homebrew, Node 22+ (nvm), ffmpeg, whisper.cpp, yt-dlp, Google Chrome
- [ ] 2. Clone the repo into `~/Projects` (not Desktop/Documents/Downloads) and `npm install`
- [ ] 3. Supabase project: run migrations 0001 → 0012, seed, create the operator user
- [ ] 4. `.env` filled in (Supabase, ElevenLabs, token key)
- [ ] 5. `npm run doctor` all green, `npm run skeleton:mock` renders a video
- [ ] 6. Dashboard runs, you can sign in, create a project, add a topic
- [ ] 7. Claude Code installed + signed in + folder trusted
- [ ] 8. Scheduler installed (`npm run schedule -- install`) and one run observed
- [ ] 9. (optional) Instagram connected — see `docs/META_SETUP.md`
- [ ] 10. (optional) Push alerts to your phone

---

## 1. Tools

```bash
# Homebrew (skip if `brew -v` works)
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# Node 22+ via nvm (the scheduler finds nvm/fnm/volta on its own)
brew install nvm && mkdir -p ~/.nvm
# add to ~/.zshrc, then open a new terminal:
#   export NVM_DIR="$HOME/.nvm"; [ -s "/opt/homebrew/opt/nvm/nvm.sh" ] && . "/opt/homebrew/opt/nvm/nvm.sh"
nvm install 22 && nvm alias default 22
node -v                                  # v22.x or newer

# media tools
brew install ffmpeg whisper.cpp yt-dlp   # ffmpeg+ffprobe (render), whisper (reference-video transcripts), yt-dlp (links)
mkdir -p ~/models && curl -L -o ~/models/ggml-base.en.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin
```

Google Chrome must be installed (`/Applications/Google Chrome.app`) — HyperFrames renders in it when it
cannot download its own headless build.

## 2. Code

```bash
mkdir -p ~/Projects && cd ~/Projects
git clone <repo url> instagram-marketing-agent
cd instagram-marketing-agent
npm install
cp .env.example .env
```

Why `~/Projects`: launchd jobs are blocked by macOS inside Desktop, Documents and Downloads
("Operation not permitted") unless `/bin/bash` gets Full Disk Access.

## 3. Supabase

1. <https://supabase.com> → **New project** (free tier is enough). Pick a region near you; save the DB password somewhere.
2. **SQL editor** → run these files **in order**, each as one query (paste the whole file):
   `supabase/migrations/0001_init.sql` → `0002_ops.sql` → `0003_themes.sql` → `0004_media_description.sql` → `0005_run_requests_topic.sql` → `0006_comment_automation.sql` → `0007_webhook_events.sql` → `0008_app_settings.sql` → `0009_realtime_comments.sql` → `0010_realtime_insights.sql` → `0011_multi_user.sql` → `0012_site_capture.sql` → `supabase/seed.sql` (4 built-in Reel themes + a demo project).
   0001 also creates the two storage buckets (`reels` public, `uploads` private), RLS policies and Realtime.
3. **Authentication → Users → Add user**: email + password, tick *Auto Confirm*. This is the single operator login for the dashboard.
4. Keys → **Project Settings → API**:
   - Project URL → `NEXT_PUBLIC_SUPABASE_URL`
   - `anon` `public` key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `service_role` key → `SUPABASE_SERVICE_ROLE_KEY` (agent only; never in anything `NEXT_PUBLIC_`, never committed)

## 4. `.env`

```
NEXT_PUBLIC_SUPABASE_URL=https://<project-id>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=…
SUPABASE_SERVICE_ROLE_KEY=…

ELEVENLABS_API_KEY=…                      # elevenlabs.io → Profile → API keys; needs the "Text to Speech" permission
ELEVENLABS_VOICE_ID=                      # leave empty, then: npm run ima -- voices  (premade voices work on the free plan)
ELEVENLABS_MODEL_ID=eleven_multilingual_v2

IG_TOKEN_KEY=                             # openssl rand -base64 32   (encrypts Instagram tokens at rest)
IG_WEBHOOK_VERIFY_TOKEN=                  # optional, E9: any random string; typed into Meta → Webhooks (docs/META_SETUP.md §6)
# C16 live site capture is set per project in the dashboard (Settings → Live site capture). SITE_URL / SITE_EMAIL /
# SITE_PASSWORD (+ SITE_PAGES …) in .env are only a fallback for a project without its own settings.
OPERATOR_EMAILS=                          # who may use the dashboard, comma-separated (sign-up + Google are open; others see /not-invited). Unset = anyone who can sign in
WHISPER_MODEL=/Users/<you>/models/ggml-base.en.bin
PROJECTS_DIR=./projects
HYPERFRAMES_BROWSER_PATH=/Applications/Google Chrome.app/Contents/MacOS/Google Chrome

# Meta / Instagram — fill later from docs/META_SETUP.md (FB_APP_ID, FB_APP_SECRET, FB_PAGE_ID or IG_APP_ID/IG_APP_SECRET)
# Alerts — optional: ALERT_WEBHOOK_URL=https://ntfy.sh/<secret-topic>
```

`.env` is git-ignored. Restart `npm run dev` after every change to it.

## 5. First checks

```bash
npm run doctor            # node, ffmpeg, ffprobe, hyperframes, whisper, yt-dlp, claude_cli, env keys
npm test                  # unit tests (≈50)
npm run skeleton:mock     # renders the fixture Reel with silent audio, no keys needed (1–2 min)
open projects/demo-brand/videos/skeleton-0001.mp4
npm run ima -- voices     # pick a voice id → ELEVENLABS_VOICE_ID (also settable per project in the dashboard)
```

If `skeleton:mock` fails on Chrome, check `HYPERFRAMES_BROWSER_PATH`. If it fails on a lint error,
read `CLAUDE.md` → "Phase 0 lessons".

## 6. Dashboard

```bash
npm run dev               # http://localhost:3000
```

Sign in with the user from step 3. Then, per brand: **Projects → New** (name, slug) → **Settings**:

- General: tagline, website/CTA link, default CTA line, default Reel theme, voice id, banned words
  (never put your own product words here), approval mode, auto-upload, posting time, max posts/day, logo.
- Rules & instructions: audience, voice, must/never rules; instructions for script and video.
- Knowledge base: upload product docs (PDF/DOCX/MD/TXT/CSV) and switch "use in scripts" on.
- Collection: upload product screenshots / clips and give each a one-line description (Claude picks
  them per scene from that description).
- Dashboard → Add topic / Bulk add. A finished example of all of the above for one product lives in the
  ByDesign kit (`reels-kit/` — ask the maintainer) if you want a template.

## 7. Claude Code (the brain of the scheduled run)

```bash
npm i -g @anthropic-ai/claude-code
cd ~/Projects/instagram-marketing-agent && claude     # sign in with the Claude account, accept "trust this folder", then /exit
```

The run uses the Claude subscription — no API key. `.claude/settings.json` pre-approves the tools the
unattended run needs; `.claude/skills/` holds the skills (agent-cycle, script-writer, reel-composer,
theme-from-video, archify). If a prompt says "New MCP server found", choose *Continue without*.

Manual run for testing (interactive, you watch everything):

```
claude
/agent-cycle          # the whole hourly cycle once
/script-writer        # only scripts
```

## 8. Scheduler

```bash
npm run schedule -- check       # claude / node / ffmpeg visible to launchd, auth prints OK
npm run schedule -- install     # watcher (instant: Realtime → cycle) + fallback tick every 5 min + daily 08:30
npm run schedule -- run-now     # first run now; log in projects/.runs/hourly-<date>.log
npm run schedule -- status      # loaded? last exit code, tail of the log
```

What a run does: publish due posts → render approved topics → write scripts for pending topics →
alerts (macOS notification; push if `ALERT_WEBHOOK_URL`). The dashboard header turns red when no run
happened for 2 h; **Run now** on Logs and **Write script now / Render now** on a card start a run
immediately on this Mac.

The Mac must be awake for the tick; launchd runs a missed tick on wake. For a laptop that should post while
the lid is closed on power: System Settings → Battery → Options → **Prevent automatic sleeping on power adapter
when the display is off** (or `sudo pmset -c sleep 0 disablesleep 1`); otherwise keep it plugged in and awake,
or accept that posts due while it sleeps go out on wake (within 3 h) or come back as "slot missed". A due post that is more than
3 h late is not published — it comes back as "slot missed" for you to reschedule.

## 9. Instagram (optional, needed to publish)

Follow `docs/META_SETUP.md` (Meta app, professional account, permissions, both login paths). Then
Settings → Instagram → **Connect Instagram**, or `npm run ima -- ig:connect --project <slug> --token <token>`.
Test without posting: `npm run ima -- post:publish-due --dry-run`.

## 10. Alerts on your phone (optional)

Install the **ntfy** app, subscribe to a long random topic name, put
`ALERT_WEBHOOK_URL=https://ntfy.sh/<that-topic>` in `.env`, run `npm run alerts:test`.

---

## Daily commands

| Task | Command |
|---|---|
| Health check | `npm run doctor` |
| Dashboard | `npm run dev` |
| Run the cycle now | Logs → Run now, or `npm run schedule -- run-now` |
| Render one topic | `npm run ima -- reel:produce-db --topic <uuid>` |
| Validate a composition after editing | `npm run ima -- compose:validate <composition.html>` |
| Analyse a reference video | `npm run ima -- theme:analyze --url <link>` |
| Instagram status | `npm run ima -- ig:status` |
| Stuck "running" rows | `npm run ima -- run:reap` |
| Tests / types / lint | `npm test` · `npm run typecheck` · `npm run lint` |

## Troubleshooting

| Symptom | Cause → fix |
|---|---|
| `Invalid environment: …` | a key in `.env` has a wrong format; empty values are fine |
| ElevenLabs 401 `missing_permissions` | API key lacks *Text to Speech* → create a new key with it |
| ElevenLabs 402 `library voices` | free plan → use a premade voice from `ima voices` |
| `Could not find the '…' column … schema cache` | a migration was not run → run the missing `supabase/migrations/000N_*.sql` |
| launchd log: `Operation not permitted` | project inside Desktop/Documents/Downloads → move to `~/Projects` and `npm run schedule -- install` again (or give `/bin/bash` Full Disk Access) |
| `schedule -- check`: node MISSING | nvm not in a login shell → the runner loads nvm itself; make sure `nvm alias default` is set |
| Run log: `permissions.allow entries ignored … not trusted` | open `claude` once in the folder and accept the trust dialog |
| Scripts rejected, "banned word" | the banned list contains product words → fix Settings → General |
| Header says "No run for N h" | Mac asleep / job unloaded → `npm run schedule -- status` |
| Logo / thumbnails missing | `uploads` bucket is private; signed URLs are fetched on load — hard refresh; check the bucket exists |

## Where things live

```
~/Projects/instagram-marketing-agent/
  .env                      secrets (never commit)
  projects/<slug>/          work files, audio cache, videos, reports (git-ignored)
  projects/.runs/           scheduler logs · projects/.locks/ run locks · projects/.alerts.json
  .claude/skills/           the skills Claude runs
  docs/                     SRS, MODULES (build status), SCHEMA, META_SETUP, this file
~/Library/LaunchAgents/com.ima.{hourly,daily}.plist   the installed scheduler jobs
```
