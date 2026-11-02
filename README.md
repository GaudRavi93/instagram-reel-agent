# Instagram Marketing Agent

Turns a list of topics into published Instagram Reels: Claude writes the script, ElevenLabs narrates,
HyperFrames renders a themed 1080×1920 MP4, the agent publishes it and tracks the results.
**New machine? Start with [docs/SETUP.md](docs/SETUP.md).** Docs: [docs/SRS.md](docs/SRS.md) · [docs/MODULES.md](docs/MODULES.md) · [docs/TECH_STACK.md](docs/TECH_STACK.md) · [docs/SCHEMA.md](docs/SCHEMA.md)

## Status — Phase 0 (walking skeleton) ✅ code complete

`agent/` is the CLI-only pipeline. It runs end to end in **mock mode** with no keys
(silent narration, fake publish), and for real once `.env` is filled in.

```
script.json ─► validate ─► ElevenLabs TTS ─► captions ─► timeline ─► fill theme template
            ─► composition validator ─► 3 s preview render ─► full render ─► loudnorm + cover
            ─► ffprobe check ─► projects/<slug>/videos/<topic>.mp4 (+ Supabase upload) ─► Instagram
```

## Status — Phase 1 (dashboard foundation) ✅ first drop

Next.js 15 + Supabase dashboard following the Design canvas: login, project switcher, **Overview**
(KPIs, setup checklist, needs-your-review, upcoming posts, recent runs), **Dashboard** kanban with
realtime updates and the **Add / Bulk add / Edit topic** popups (publish time, priority, theme,
auto-upload override, reference link, media upload + usage mode), **Project settings · General**
and **Rules & instructions**, **Logs** with "Run at next tick", plus read-only Reel themes and
Collection. Knowledge base, Report, the review/publish popups and Instagram connect come with their phases.

```bash
npm run dev            # http://localhost:3000 — sign in with the user you created in Supabase → Authentication → Users
```

Dashboard env (same `.env` file, read by Next.js): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
Create the operator user once: Supabase → Authentication → Users → **Add user** (email + password, auto-confirm).

## Status — Phase 2 (script loop) ✅

Claude writes scripts for pending topics; you review them on the board.

- **Agent commands** (need Supabase keys in `.env`): `run:start / run:log / run:end` (lock, run_logs, consumes
  "Run at next tick" requests), `topics:next` (pending topics in priority/deadline order with a full context
  brief: rules, instructions, knowledge files, learned notes, discussion, previous version + feedback),
  `script:save` (validate → version → approval mode), `script:approve`, `topic:ask` (→ needs_discussion),
  `topic:fail`, `topics:approved`, `reel:produce-db --topic <uuid>` (render an approved board topic).
- **Skills**: `.claude/skills/script-writer` (how Claude writes / revises / asks) and
  `.claude/skills/agent-cycle` (the hourly checklist — run it by hand until Phase 4 schedules it).
- **Dashboard**: Script review popup (hook count, scene table with per-scene comments, caption, hashtags;
  Approve · Edit & approve · Regenerate… · Reject), Needs-discussion popup (Claude's question with options →
  your answer sends the topic back to pending), Knowledge base page (upload PDF/DOCX/MD/TXT/CSV/images,
  text extracted on upload, "use in scripts" switch, descriptions, learned-from-reports list).

Run the loop manually (Claude Code or Claude Desktop with this folder open):

```
/agent-cycle            # full hourly checklist
/script-writer          # only the script step
```

## Status — Phase 3 (production) ✅

- **Four theme templates** under `agent/themes/<folder>/` (Bold Type, Clean Minimal, Neon Night, Paper Notes),
  each with `theme.json` default palette; the brand's colours override primary/accent.
- **Reference videos**: `ima theme:analyze --theme|--topic|--media|--file|--url` extracts key frames, cut
  timing (adaptive scene detection) and a whisper.cpp transcript into `projects/_reference/<id>/`; the
  analysis is stored on `media_files.analysis` and the script brief gets pacing notes automatically.
- **Skills**: `theme-from-video` (frames → theme prompt → `ima theme:save`), `reel-composer` (render
  approved topics, repair compositions with `ima compose:validate`). `agent-cycle` calls both.
