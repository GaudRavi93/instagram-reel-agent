# Modules to Implement — Instagram Marketing Agent

Version 0.4 · 2026-10-28 · Aligned to the Design canvas (21 artboards). Phase 0 code landed in `agent/` (see README). Test cases: `testing/IMA_TestCases_BY_FEATURE.xlsx`. See [SRS.md](./SRS.md), [TECH_STACK.md](./TECH_STACK.md), [SCHEMA.md](./SCHEMA.md).

Status key: ⬜ not started · 🟨 in progress · ✅ done

---

## 0. Walking skeleton (Phase 0) — prove the engine before any screen

| # | Module | Location | What it does | Depends on | Status |
|---|---|---|---|---|---|
| S1 | End-to-end spike | `agent/` (CLI only) | One hard-coded topic → Claude script → ElevenLabs → templated HyperFrames composition → MP4 → published on a **test** Instagram account. Uses A2, A5, C1 (minimal), C2, C4–C9, D1 (one theme), E1, E2. Exit: a real Reel on the test account + answers to "does Claude reliably fill the template?" and "does OAuth accept `http://localhost`?" | A2, A5 | ✅ template filling proven (Phase 3); real narration verified; Instagram path via Phase 5 connect |

## A. Foundation (Phase 1)

| # | Module | Location | What it does | Status |
|---|---|---|---|---|
| A1 | Next.js app shell | `app/` | Sidebar (project switcher, Overview, Dashboard, Report, Logs, Project settings, Reel themes), header, auth guard, Tailwind + shadcn/ui | ✅ |
| A2 | Supabase schema | `supabase/migrations/` | 13 tables, enums, views, RLS; buckets `reels` (public, 200 MB/file) + `uploads` (private); **seed the 4 built-in themes** here (needed by B2a) | ✅ SQL 0001 + 0002 + 0003 |
| A3 | Supabase client + types | `lib/supabase/` | Browser client, server client, generated TS types | ✅ hand-written types in `lib/supabase/types.ts` (regenerate with `supabase gen types` later) |
| A4 | Auth | `app/(auth)/` | Single-user email login | ✅ email + password, middleware guard |
| A5 | Env & config | `.env.example`, `lib/config.ts`, `agent/config.ts` | All keys in one place, validated at startup; `IMA_NOW` clock override (tests only); `IG_TOKEN_KEY` for app-side token encryption | ✅ `agent/config.ts` (dashboard side later) |
| A6 | Uploads + knowledge extraction | `app/api/uploads/`, `lib/storage.ts`, `lib/knowledge/extract.ts` | Signed uploads to `uploads` bucket; `media_files` / `knowledge_files` rows; size/type limits; **extracts text** (PDF / DOCX / MD / TXT / CSV / image) into `knowledge_files.extracted_text` at upload time (was C13) | ✅ collection + knowledge upload; text extraction in `app/api/knowledge/extract` |

## B. Dashboard screens (Phase 1–2, 5–6)

