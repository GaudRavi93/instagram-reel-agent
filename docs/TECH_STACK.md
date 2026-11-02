# Tech Stack — Instagram Marketing Agent

Version 0.4 · 2026-10-28 · Stack: **Next.js + Supabase** · screens per the Design canvas · build list in [MODULES.md](./MODULES.md)

## The one-paragraph version
Diagram: [docs/diagrams/system-overview.html](./diagrams/system-overview.html) (PNG: `diagrams/system-overview.png`).

A **Next.js** dashboard (runs locally or on Vercel) stores everything in **Supabase** (Postgres + Storage). An hourly **launchd job** on the Mac starts **Claude Code** headless (`claude -p`), which reads pending topics from Supabase, Claude writes the scripts, and a small set of **Node scripts** in the same repo turn approved scripts into Reels with **ElevenLabs** (voice) + **HyperFrames** (video), save the MP4 locally, upload it to Supabase Storage, and publish it through the **Instagram API**. A daily task pulls insights into Supabase and writes a report.

## Stack

| Layer | Choice | Why |
|---|---|---|
| Dashboard | **Next.js 15** (App Router, TypeScript), **Tailwind + shadcn/ui**, **Recharts** | One framework for UI + API routes; easy to run locally or deploy to Vercel. |
| Database | **Supabase Postgres** | Hosted, free tier, typed client, Row Level Security, realtime updates to the dashboard. |
| File storage | **Supabase Storage** (bucket `reels`) | Public URL per video → required by Instagram's `video_url`. Local copy kept in `projects/<slug>/videos/`. |
| Auth | **Supabase Auth** (email login, single user) | Protects the dashboard if deployed. |
| Realtime | **Supabase Realtime** | Topic board updates live while a cycle runs. |
| Agent runtime | **Node.js 22 + TypeScript** scripts in `agent/` | Same repo; runs on the Mac where HyperFrames renders. |
| Script + composition writing | **Claude Code CLI** (started by launchd, guided by repo skills) | No API key; uses project rules, instructions, knowledge files and the Reel theme prompt; script validated with **Zod**. |
| Scheduler | **launchd + Claude Code CLI** (`scripts/schedule.sh`, hourly :05 + daily 08:30) | Runs in the real macOS shell with network, Chrome, ffmpeg, whisper. Claude Desktop scheduled tasks were the first choice but their sandbox cannot reach Supabase/ElevenLabs/Instagram on this account. |
| Voice | **ElevenLabs** TTS with timestamps | High quality; timestamps give word-level subtitles for free. |
| Video | **HyperFrames** + GSAP + **ffmpeg** | Each theme is a **slot-based HyperFrames template**; Claude fills the slots from the theme prompt + script; a validator and a 3 s preview render run before the full frame-exact render to MP4 (1080×1920, 30 fps); operator media placed as background / B-roll / last scene. |
| Reference videos | **ffmpeg** key frames + **local Whisper (whisper.cpp)** speech-to-text | Free, fast on Apple silicon; lets Claude "study" a video to write a theme prompt or copy pacing. |
| Knowledge files | `pdf-parse`, `mammoth` (DOCX), plain readers — **in the Next.js upload route** | Text extracted at upload time (works wherever the dashboard runs) so Claude can read it when writing scripts. |
| Instagram | **Instagram API with Instagram Login** (`graph.instagram.com`) | Reels publish, comments, insights; no Facebook Page needed. |
| Secrets | `.env.local` (Next.js) and `agent/.env` | ElevenLabs key, Supabase keys, Meta app id/secret. IG tokens encrypted **app-side (AES-256-GCM, `IG_TOKEN_KEY`)** before insert — not pgsodium (deprecated in Supabase). |
| Alerts | `ima alerts:send` after every run: macOS notification + optional webhook (ntfy / Slack / Discord) + Overview "Needs attention" card and heartbeat banner | Failed / partial runs, new questions and missed slots are pushed; "no run in 2 h" heartbeat shows in the dashboard and can e-mail from the cloud when the Mac is off. |
| Quotas | Supabase free tier: 1 GB storage, 5 GB egress / month | `reels` bucket 200 MB / file; 7-day retention keeps usage inside the tier. |