- **Dashboard**: Reel themes page (New → write it / from a video, Edit, Duplicate, Delete, motion
  template per theme, "Analysing…" state), Collection grid (kind/format/sort filters, thumbnails,
  used-in, delete unused), Reels list (cover, inline playback, status, views, expired marker).
- **Migration** `supabase/migrations/0003_themes.sql` — run it in the SQL editor (themes.template /
  pending, media_files.analysis).

## Status — Phase 4 (automation) ✅

The agent now runs unattended on the Mac. **launchd** starts **Claude Code** headless at the interval set on the Logs page (default every hour; the job ticks every 5 min)
(`scripts/run-cycle.sh hourly` → `claude -p` → the `agent-cycle` skill) and at 08:30 for the daily
analytics run (skipped until that skill lands in Phase 6). Why not Claude Desktop scheduled tasks: their
sandbox cannot reach Supabase / ElevenLabs / Instagram and has no Chrome or whisper, so the pipeline has to
run in the real macOS shell.

```bash
npm i -g @anthropic-ai/claude-code && claude    # once: install Claude Code and sign in (then exit)
npm run schedule -- check                       # claude / node / ffmpeg visible the way launchd sees them?
npm run schedule -- install                     # loads ~/Library/LaunchAgents/com.ima.{hourly,daily}.plist
npm run schedule -- run-now                     # start an hourly run right now; watch projects/.runs/
npm run schedule -- status                      # loaded? last exit code, tail of the last run log
npm run schedule -- uninstall
```

- **Alerts** (`agent/alerts.ts`): after every run `ima alerts:send` notifies once per failed / partial
  run, new question, missed slot or runner problem — macOS notification always, plus a push webhook when
  `ALERT_WEBHOOK_URL` is set (ntfy.sh app on your phone, Slack or Discord; `npm run alerts:test`).
  `ima run:reap` closes runs left "running" by a crash. Alert state lives in `projects/.alerts.json`.
- **Dashboard**: Overview gets a **Needs attention** card (same items as the alerts) and the Automation
  panel shows the scheduler, next tick and queued "Run at next tick" requests; the header banner turns red
  when no run happened for 2 h (Mac asleep / job not loaded).
- **Permissions**: `.claude/settings.json` pre-approves the `ima` commands, hyperframes, ffmpeg and file
  tools so the headless run never waits for a prompt; it denies reading `.env`.
- **macOS privacy**: if the project is under `~/Desktop`, `~/Documents` or `~/Downloads`, launchd jobs get
  "Operation not permitted" until `/bin/bash` has **Full Disk Access** (System Settings → Privacy & Security →
  Full Disk Access → + → ⌘⇧G → `/bin/bash`). `schedule.sh` warns about this.
- Missed ticks: launchd runs a missed hourly tick as soon as the Mac wakes; nothing runs while it sleeps
  (that is what the 3 h grace window in Phase 5 is for).

## Status — Phase 5 (Instagram) ✅

- **Connect** — Settings → Instagram → *Connect Instagram* (Meta OAuth dialog; `app/api/instagram/login` +
  `callback`), or `npm run ima -- ig:connect --project <slug> --token <token>`. Both login paths are supported
  and auto-detected: **Facebook Login** for a Page-linked account (`FB_APP_ID/FB_APP_SECRET/FB_PAGE_ID`) or
  **Instagram Login** (`IG_APP_ID/IG_APP_SECRET`). The token is stored encrypted on the project and renewed by
  the hourly run when under 7 days. Guide: [docs/META_SETUP.md](docs/META_SETUP.md).
- **Scheduling** (`agent/instagram/schedule.ts`): after a render with auto-upload on, the topic's `publish_at`
  or the next free default slot (project posting times in its timezone, max posts/day, 25 posts/24 h) → `scheduled`.
  Auto-upload off → the Reel waits in **Rendered** for the publish popup.
- **Publish popup** on a rendered/scheduled Reel: video preview, caption, **Publish now** (starts the run on this
  Mac), **Schedule**, **Next free slot**, Unschedule, Discard; shows "slot missed" / failed-attempt reasons.
- **Hourly step** `ima post:publish-due`: publishes due posts up to 3 h late (idempotent on the stored container
  id), later ones go back to Rendered with `missed_slot` + alert. `--dry-run` creates the container without
  publishing. "Run now" on the Logs page starts the launchd job immediately when the dashboard runs on the Mac.

