# Instagram Marketing Agent — project conventions

## Docs
- Requirements: `docs/SRS.md` · Data flow: `docs/DFD.md` · Stack: `docs/TECH_STACK.md` · Build list: `docs/MODULES.md`
- Keep docs in sync when a decision changes; update `docs/MODULES.md` status boxes as modules land.

## Diagrams — always use the `archify` skill
- Every diagram (architecture, workflow, sequence, data flow, ERD, lifecycle, timeline, etc.) is created with the project skill at `.claude/skills/archify/` — never hand-written Mermaid/SVG/PNG.
- Run its CLI as `node .claude/skills/archify/bin/archify.mjs <command>` from the project root.
- Save finished diagram HTML under `docs/diagrams/<name>.html` (plus PNG export when a static image is needed). Working folders go in `.archify/` (git-ignored).
- Prefer `quality_profile: "showcase"`; use light theme for docs.

## Stack decisions (do not re-litigate without asking)
- Screens follow the Design canvas "Instagram Marketing Agent — Dashboard" (claude.ai artifact F8nDkftBc97FTi2ZRtQKaZ); it is the source of truth for UI.
- Next.js 15 dashboard + Supabase (Postgres, Auth, Storage, Realtime); 13 tables (see docs/SCHEMA.md); **multi-user since 0011**: projects/themes/media carry `owner_id`, RLS is owner-scoped, `app_admins` see Logs / settings / webhook inbox, sign-in is email+password (sign-up open, e-mail confirmation) with an optional `OPERATOR_EMAILS` allowlist; buckets `reels` (public, 200 MB/file) and `uploads` (private).
- Post insights and comments are fetched 24 h after publishing, then daily, and STORED; videos are auto-deleted 7 days after posting.
- Reel themes are global prompts (4 built-ins); each topic can carry publish_at, priority, theme, reference video, media + usage mode, and an auto-upload override.
- Scheduling runs on this Mac through **launchd + Claude Code CLI** (`scripts/schedule.sh install` → `scripts/run-cycle.sh` → `claude -p` runs the agent-cycle skill and daily analytics at 08:30 IST, separate locks). *G1b:* the cycle job ticks every 5 min and `ima run:due` decides whether to start a cycle: the operator picks the interval on the Logs page ("Run every" 5–60 min, `app_settings.cycle_interval_min`, default 60), and a queued "Run now" or a scheduled Reel whose `publish_at` has passed always runs on the next tick. *G1c:* `ima watch` (launchd `com.ima.watcher`, KeepAlive) listens to Realtime and kickstarts the cycle job the moment a topic is added / approved / due to publish or "Run now" is pressed, so the tick is only the fallback — no Edge Functions, no API key. *Changed in Phase 4:* Claude Desktop scheduled tasks were the original plan, but the Desktop sandbox on this account cannot reach Supabase / ElevenLabs / Instagram and has no Chrome or whisper, so the pipeline must run in the real macOS shell. Dashboard "Run now" = "run at next tick" via `run_requests`. An optional cloud scheduled task may only *read* `run_logs` for the 2 h heartbeat alert.
- Build order starts with Phase 0 (walking skeleton: one topic → Reel → published, CLI only) before any dashboard screen.
- Publishing: 3 h grace window for missed `publish_at` (else `missed_slot` + alert); retries resume the stored `ig_container_id` — never a second container.
- Daily reports are rows in `daily_reports` (local .md is a copy). Knowledge text is extracted in the Next.js upload route, not by the agent.
- Comment automation (E8) is **per post**, set in the Publish / Published popup (`topics.comment_automation`): off / public reply / DM (private reply to the comment) with optional public note and an optional follow gate (non-followers get a follow-first DM; a reply without following gets one reminder DM from the operator's template, blank = silent; the real DM follows once `is_user_follow_business` is true and they replied). Hourly step 2c, `ima comments:auto-reply`, plus the **E9 webhook** fast path (`/api/instagram/webhook` stores Meta `comments` / `messages` deliveries in `webhook_events` and spawns `ima webhook:handle`; the hourly poll remains the safety net, and comments are claimed atomically so both paths never double-answer); only the operator's templates are sent, never Claude-written text. DM mode needs the Meta messaging permission.
- Alerts on failed/partial runs, new questions, missed slots and no-run-in-2 h are a v1 must. `ima alerts:send` (run by the runner after every cycle) sends each once via macOS notification + optional `ALERT_WEBHOOK_URL` (ntfy / Slack / Discord); the Overview "Needs attention" card shows the same items.
- Live site capture (C16): `agent/capture/site.ts` signs in to the project's own app (Settings → Live site capture, password encrypted with `IG_TOKEN_KEY`; `.env` SITE_* only as fallback; Playwright, cached session) and attaches fresh screenshots + clips to a topic right before `reel:produce-db`; `capture: /a, /b` in a topic description picks the pages. The password is write-only in the UI and never returned to the browser.
- Narration: ElevenLabs. Visuals: each theme is a slot-based HyperFrames template that Claude fills from the theme prompt (validator + 3 s preview before full render), plus operator media (background / B-roll / last scene). Videos saved locally + Supabase Storage.
- Instagram auth supports two login paths, auto-detected from `.env` (Facebook Login for Page-linked accounts via `FB_APP_ID/FB_APP_SECRET/FB_PAGE_ID`, or Instagram Login via `IG_APP_ID/IG_APP_SECRET`); `agent/instagram/auth.ts` and `lib/instagram.ts` must stay in sync. Tokens live encrypted on `projects` (dashboard Connect or `ima ig:connect`); `.env` IG_USER_ID/IG_ACCESS_TOKEN is only a CLI fallback.
- Reference-video transcription: local Whisper (whisper.cpp). IG tokens: app-side AES-256-GCM (`IG_TOKEN_KEY`), not pgsodium. Music: operator files + bundled CC0 pack. Hosting: local first.
- Tests use the `IMA_NOW` clock override for 24 h / 7-day flows; render smoke test lands in Phase 3, publish dry-run in Phase 5 (not at the end).

## Archify on this Mac — known quirks
- The mounted project folder does not support hard links, so `archify finalize` fails at "receipt-publication" when run directly against it. Run finalize in a scratch copy under `$HOME` (copy `.claude/skills/archify` + the candidate there), then copy the resulting HTML into `docs/diagrams/`.
- The Mac-side VM has no Chrome, so the `browser-check` gate is skipped there; run it in the cloud container (Chromium at the Playwright path, `ARCHIFY_CHROME=...`) and keep the receipt next to the candidate in `.archify/`.
- Export a PNG next to each HTML (`docs/diagrams/<name>.png`) from `visual-check` for use in Markdown docs.

## Phase 0 lessons (agent/ — keep these when writing compositions)
- `npm run skeleton:mock` renders the fixture Reel end to end without keys; `npm test` runs the unit tests; `npm run doctor` checks tools/env.
- A HyperFrames `<audio>` must have an `id` or it renders silent; every timed element gets an id (`scene-n`, `cap-n`, `narration-n`).
- Compositions load nothing from the network: GSAP is copied to `<work>/vendor/gsap.min.js`; fonts use `@font-face` with `local()` or bundled files.
- The composition validator (`agent/compose/validate.ts`) runs before any render; `hyperframes render --strict` must show 0 lint errors (dense-track / nested-structure warnings are expected).
- If HyperFrames cannot download chrome-headless-shell, set `HYPERFRAMES_BROWSER_PATH` to an installed Chrome.
- The pipeline is resumable: TTS is cached by text hash in `projects/<slug>/work/<topic>/audio/`.