## Repo layout
```
instagram-marketing-agent/
├── docs/                 SRS.md · DFD.md · TECH_STACK.md · SCHEMA.md · MODULES.md · META_SETUP.md · testing/ · diagrams/
├── app/                  Next.js app (dashboard pages + /api routes)
├── components/           UI components
├── lib/supabase/         client, typed queries, generated types
├── supabase/             migrations/, seed.sql, storage policies
├── agent/                Node scripts used by the scheduled run
├── scripts/              run-cycle.sh (headless Claude Code run), schedule.sh, launchd plists
│   ├── cli.ts            `ima` commands (run:start, topics:next, script:save, reel:produce, post:publish-due, post:publish, analytics:fetch, cleanup:expired, report:daily, run:end)
│   ├── context/ tts/ captions/ compose/ (incl. validate.ts) render/ media/ reference/ instagram/ cleanup/ report/ alerts.ts lib/retry.ts
│   └── themes/<theme>/template.html   slot-based HyperFrames templates for the 4 built-in themes
├── .claude/skills/       agent-cycle · script-writer · reel-composer · daily-analytics · theme-from-video
├── projects/<slug>/      local work files + videos (git-ignored)
└── .env.example
```

## Dashboard screens (Next.js routes)
| Screen | Route |
|---|---|
| Overview | `/p/[slug]` |
| Dashboard (kanban + popups) | `/p/[slug]/dashboard` |
| Report | `/p/[slug]/report` |
| Logs | `/logs` |
| Project settings · General / Rules / Knowledge / Collection / Reels | `/p/[slug]/settings`, `/settings/rules`, `/settings/knowledge`, `/settings/collection`, `/settings/reels` |
| Reel themes (global) | `/themes` |
| Instagram OAuth callback | `/api/instagram/callback` (Meta's docs show https-only examples — verify `http://localhost` in Phase 0; fall back to ngrok / Vercel) |

## Data (Supabase) — 13 tables, 2 buckets
`projects` · `themes` (global Reel themes) · `topics` (one row per Reel, with publish_at, priority, theme, reference video, media mode, auto-upload override) · `topic_media` · `topic_discussion` (Claude ↔ operator questions and per-scene comments) · `media_files` (the Collection) · `knowledge_files` · `learned_insights` · `post_insights` · `post_comments` · `run_logs` · `run_requests` ("run at next tick" from the dashboard) · `daily_reports` (one Markdown report per project per day)
Buckets: `reels` (public: mp4 + cover, deleted 7 days after posting) and `uploads` (private: collection media, knowledge files, reference videos, logos).
Insights and comments are fetched 24 h after publishing and then daily while the video exists, and stored. Daily reports are stored in `daily_reports` (a Markdown copy is also written to `projects/<slug>/reports/`). Full column list: [SCHEMA.md](./SCHEMA.md).

## Key flows in one line each
- **Dashboard → Supabase**: operator sets rules/instructions, uploads knowledge + media, adds topics (publish time, priority, theme, reference video, media), answers Claude's questions, approves scripts, sets auto-accept / auto-upload.
- **Hourly task (Mac)**: `run:start` (lock + consume `run_requests`) → `post:publish-due` for anything whose `publish_at` has passed (< 3 h late; later → `missed_slot` + alert; retries resume a stored container) → `reel:produce` for approved (template → validator → preview → render) → `topics:next` (priority ↓, publish_at ↑) → Claude writes script → `script:save` (auto-approve if enabled) → `run:end` + alerts.
- **Daily task (Mac, 08:30 IST)**: `analytics:fetch` (posts ≥ 24 h old with video present → store insights + comments) → `cleanup:expired` (delete videos published > 7 days ago, status `expired`) → `report:daily` → `daily_reports` row (+ local Markdown copy) shown in the dashboard.

## Environment
```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=        # agent scripts only
ELEVENLABS_API_KEY=
ELEVENLABS_VOICE_ID=
IG_APP_ID=
IG_APP_SECRET=
IG_REDIRECT_URI=http://localhost:3000/api/instagram/callback   # verify in Phase 0; ngrok/Vercel URL if https is required
IG_TOKEN_KEY=                     # 32-byte base64 key for AES-256-GCM token encryption (agent + dashboard)
WHISPER_MODEL=                    # path to a whisper.cpp model, e.g. ggml-base.en.bin
IMA_NOW=                          # tests only: ISO time that overrides "now" in agent steps
```

## Build phases
0. **Walking skeleton** — one topic → script → ElevenLabs → templated composition → MP4 → published on a test account, CLI only (de-risks HyperFrames templating and Instagram OAuth/publishing first)
1. Next.js + Supabase setup, 13 tables + theme seed, uploads with knowledge extraction, run lock, Dashboard + Settings (General, Rules) + Logs
2. Script writer skill with rules/knowledge context, validator, retry helper, needs-discussion, script review, Knowledge base
3. Reel production (ElevenLabs → captions → template fill → validator → preview → render → ffmpeg) + themes + Collection + Reels list + render smoke test
4. Hourly launchd job (Claude Code CLI) + alerts + Overview (with heartbeat banner)
5. Instagram connect + publish/schedule (idempotent, grace window) + `META_SETUP.md` + dry-run test
6. Daily analytics (08:30) + stored snapshots + cleanup + Report (from `daily_reports`) + learned notes + clock-override test
7. Unit tests + README