| # | Screen / popup | Route | What it does | Depends on | Status |
|---|---|---|---|---|---|
| B1 | Overview | `/p/[slug]` | KPIs, views/reach chart, Automation panel, Instagram status, Needs-your-review, Upcoming posts, Recent runs; **red banner when last run > 2 h old**; empty state with setup checklist | A2, B4, G3 | ✅ KPIs, checklist, review list, upcoming, automation (scheduler + next tick + queued), **Needs attention** card, views chart (last 7 days), recent runs |
| B2 | Dashboard (kanban) | `/p/[slug]/dashboard` | Columns by status, counts, cards, realtime; empty state | A2 | ✅ realtime |
| B2a | Add topic popup | modal | Title, description, publish on (rejects < 3 h ahead in manual mode), priority, theme (from seeded themes), reference video (link/upload), media + usage mode | A6, A2 (theme seed) | ✅ reference-video upload in Phase 3; link works |
| B2b | Bulk add popup | modal | Paste titles → rows (publish on, priority, theme, media) | A6 | ✅ |
| B2c | Edit topic popup | modal | Same fields + status / next step / delete | B2 | ✅ + Retry / Archive for failed topics |
| B2d | Needs discussion popup | modal | Claude's question thread; operator reply resumes the topic | B2, C12 | ✅ |
| B2e | Script review popup | modal | Hook count, scene table (on-screen, narration, sec) with per-scene comments, caption, hashtags; Approve / Edit & approve / Regenerate / Reject (Regenerate / Reject show "queued for next run") | B2, C2 | ✅ |
| B2f | Reel publish popup | `components/board/publish-reel.tsx` | Video preview; Publish now (starts the run on the Mac) / Schedule / Next free slot / Unschedule / Discard; shows auto-upload, caption, `missed_slot` and failed-attempt reasons | B2, E2, E5 | ✅ |
| C16 | Live site capture | `agent/capture/site.ts`, `ima site:capture`, hook in `agent/produce-db.ts` | Per-project settings (Settings → Live site capture: app URL, login path, pages, viewport, clip length, demo login with the password encrypted by `IG_TOKEN_KEY`; `.env` SITE_* only as fallback; migration 0012). Playwright Chromium on the Mac signs in (cached session incl. IndexedDB), captures each page of `SITE_PAGES` or `capture: /a, /b` from the topic description as a screenshot + a scrolling clip (mobile portrait by default), uploads them to the Collection as `Site: /path (screenshot|clip)` replacing the previous capture of that page, and attaches them to the topic right before `reel:produce-db` renders (auto when the topic has no media; failures are logged, the render continues). `npm run doctor` shows `site_capture` | C7, B7 | ✅ |
| A4b | Multi-user | `supabase/migrations/0011_multi_user.sql`, `lib/data.ts` (`isAdmin`, `listRuns`), sidebar, Logs page, `app/login`, `app/auth/callback`, `app/not-invited`, middleware | Owner-scoped RLS + storage rules, `app_admins`, `run_log_status` view, sign-in / sign-up (email + password), optional `OPERATOR_EMAILS` allowlist; Logs and settings admin-only | A4 | ✅ |
| B3a | Report refresh + live | `refreshInsightsNow` in `lib/actions.ts`, `components/report/report-view.tsx` | **Refresh now** fetches live insights for every Reel in its 7-day window (no 24 h wait) and stores them as today's snapshot; the page subscribes to `post_insights` (migration 0010) so new snapshots from the cycle / daily run / button re-render it without a reload | B3, E3 | ✅ |
| B2f-a | Comment automation card | `components/board/comment-automation.tsx` (in the Publish and Published popups) | Switch, Reply / DM mode, templates, public note, "only DM followers" + follow-first text; saved per post independently of scheduling; status tags per comment (Auto-replied / DM sent / Asked to follow / failed) | E8 | ✅ |
| B2g | Published Reel popup | `components/board/published-reel.tsx` (+ `fetchLiveInstagram` action: live insights + comments from the Graph API on every open, comments upserted; stored snapshots remain the history) | Permalink, latest insights grid, views sparkline over snapshots, comments with live reply / hide / unhide; expired state | B2, E3, E4 | ✅ |
| B3 | Report | `components/report/report-view.tsx` | 7 / 30-day KPIs with deltas vs previous period, daily new-views chart (views / reach / likes / saves), latest-snapshot table (window day x/7), daily reports viewer with "Add to brand memory" + custom note, CSV export; empty state | E3, G4 | ✅ |
| B4 | Logs | `/logs` | Runs table, kind/errors filters, expandable step log, **"Run at next tick"** (inserts a `run_requests` row) | G3 | ✅ "Run at next tick" via `run_requests` |
| B5 | Settings · General | `/p/[slug]/settings` | Logo, name, tagline, website/CTA, default CTA, default theme, voice; approval mode, auto-upload, default slot, max/day; banned words | A2 | ✅ |
| B5a | Settings · Instagram section | `components/settings/general-form.tsx` (InstagramCard) + `app/api/instagram/{login,callback}` | Connect (Meta OAuth dialog, state cookie) / Reconnect / Disconnect, username, token expiry warning, missing-env hint, CLI fallback | E1 | ✅ |
| B6 | Settings · Rules & instructions | `/p/[slug]/settings/rules` | Rules text (import/download CLAUDE.md); tabs Common / Topic & script draft / Video generation | A2 | ✅ |
| B7 | Settings · Knowledge base | `/p/[slug]/settings/knowledge` | File upload, "use in scripts", description; Learned-from-reports list with opt-in / remove | A6 | ✅ |
| B8 | Settings · Collection | `/p/[slug]/settings/collection` | Media grid with format / created / sort filters, used-in, storage usage | A6 | ✅ |
| B8a | Settings · Reels | `/p/[slug]/settings/reels` | Rendered Reels list with status / duration / stats; expired marker | C9 | ✅ |
| B9 | Reel themes (global) | `/themes` | Theme cards (uses, prompt, edited); New theme (write / from video); Edit / Duplicate / Delete popups | A2, C14 | ✅ |