```bash
npm run ima -- ig:status                      # connection + live profile check per project
npm run ima -- post:publish-due --dry-run     # upload container only, no post
npm run ima -- post:schedule <topicId> --at now
```

## Status — Phase 6 (analytics) ✅

- **Insights** (`ima analytics:fetch`): first snapshot 24 h after publishing, then one per day for 7 days —
  views, reach, likes, comments, shares, saves, interactions, average/total watch time → `post_insights`.
  Runs inside the hourly cycle and the daily run. **Comments** (`ima comments:fetch`) → `post_comments`.
- **Cleanup** (`ima cleanup:expired`): on day 7 the MP4 + cover are deleted from Storage (and locally unless
  *keep local copy* is on); the topic becomes **Expired**, stats stay.
- **Daily report** (`ima report:daily`, 08:30 via the `daily-analytics` skill): new posts, first-24 h table,
  7-day window table, expired, computed observations + Claude's own, "what worked" candidates →
  `daily_reports` + `projects/<slug>/reports/<date>.md`.
- **Dashboard**: **Report** page (7/30-day KPIs with deltas, daily new-views chart, snapshot table, daily reports
  with *Add to brand memory*, CSV export), **published-Reel popup** (insights, views sparkline, comments with
  reply / hide), Overview views chart.

```bash
npm run ima -- analytics:fetch --force     # snapshot now (ignores the once-a-day rule)
npm run ima -- cleanup:expired --dry-run   # what would expire
npm run ima -- report:daily                # write today's report without waiting for 08:30
```

## Status — Phase 7 (hardening) ✅

- Brand colours (primary / accent) in Settings → General flow into every render; **Re-render** on the Reel popup.
- 70 unit tests incl. the publish state machine on a fake database and a full 7-day Reel lifecycle on the
  `IMA_NOW` clock (`agent/__tests__/`); `npm test`.
- Diagrams regenerated with archify: [system overview](docs/diagrams/system-overview.html),
  [topic lifecycle](docs/diagrams/topic-lifecycle.html), [database schema](docs/diagrams/database-schema.html).
- Docs: [SETUP.md](docs/SETUP.md) (new machine), [META_SETUP.md](docs/META_SETUP.md), MODULES all ✅ (64 / 64).

## Status — Phase 8 (comment automation) ✅

Opening a Published Reel now fetches its insights and comments live from Instagram (`fetchLiveInstagram`), shows them with a
"Live · just now" tag and stores the comments; the daily snapshots stay as the history and fallback.

Each Reel's Publish popup (and the Published popup afterwards) has **Auto-reply to comments**: off, reply publicly
with a template, or DM the commenter (a private reply to their comment) with an optional public note. DM mode can be
limited to followers: non-followers get a "follow first" DM with a *Follow @account* button (opens the profile) and a
*Done ✅* chip, receive one reminder if they reply without following, and get the real DM once they follow and reply.
`{username}` is filled in; the account's own comments are never answered. The hourly run (step 2c,
`ima comments:auto-reply`) handles new comments for the post's 7-day window and the Published popup shows what
happened per comment. DM mode needs the Meta messaging permission (`docs/META_SETUP.md`); reconnect Instagram
once after upgrading so the token carries it. Migration: `supabase/migrations/0006_comment_automation.sql`.

**Webhooks (E9)** — instead of waiting for the hourly poll, Meta can push each new comment and DM to the dashboard:
`/api/instagram/webhook` verifies the signature, stores the delivery in `webhook_events` and runs
`ima webhook:handle --event <id>` right away (reply / DM within seconds; a follow-gated commenter who writes back
gets the real DM as soon as they follow). Needs a public HTTPS URL to the running dashboard (`cloudflared` / ngrok
tunnel, or a host), `IG_WEBHOOK_VERIFY_TOKEN` in `.env`, the Webhooks product configured in the Meta app and
`ima webhook:subscribe --project <slug>` — see `docs/META_SETUP.md` §6. The hourly run still polls, so nothing is
lost when the dashboard is closed. Migration: `supabase/migrations/0007_webhook_events.sql`.