## C. Agent pipeline — Node scripts on the Mac (Phase 2–3)

| # | Module | Location | What it does | Depends on | Status |
|---|---|---|---|---|---|
| C1 | `ima` CLI | `agent/cli.ts` | `topics:next` (priority ↓, publish_at ↑, created_at ↑; near-deadline first), `topic:ask` (needs_discussion), `script:save`, `script:approve`, `reel:produce`, `post:publish-due` (3 h grace), `post:publish`, `analytics:fetch`, `cleanup:expired`, `report:daily`, `theme:analyze`, `run:start` (also consumes `run_requests`), `run:end` — JSON in/out; honours `IMA_NOW` | A3, A5 | ✅ run:start/log/end, topics:next/approved, script:save/approve, topic:ask/fail, reel:produce-db, + Phase 0 set; post:*, analytics:*, cleanup, report, theme:analyze in Phases 5–6/3 |
| C2 | Script schema + validator | `agent/schemas/script.ts` | Zod schema (hook ≤ 12 words, scenes with seconds, caption ≤ 2,200 chars, ≤ 30 hashtags, cta), 20–60 s narration, banned words from `projects.banned_words`, JSON-schema export | — | ✅ |
| C3 | Context builder | `agent/context/` | Assembles rules + instructions (Common + Draft / Video) + knowledge file text + learned notes + theme prompt for a topic | A2, A6 | ✅ |
| C4 | TTS | `agent/tts/elevenlabs.ts` | Narration per scene with timestamps; cache by text hash; retry 3× with back-off (R6) | A5, C15 | ✅ |
| C5 | Captions | `agent/captions/` | Word groups → `captions.json` + `.srt` | C4 | ✅ |
| C6 | Timeline | `agent/compose/timeline.ts` | Scene start/duration from audio lengths | C4 | ✅ |
| C7 | Composition builder | `agent/compose/` | Claude **fills the theme's slot-based template** (D1) from theme prompt + Video instructions + script + timeline + captions + brand assets; places attached media per usage mode | C3, C5, C6, C11, D1 | ✅ deterministic fill from the theme template; `reel-composer` repairs via `compose:validate` |
| C7a | Composition validator | `agent/compose/validate.ts` | One `.clip` per scene; `data-start`/`data-duration` match the timeline; total = audio length; no external network assets; fonts bundled. Fails fast with a readable reason | C7 | ✅ |
| C8 | Renderer + mix | `agent/render/` | 3 s **preview render** first; then `hyperframes render` → ffmpeg mux (narration, ducked music, loudnorm) → cover frame | C7a | ✅ |
| C9 | Validate + store | `agent/render/finalize.ts` | ffprobe checks, save to `projects/<slug>/videos/`, upload to `reels`, update topic | C8 | ✅ |
| C10 | Storage adapter | `agent/lib/supabase.ts` (`uploadFile`), `agent/cleanup/expired.ts` | Supabase Storage upload / remove behind two functions; swapping to R2 touches only these | A3 | ✅ folded into lib/supabase.ts |
| C11 | Media fetcher | `agent/produce-db.ts` | Downloads a topic's attached media + logo from `uploads` to the work folder before the render | C10 | ✅ folded into produce-db.ts |
| C12 | Discussion handler | `agent/discussion.ts` | Claude posts a question → `needs_discussion`; reads the operator's answer next run | C1 | ✅ topic:ask + answer flow in the dashboard |
| C13 | ~~Knowledge extractor~~ | — | **Merged into A6** (extraction happens in the Next.js upload route, so it works wherever the dashboard runs) | — | — |
| C14 | Reference video analyzer | `agent/reference/analyze.ts` | ffmpeg key frames + audio transcript (**local Whisper / whisper.cpp**) → Claude writes a theme prompt or pacing notes | C1 | ✅ adaptive cut detection, key frames, whisper.cpp transcript; stored on media_files.analysis |
| C15 | Retry helper | `agent/lib/retry.ts` | 3 attempts, back-off 2 s · 8 s · 30 s, honours `Retry-After`; used by TTS, Instagram, Storage | — | ✅ |