**Live site capture (C16)** — Settings → *Live site capture* per project (app URL, demo login with the password
stored encrypted, pages, viewport, clip length; migration `0012_site_capture.sql`; `.env` SITE_* is only a
fallback) and the composer signs in
to your own app with Playwright right before each render, takes a screenshot and a scrolling clip of every page,
stores them in the Collection as `Site: /path (…)` and attaches them to the Reel. A topic can ask for specific
pages with `capture: /week, /year` in its description. `npm run ima --silent -- site:capture --project <slug>
--dry-run` shows the plan; `npm run doctor` shows `site_capture`. Use a demo account with sample data.

**Multi-user (A4b, migration 0011)** — each user owns the projects they create and sees nothing else: `owner_id`
on projects / themes / media, owner-scoped row-level security on every table, per-folder storage rules, and
`security_invoker` on the board views. The 4 built-in themes are shared. Admins (`app_admins` table; the first
account becomes one automatically) see every project, the Logs page, the cycle interval and the webhook inbox;
other users see a status-only view of runs so their cards still show "cycle running". The Mac runs cycles for all
users' projects. To make someone an admin: `insert into app_admins (email) values ('name@example.com');`.

**Sign-in (A4)** — the login page offers *Sign in* / *Create account* with email + password (Supabase Auth; the
e-mail confirmation link returns to `/auth/callback`). Optional allowlist: `OPERATOR_EMAILS` in `.env`
(comma-separated) — anyone else lands on `/not-invited` after signing in. Supabase → Authentication → URL
Configuration: add `http://localhost:3000/auth/callback` (and your public host) to *Redirect URLs*; keep
*Confirm email* on.

**Live dashboard** — every page subscribes through `subscribeLive()` (`lib/supabase/client.ts`), which attaches
the signed-in user's token to the Realtime socket before subscribing (without it, row-level security silently
delivers nothing — the board looked frozen). The board patches cards straight from the change payload, so a
status flip from the agent shows within a second; a green "Live board" dot confirms the connection. Run progress,
the Logs table, the review badge, themes and the Published popup's comments update the same way
(`0009_realtime_comments.sql` adds `post_comments` to the publication).

**Instant trigger (G1c)** — `npm run schedule -- install` also loads `com.ima.watcher`, an always-on `ima watch`
process that listens to Supabase Realtime and starts a cycle the moment a topic is added, approved or due to
publish, or *Run now* is pressed (one cycle per burst of changes; never while a cycle is already running).
`projects/.runs/watcher.log` shows what it saw. The 5-minute tick below is the fallback when the watcher is down.

**Cycle interval (G1b)** — Logs page → *Run every* (5, 10, 15, 30 min or 1 hour). The launchd job ticks every
5 minutes and only starts a Claude Code cycle when that interval has elapsed, *Run now* was pressed, or a scheduled Reel's time has come, so the
setting applies immediately and idle ticks cost nothing. Migration: `supabase/migrations/0008_app_settings.sql`;
reinstall the jobs once (`npm run schedule -- install`) so the tick changes from hourly to 5-minute.

## Setup (Mac)

```bash
brew install ffmpeg whisper.cpp yt-dlp   # ffmpeg + ffprobe, whisper.cpp (transcripts), yt-dlp (link references)
node -v                        # Node 22+
npm install
cp .env.example .env           # fill in what you have; mock mode needs nothing
npm run doctor                 # shows what is installed / missing
```

HyperFrames downloads its own headless Chrome on first render. If that download is blocked,
point it at an installed Chrome: `HYPERFRAMES_BROWSER_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`.

## Try it

```bash
npm run skeleton:mock                       # fixture topic → MP4, no API keys needed (~1–2 min)
open projects/demo-brand/videos/skeleton-0001.mp4

npm run ima -- skeleton                     # real ElevenLabs narration (needs ELEVENLABS_*)
npm run ima -- skeleton --publish --dry-run # + upload to Supabase + Instagram container (no post)
npm run ima -- skeleton --publish           # + actually publish on the connected test account
```

Other commands:

```bash
npm run ima -- voices                                      # ElevenLabs premade voices (free plan OK) → ELEVENLABS_VOICE_ID
npm run ima -- script:validate agent/fixtures/skeleton-topic.json
npm run ima -- reel:produce my-topic.json --compose-only   # stop after composition validation
npm run ima -- ig:login-url                                # 1. open the URL, approve
npm run ima -- ig:exchange <code>                          # 2. paste ?code= → long-lived token
npm run ima -- ig:publish --video-url https://… --caption "…" [--resume <container id>] [--dry-run]
npm test                                                   # unit tests
```