## D. Built-in themes (Phase 3)

| # | Module | Location | What it does | Status |
|---|---|---|---|---|
| D1 | Bold Type · Clean Minimal · Neon Night · Paper Notes | `supabase/seed.sql` + `agent/themes/<theme>/template.html` | Seed theme prompts (Phase 1) + a **slot-based HyperFrames template** per theme (scene clip, caption layer, media slots for background / B-roll / last scene, logo bug) that Claude fills rather than writing from scratch | ✅ 4 templates + theme.json palettes; all four render-verified |

## E. Instagram integration (Phase 5–6)

| # | Module | Location | What it does | Depends on | Status |
|---|---|---|---|---|---|
| E1 | OAuth + tokens | `agent/instagram/auth.ts`, `lib/instagram.ts`, `app/api/instagram/` | **Two login paths** (Facebook Login for Page-linked accounts, Instagram Login), login URL, code → long-lived token, Page → IG account resolution, token stored encrypted on `projects` (`IG_TOKEN_KEY`), refresh < 7 days (`ig:refresh`, also inside publish-due), `ig:connect / ig:status / ig:disconnect` | A2, A5 | ✅ |
| E2 | Publisher | `agent/instagram/publish.ts` | Container (video_url, caption, cover) → **store `ig_container_id`** → poll → publish; **idempotent**: a retry resumes the stored container, never creates a second; 25/24 h quota check | E1, C9, C15 | ✅ |
| E3 | Insights fetch + store | `agent/instagram/insights.ts` | `analytics:fetch`: first snapshot at 24 h, then one per local day inside the 7-day window; Reels metrics (views, reach, likes, comments, shares, saved, total_interactions, avg/total watch time); null for missing (R7); runs hourly + daily | E1 | ✅ |
| E4 | Comments fetch + actions | `agent/instagram/comments.ts` + `lib/actions.ts commentAction` | `comments:fetch` upserts `post_comments` daily (window posts); reply / hide / unhide live from the popup | E1 | ✅ |
| E5 | Scheduler logic | `agent/instagram/schedule.ts` (pure) + `publish-due.ts` | After render: topic `publish_at` or next default slot in the project timezone (max/day, 25/24 h quota, already-scheduled posts); honours topic auto-upload override; `post:publish-due` publishes ≤ 3 h late, later → `rendered` + `missed_slot` + alert; `post:schedule` for operator actions | A2, G5 | ✅ |
| E6 | `META_SETUP.md` | `docs/` | Meta app + professional account + roles + connect guide for both login paths; redirect-URI notes; dry-run test; troubleshooting | — | ✅ |
| E8 | Comment automation | `agent/instagram/auto-reply.ts` (+ `auto-reply-rules.ts`, pure) | `comments:auto-reply` (hourly 2c): per-post settings in `topics.comment_automation` → public reply, or private reply (DM) via `/{id}/messages` with optional public note; follow gate via `/conversations` → `is_user_follow_business`, follow-first DM, follow-up DM once they follow; what happened per comment lands on `post_comments.auto_action / dm_status`. Needs `instagram_(business_)manage_messages` | E1, E4 | ✅ |
| E9 | Comment / DM webhooks | `app/api/instagram/webhook/route.ts`, `agent/instagram/webhook.ts`, `webhook_events` table | Meta webhook receiver (`GET` handshake with `IG_WEBHOOK_VERIFY_TOKEN`, `POST` verified with `X-Hub-Signature-256`) stores each delivery and spawns `ima webhook:handle --event <id>`: field `comments` → `autoReplyComments({topic})` for that post within seconds; field `messages` → `handleIncomingMessage(igsid)` sends the real DM to a follow-gated commenter who wrote back and now follows. Comments are claimed atomically (`auto_action = working`) so the webhook path and the hourly poll never answer twice; `webhook:handle --pending` in step 2c catches missed hand-offs. `ima webhook:subscribe --project` subscribes the account / Page. Needs a public HTTPS URL to the dashboard (tunnel or host) | E8 | ✅ |
| E7 | Video cleanup | `agent/cleanup/expired.ts` | `cleanup:expired [--dry-run]`: day 7 → delete mp4 + cover from `reels` and local (unless keep_local_video), status `expired`, `video_deleted_at`; stats kept | C10 | ✅ |

## F. Claude skills (Phase 2, 4, 6)

| # | Module | Location | What it does | Depends on | Status |
|---|---|---|---|---|---|
| F1 | `script-writer` | `.claude/skills/script-writer/SKILL.md` | Topic + context → valid script; when to ask instead (`needs_discussion`); reference-video pacing | C2, C3 | ✅ |
| F2 | `reel-composer` | `.claude/skills/reel-composer/SKILL.md` | Theme prompt + Video instructions + script → HyperFrames composition; media placement rules | C7 | ✅ |
| F3 | `agent-cycle` | `.claude/skills/agent-cycle/SKILL.md` | Hourly checklist: run:start (consume run_requests) → publish-due (grace window) → produce approved → scripts for pending (skip needs_discussion) → run:end → alerts | C1, F1, F2, G5 | ✅ unattended rules + time budget; publish-due step lands in Phase 5 |
| F4 | `daily-analytics` | `.claude/skills/daily-analytics/SKILL.md` | run:start daily → analytics:fetch → comments:fetch → cleanup:expired → report:data → Claude's observations → report:daily → run:end | C1, E3, E7 | ✅ |
| F5 | `theme-from-video` | `.claude/skills/theme-from-video/SKILL.md` | Frames + transcript → theme prompt | C14 | ✅ |

## G. Scheduling & reporting (Phase 4, 6)

| # | Module | Location | What it does | Depends on | Status |
|---|---|---|---|---|---|
| G1b | Cycle interval setting | `agent/lib/cycle-due-rules.ts` (pure), `agent/lib/cycle-due.ts`, `components/logs/cycle-interval.tsx`, `app_settings` table | Logs page → **Run every** 5 / 10 / 15 / 30 / 60 min, stored in `app_settings.cycle_interval_min`. The launchd job now ticks every 5 min (`StartInterval 300`); `scripts/run-cycle.sh` calls `ima run:due` first and exits without starting Claude unless the interval elapsed, "Run now" queued a `run_requests` row, a scheduled Reel's `publish_at` has passed (so publishing is never later than the next 5-min tick), or nothing ran yet (skipped ticks → `projects/.runs/tick.log`). Changing the setting needs no reinstall | G1 | ✅ |
| G1c | Instant trigger (watcher) | `agent/watch.ts` (`ima watch`), `scripts/run-watcher.sh`, `scripts/launchd/com.ima.watcher.plist` (KeepAlive) | Always-on process on the Mac: Supabase Realtime on `run_requests` / `topics` / `run_logs` + a timer at the next `publish_at` + 60 s poll. When a topic is added, approved or due to publish, "Run now" is pressed, or a cycle ends with work left, it queues a `run_requests` row and `launchctl kickstart`s the cycle job (15 s debounce, ≥ 60 s between kicks, never while a cycle runs). The 5-min tick / interval (G1b) remains the fallback | G1b | ✅ |
| G1 | Hourly scheduled task | `scripts/run-cycle.sh` + `scripts/launchd/com.ima.hourly.plist` (launchd, Claude Code CLI) | Every hour at :05 on this Mac, `claude -p` runs the agent-cycle skill headless (55 min limit, reaps crashed runs, then `alerts:send`); `npm run schedule -- install\|status\|run-now\|check` | F3 | ✅ launchd + Claude Code CLI (Desktop sandbox has no network — see CLAUDE.md) |
| G2 | Daily scheduled task | `scripts/launchd/com.ima.daily.plist` | Daily **08:30** local (off the hourly tick), runs the daily-analytics skill | F4 | ✅ |
| G3 | Run lock + run_logs | `agent/run.ts` | **Separate lock per run kind** (hourly / daily), Skipped when held, stale (> 2 h) override, step log lines; consumes `run_requests` | A2 | ✅ |
| G4 | Daily report writer | `agent/report/daily.ts` | `report:data` + `report:daily [--observations]`: new posts, first-24 h table, 7-day window table, expired, computed observations + Claude's, "what worked" candidates → `daily_reports` (upsert per day) + `projects/<slug>/reports/<date>.md` | E3 | ✅ |
| G5 | Alerts | `agent/alerts.ts` (`alerts:send`, `alerts:test`, `run:reap`) + Overview "Needs attention" card + header banner | Once per failed / partial run, new `needs_discussion`, `missed_slot`, runner problem → macOS notification + optional `ALERT_WEBHOOK_URL` (ntfy / Slack / Discord / JSON); state in `projects/.alerts.json` (7 days); heartbeat banner when last run > 2 h old; optional cloud heartbeat task deferred (cloud sandbox cannot read Supabase either) | G3 | ✅ |