A topic file is `{ project, topic, script }` — see `agent/fixtures/skeleton-topic.json`.
Script rules: hook ≤ 12 words, 4–9 scenes, 20–60 s total, caption + hashtags ≤ 2,200 chars,
≤ 30 hashtags, no banned words. `*asterisks*` around a word in `hook`/`on_screen` colour it with the accent.

## Layout

```
app/                     Next.js App Router: login, (app)/ shell, p/[slug]/… screens, logs, themes, projects/new
components/              shell (sidebar, header), board (kanban + popups), settings forms, logs table, ui primitives
lib/                     supabase clients (server / browser), types, data reads, server actions, instagram.ts (OAuth for the dashboard)
middleware.ts            session refresh + auth guard
agent/
  cli.ts                 ima commands (JSON out on stdout, step log on stderr)
  run.ts                 run lock + run_logs + run_requests (G3)
  topics.ts              topics:next / script:save / approve / ask / fail (DB-backed)
  context/               C3 context builder — the brief Claude reads before writing a script
  produce-db.ts          render an approved DB topic (downloads media + logo from Storage)
  produce.ts             script → MP4 orchestration (resumable; TTS cached by text)
  config.ts              env + constants (render preset, Instagram limits, grace window)
  schemas/script.ts      Zod schema + business rules + JSON schema for the script-writer skill
  tts/elevenlabs.ts      with-timestamps TTS, cache, --mock silence
  captions/              character timestamps → word groups → captions.json + .srt
  compose/timeline.ts    scene start/duration from real audio (+ optional B-roll slots)
  compose/fill.ts        fills a theme template with scenes, audio, captions, media
  compose/validate.ts    composition validator (fails fast before Chrome starts)
  render/                hyperframes render (preview, then full) + ffmpeg loudnorm/cover + ffprobe
  render/finalize.ts     save locally, upload to `reels`, mark topic rendered
  instagram/auth.ts      Instagram Login OAuth, long-lived token, refresh
  instagram/publish.ts   container → poll → publish, idempotent on container id
  lib/                   clock (IMA_NOW), retry (2 s/8 s/30 s), AES-256-GCM, Supabase, logging
  themes/<folder>/       slot-based HyperFrames templates + theme.json palette (4 built-ins)
  reference/analyze.ts   key frames + cuts + transcript from a reference video (C14)
  themes.ts              theme:pending / theme:analyze / theme:save
  alerts.ts              alerts:send / alerts:test / run:reap (G5)
  instagram/schedule.ts  next free slot, grace window, quota (pure; also used by the dashboard)
  instagram/publish-due.ts  post:publish-due / auto-schedule after render / operator scheduling
  instagram/insights.ts  analytics:fetch (24 h rule, one snapshot per day, 7-day window)
  instagram/comments.ts  comments:fetch + reply / hide
  cleanup/expired.ts     cleanup:expired (day 7)
  report/daily.ts        report:data / report:daily → daily_reports + local .md
scripts/
  run-cycle.sh           one scheduled run: claude -p → skill → reap → alerts (log in projects/.runs/)
  schedule.sh            install | uninstall | status | run-now | check (launchd)
  launchd/*.plist        com.ima.hourly (:05 every hour), com.ima.daily (08:30)
  fixtures/              skeleton topic
projects/<slug>/         work files, videos, reports (git-ignored)
supabase/                migrations + seed
docs/                    SRS, modules, stack, schema, DFD, diagrams, test cases
```

## Lessons from Phase 0 (already baked into the code)

- A HyperFrames `<audio>` **must have an `id`** or it renders silent — the validator now checks it.
- Fonts need an `@font-face` (local or bundled) or lint fails the strict render.
- GSAP is copied into `<work>/vendor/` — compositions must never load anything from the network.
- The 3 s preview file has to be removed before the full render (two root compositions fail lint).
- `hyperframes render … --strict` fails on lint *errors* only; the "dense track" and
  "nested structure" warnings are expected for a single-file Reel.