## H. Quality (Phase 7)

| # | Module | What it does | Status |
|---|---|---|---|
| H1 | Unit tests | Validator, composition validator, caption grouping, timeline math, slot assignment + grace window, topic ordering, context builder | ✅ 70 tests: + alerts, scheduler/grace/quota, publish-due state machine and auto-schedule on a fake DB, insights/cleanup/report rules, a 7-day Reel lifecycle on the IMA_NOW clock, emphasis parser, redaction |
| H2 | Render smoke test (**Phase 3**) | 5-second fixture script → template → validator → MP4 | ✅ `npm run skeleton:mock` + `agent/__tests__/compose.test.ts` |
| H3 | `--dry-run` publish (**Phase 5**) | `post:publish-due --dry-run` runs the container path without `media_publish`; unit test resumes a container on retry → one post; scheduler/grace/quota tests (`schedule.test.ts`) | ✅ |
| H4 | README | Setup, env, how to run, how to add a brand, Mac power settings (`pmset`) so the hourly task can run | ✅ README (per-phase status + commands) + `docs/SETUP.md` (new-machine guide incl. power settings) + `docs/META_SETUP.md` |
| H5 | Clock override | `IMA_NOW=<iso>` makes every agent step use that time, so 24 h fetch and day-7 cleanup are testable in one run | ✅ `IMA_NOW` in `agent/lib/clock.ts` |

---

## Build order

| Phase | Modules | Outcome |
|---|---|---|
| 0 Walking skeleton | S1 (minimal A2, A5, C1, C2, C4–C9, D1 one theme, E1, E2) | One Reel published end to end from the CLI; template + OAuth risks answered |
| 1 Foundation | A1–A6 (theme seed, knowledge extraction), G3, B2 (+B2a–c), B5, B6, B4 | Dashboard runs; create a brand, set rules, add topics with media; Logs show runs |
| 2 Script loop | C1–C3, C12, C15, F1, B2d, B2e, B7 | Claude writes validated scripts (with knowledge + rules), asks questions, you approve |
| 3 Production | C4–C11 (incl. C7a validator), C14, D1 templates, F2, F5, B9, B8, B8a, **H2** | Approved scripts become themed MP4s with your media; render smoke test green |
| 4 Automation | F3, G1, G5, B1 | Hourly task runs unattended with alerts; Overview shows it + heartbeat banner |
| 5 Instagram | E1, E2, E5, E6, B5a, B2f, **H3** | Connect, publish now / schedule / auto-upload, grace window, dry-run + idempotency test |
| 6 Analytics | E3, E4, E7, F4, G2, G4, B3, B2g, **H5** | Stored insights, comments, 7-day cleanup, daily report in DB, learned notes; clock-override test |
| 7 Hardening | H1, H4 | Unit tests, README |

**Totals:** 1 spike · 6 foundation · 19 screens/popups · 15 pipeline (C13 merged into A6) · 1 themes · 7 Instagram · 5 skills · 5 scheduling/alerts · 5 quality = **64 modules** across 8 phases.
