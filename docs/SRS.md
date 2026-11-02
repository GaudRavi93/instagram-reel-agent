# SRS — Instagram Marketing Agent

Version 0.6 · 2026-10-30 · Owner: Dhaval · Stack: Next.js + Supabase (see [TECH_STACK.md](./TECH_STACK.md), [DFD.md](./DFD.md), [SCHEMA.md](./SCHEMA.md), [MODULES.md](./MODULES.md); test cases: `testing/IMA_TestCases_BY_FEATURE.xlsx`)
Source of truth for screens: the Design canvas **"Instagram Marketing Agent — Dashboard"** (21 artboards). This document follows it.

## 1. What we are building
An AI agent that turns a list of topics into published Instagram Reels, with as little manual work as the operator chooses.

**The loop:** Operator adds topics in a dashboard → every hour Claude writes scripts → scripts are approved (manually or automatically) → Reels are rendered with narration, subtitles and the chosen theme → Reels are saved, and if auto-upload is on, published at the topic's publish time → every day analytics are pulled, stored and reported; videos are deleted 7 days after posting.

**In scope (v1):** multi-project dashboard, AI script writer, approval modes, Reel themes, knowledge base + media collection, automated Reel creation, hourly automation, Instagram publishing/scheduling/comments, daily analytics with stored snapshots.
**Out of scope (v1):** multiple users, stories/carousels, ads, DMs, other platforms.

## 2. Who uses it
| Actor | Role |
|---|---|
| **Operator** (Dhaval) | Creates projects, adds topics, answers Claude's questions, approves scripts/reels, reads reports — all in the dashboard. |
| **Agent** (launchd job → Claude Code CLI) | Runs the hourly and daily cycles on the Mac without supervision. |
| **Instagram** | Receives Reels, returns insights and comments. |

## 3. Key terms
- **Project** — one brand / Instagram account with its own rules, knowledge, topic queue and settings.
- **Project rules** — a CLAUDE.md-style text (≤ 20,000 chars) applied to every script and Reel of the project.
- **Instructions for Claude** — three short texts (≤ 2,000 chars each): *Common*, *Topic & script draft*, *Video generation*. Script drafting uses Common + Draft; video generation uses Common + Video.
- **Knowledge base** — files (PDF, DOCX, MD, TXT, CSV, images) Claude reads before writing a script, each with a "use in scripts" switch.
- **Learned from reports** — "what worked" notes added from daily reports, opt-in per project, used with the rules.
- **Reel theme** — a global prompt (shared by all projects) that tells Claude how a Reel should look and move. Written by hand or generated from a reference video. A project has a default theme; a topic may pick another.
- **Collection** — every media file uploaded while adding topics or editing Reels (images, clips, reference videos), per project.
- **Topic** — one idea in a project's queue; the unit of work. May carry a publish time, priority, theme, reference video and media.
- **Script** — hook + scenes (on-screen text, narration, seconds) + caption + hashtags + CTA; scenes can carry discussion comments.
- **Needs discussion** — a topic where Claude has a question for the operator before it can continue.
- **Reel** — the rendered 9:16 MP4. **Post** — a Reel scheduled or published on Instagram.
- **Auto-accept** — scripts approve themselves. **Auto-upload** — rendered Reels publish themselves at the publish time (project default, overridable per topic).

## 4. Rules we must live with
| # | Rule | What we do |
|---|---|---|
| R1 | Instagram's API needs the video at a **public URL**. | Upload the MP4 to Supabase Storage (public bucket) and pass that URL. Local copy kept too. |
| R2 | Instagram's API has **no "post at time X"** for Reels. | Our hourly cycle publishes posts whose `publish_at` has passed. |
| R3 | **25 API posts per 24 h** per account. | Enforced per project. |
| R4 | Reel format: MP4 H.264/AAC, 9:16 (1080×1920), 3 s–15 min. | Fixed render preset; target 20–60 s. |
| R5 | HyperFrames renders on the Mac (headless Chrome + ffmpeg). | The scheduled runs are launchd jobs on this Mac that start Claude Code in the real macOS shell (the Claude Desktop sandbox has no network to Supabase / ElevenLabs / Instagram and no Chrome). |
| R6 | The agent runs unattended. | Every step is re-runnable; a failure marks one topic `failed` and never blocks the rest; an open question marks it `needs_discussion`. External calls (ElevenLabs, Instagram) retry 3× with exponential back-off (2 s · 8 s · 30 s) before failing. |
| R7 | Insights may be missing or delayed for some metrics. | Store `null`, never fail the report. |
| R8 | Videos are kept for **7 days after publishing**, then deleted. | Post record and its stored insights/comments are kept; no fetching after deletion. |
| R9 | Claude cannot "watch" a video directly. | For reference videos the pipeline extracts key frames + an audio transcript with ffmpeg + local Whisper (whisper.cpp); Claude studies those to write the theme prompt or copy pacing. |
| R10 | The Mac may be asleep or off when `publish_at` arrives. | **Grace window:** a due post is still published if it is < 3 h late; later than that it goes back to `rendered` with reason `missed_slot` and waits for the operator (alert sent). |
| R11 | A publish can crash between "container created" and "published". | `ig_container_id` is stored first; a retry **resumes polling that container** and never creates a second one (no duplicate posts). |
| R12 | Nobody is watching the Logs page. | **Alerts** on `failed` / `partial` runs, on a new `needs_discussion` question, on `missed_slot`, and when no run has happened for > 2 h (heartbeat). |
| R13 | The dashboard cannot start the launchd job (it may run on another machine than the browser). | "Run now" writes a `run_requests` row; the next hourly tick picks it up (button reads **"Run at next tick"**). Regenerate / Reject are likewise processed on the next tick and the UI says so. |
| R14 | Free-form compositions fail unpredictably. | Each theme ships a **slot-based HyperFrames template**; Claude fills the slots. A **composition validator** runs before render, and a 3-second preview render runs before the full one. |

## 5. Features and requirements
Priority: **M** must · **S** should · **C** could.

### F1 — Projects, overview & settings
| ID | Requirement | Pri |
|---|---|---|
| 1.1 | Create / edit / pause / archive projects; sidebar project switcher. | M |
| 1.2 | **Overview** page: greeting + last/next run, period filter, KPI tiles (topics in queue, awaiting review, Reels ready, published this week), views/reach chart, Automation panel (scheduler status, auto-accept, auto-upload, default slot, max/day, per-run limits), Instagram status, "Needs your review" list, Upcoming posts, Recent runs. | M |
| 1.3 | **Settings · General** — product content: logo, brand/product name, tagline, website/CTA link, default CTA line, default Reel theme, ElevenLabs voice; Automation: approval mode, auto-upload, default slot, max posts/day; Instagram: connect / reconnect / disconnect, token expiry. | M |
| 1.4 | **Settings · Rules & instructions** — project rules (≤ 20k chars, import/download as CLAUDE.md) and the three instruction tabs (Common, Topic & script draft, Video generation; ≤ 2k each). | M |
| 1.5 | **Settings · Knowledge base** — upload files (PDF, DOCX, MD, TXT, CSV, images ≤ 20 MB), per-file "use in scripts" switch, description; "Learned from reports" list with opt-in and remove. | M |
| 1.6 | **Settings · Collection** — all uploaded media for the project with format / created / sort filters, "used in" topic, storage usage. | S |
| 1.7 | **Settings · Reels** — every rendered Reel with status, duration, stats; shows "video deleted after 7 days" for expired ones. | S |
| 1.8 | Connect an Instagram account per project (OAuth); show username, token expiry, "reconnect" warning. | M |
| 1.9 | **Logs** page: every hourly / daily / manual run with duration, summary, status (Success / Partial / Failed / Skipped), expandable step log; filters by kind and errors; **"Run at next tick"** (writes `run_requests`, R13). | M |
| 1.10 | Empty states for Overview (new signup, setup checklist), Dashboard (no topics) and Report (no data). | S |
| 1.11 | **Alerts** (R12): after every scheduled run, `ima alerts:send` notifies once per failed / partial run, new question, missed slot and runner problem (macOS notification + optional push webhook: ntfy / Slack / Discord); Overview shows a "Needs attention" card and a red banner when the last run is > 2 h old; optional cloud heartbeat task deferred. | M |

### F2 — Topics & AI script writer
| ID | Requirement | Pri |
|---|---|---|
| 2.1 | **Add topic**: title, description (optional), **publish on** (optional; blank = next free slot), priority (Low / Normal / High), Reel theme (project default or another), reference video (link or upload ≤ 100 MB), media to use (images / clips) with a usage mode: *let Claude decide*, *background for every scene*, *full-screen B-roll between scenes*, *last scene only*. | M |
| 2.2 | **Bulk add**: paste a list of titles → rows with publish on, priority, theme, attach media. | M |
| 2.3 | **Dashboard** (kanban): columns by status with counts; card shows title, meta, tag; click opens the matching popup (edit, needs discussion, script review, Reel publish, published Reel). | M |
| 2.4 | `topics:next` orders pending topics by **priority ↓, `publish_at` ↑, `created_at` ↑**; a topic whose `publish_at` is within 3 h jumps the queue. In `manual` mode a `publish_at` closer than 3 h is rejected at add time. From topic + project rules + instructions + knowledge files + learned notes, Claude writes: `title`, `hook` (≤ 12 words), 4–9 `scenes` (on-screen text, narration, seconds), `caption`, `hashtags`, `cta`. A reference video's pacing/structure is copied; words and visuals stay the brand's. | M |
| 2.5 | Output validated: shape, 20–60 s narration, caption ≤ 2,200 chars, ≤ 30 hashtags, hook ≤ 12 words, banned words from `projects.banned_words`; one retry, then `failed` with reason. | M |
| 2.6 | **Needs discussion**: when Claude cannot proceed (ambiguous topic, missing fact), it posts a question on the topic and sets `needs_discussion`; the operator answers in the popup; the next run continues. | M |
| 2.7 | Script review shows hook word count, per-scene table (#, on-screen, narration, sec) with a **comment thread per scene**, caption, hashtags; versions kept; Regenerate with an instruction. | M |

### F3 — Approval
| ID | Requirement | Pri |
|---|---|---|
| 3.1 | `manual`: script waits in `script_ready` with Approve / Edit & approve / Regenerate / Reject. | M |
| 3.2 | `auto`: a valid script is approved immediately. | M |
| 3.3 | Reject sends the topic back to `pending` with the note attached for the next attempt. | S |
| 3.4 | Second checkpoint on the rendered video when auto-upload is off (project or topic level): Publish now / Schedule / Discard. | M |

### F4 — Reel creation
| ID | Requirement | Pri |
|---|---|---|
| 4.1 | Narration per scene via ElevenLabs (with timestamps); cached by text so retries are free. | M |
| 4.2 | Word-timed kinetic subtitles generated from the timestamps (+ `.srt`). | M |
| 4.3 | Claude fills the theme's **slot-based HyperFrames template** (R14) using the theme prompt + Video-generation instructions + script (1080×1920, 30 fps); scene lengths driven by narration; brand logo/colours applied. | M |
| 4.3a | **Composition validator** before render: one `.clip` per scene, `data-start`/`data-duration` match the timeline, total = audio length, no external network assets, fonts bundled. Then a 3 s preview render; full render only if both pass. | M |
| 4.4 | Attached media are placed according to the topic's usage mode (background / B-roll / last scene / Claude decides) alongside the theme's motion graphics. | M |
| 4.5 | Narration + optional ducked background music; loudness normalised. | S |
| 4.6 | Output `projects/<slug>/videos/<topic>.mp4` + cover `.jpg`; uploaded to Supabase Storage; validated with ffprobe. | M |
| 4.7 | Resumable: intermediate files are kept so a retry skips finished steps. | S |

### F5 — Hourly automation
| ID | Requirement | Pri |
|---|---|---|
| 5.1 | Every hour (and when a `run_requests` row is pending): publish due posts → render approved topics → write scripts for pending topics → apply approval mode → log the run with per-step lines → send alerts (R12). | M |
| 5.2 | Limits per project per run (default 3 scripts, 1 render) so a run finishes in < 30 min. | M |
| 5.3 | Separate locks for the hourly and daily runs prevent overlapping runs of the same kind (`Skipped` when held); stale lock (> 2 h) is overridden. The daily task runs at **08:30 IST** so it never collides with the hourly tick. | M |
| 5.4 | Paused projects are skipped. | S |

### F6 — Instagram
| ID | Requirement | Pri |
|---|---|---|
| 6.1 | Publish a Reel (caption + hashtags, share to feed, cover) via create container → poll → publish; `ig_container_id` stored before polling, retry resumes it (R11); store media id + permalink. | M |
| 6.2 | Each topic has a **`publish_at`**. Auto-upload (project default, **overridable per topic**) on → scheduled for `publish_at` as soon as the video exists, else next free default slot (respecting max/day). Off → waits for the operator. | M |
| 6.2a | **Publish now** is always available on a rendered Reel; the operator can change or clear `publish_at`. | M |
| 6.3 | Hourly cycle publishes posts whose `publish_at` has passed and is < 3 h ago; later ones become `rendered` + `missed_slot` and alert the operator (R10). | M |
| 6.4 | Token refresh before expiry; dashboard shows "reconnect needed". | M |
| 6.5 | **Auto-delete:** 7 days after `published_at`, delete the video from Storage and the local folder (per-project "keep local copy"); status → `expired`; insights/comments kept. | M |
| 6.6 | Agent drafts reply suggestions for new comments; sending stays manual **unless the post's comment automation is on** (6.7). | C |
| 6.7 | Per-post comment automation, set in the Publish popup: off / reply publicly with a template / send a DM (private reply) with an optional public note; DM mode can require a follow — non-followers get a "follow first" DM and receive the real DM once they follow and reply. `{username}` placeholder; the account's own comments are never answered; runs hourly for the post's 7-day window. | M |
| 6.7 | `docs/META_SETUP.md`: Meta app + professional account + tester + connect guide; documents the OAuth redirect URI (Meta's examples are https-only — if `http://localhost` is rejected, use an ngrok or Vercel URL). | M |

### F7 — Report & analytics
| ID | Requirement | Pri |
|---|---|---|
| 7.1 | First fetch **24 h after publishing**: views, reach, likes, comments, shares, saves, total interactions, avg & total watch time + latest comments → `post_insights`, `post_comments`. | M |
| 7.2 | Daily refresh while the video exists (≤ 7 days); one snapshot per post per day; nothing after deletion. | M |
| 7.3 | **Report** page: period KPIs with deltas vs previous period, views over each Reel's 7-day window, latest-snapshot table (window day x of 7, status), export CSV. | M |
| 7.4 | Daily report per project (new posts, 24 h views, expired videos, observations) → stored in `daily_reports` (Markdown body) and shown in the dashboard with past days; a local `.md` copy is written to `projects/<slug>/reports/`. | M |
| 7.5 | "Add what worked to brand memory" button on a report → creates a *Learned from reports* note (opt-in). | S |
| 7.6 | Comments shown from the DB; reply / hide are live actions and update the stored row. | S |

### F8 — Reel themes (global)
| ID | Requirement | Pri |
|---|---|---|
| 8.1 | Theme library shared by all projects: name, prompt (≤ 4,000 chars), usage count, edited date; Duplicate / Edit / Delete. Four built-ins: Bold Type, Clean Minimal, Neon Night, Paper Notes. | M |
| 8.2 | New theme from a reference video (upload ≤ 100 MB or link): the agent extracts frames/transcript, Claude writes the prompt; operator edits and saves. | S |
| 8.3 | Project default theme; per-topic override at add/edit time. | M |

## 5A. Dashboard screens (as designed)
| # | Screen | What it contains | Covers |
|---|---|---|---|
| 1 | **Overview** | KPIs, chart, automation panel, Instagram status, needs-your-review list, upcoming posts, recent runs | 1.2 |
| 2 | **Dashboard** (kanban) | Columns by status; Add topic / Bulk add; card popups: edit topic, needs discussion, script review, Reel publish, published Reel | 2.1–2.3, 2.6, 2.7, 3.x, 6.2a |
| 3 | **Report** | Period KPIs, 7-day window chart, latest snapshot table, daily reports, export | 7.3–7.5 |
| 4 | **Logs** | Runs table with expandable step logs, filters, Run at next tick | 1.9, 1.11 |
| 5 | **Project settings · General** | Product content, default theme, voice, automation, Instagram | 1.3, 1.8 |
| 6 | **Project settings · Rules & instructions** | Rules text + 3 instruction tabs | 1.4 |
| 7 | **Project settings · Knowledge base** | Files with "use in scripts"; learned-from-reports notes | 1.5, 7.5 |
| 8 | **Project settings · Collection** | Uploaded media with filters | 1.6 |
| 9 | **Project settings · Reels** | Rendered Reels list | 1.7 |
| 10 | **Reel themes** (global) | Theme cards; New theme (write / from video); Edit popup | 8.x |
| — | Empty states | Overview (setup checklist), Dashboard, Report | 1.10 |

## 6. Data model (Supabase) — 13 tables
Full column list in [SCHEMA.md](./SCHEMA.md); ERD in `diagrams/database-schema.html`.

| Table | Purpose |
|---|---|
| `projects` | One row per brand: product content, rules, instructions (json), automation switches, default theme, voice, Instagram connection |
| `themes` | Global Reel themes: name, prompt, source (written / video), reference media |
| `topics` | One row per Reel: input (title, description, publish_at, priority, theme, reference video, media mode, auto-upload override), status, script + history, video, post, deletion |
| `topic_media` | Which collection files a topic uses, in what role |
| `topic_discussion` | Questions/answers and per-scene comments on a topic (Claude ↔ operator) |
| `media_files` | The Collection: every uploaded image / clip / reference video per project |
| `knowledge_files` | Knowledge base files with extracted text and "use in scripts" |
| `learned_insights` | "What worked" notes from daily reports, opt-in |
| `post_insights` | One snapshot per post per fetch (24 h, then daily ≤ 7 days) |
| `post_comments` | One row per Instagram comment |
| `run_logs` | One row per run with summary and step log |
| `run_requests` | "Run at next tick" requests from the dashboard (R13) |
| `daily_reports` | One Markdown report per project per day (7.4) |

Storage buckets: `reels` (public — MP4 + cover, 7-day life) and `uploads` (private — collection, knowledge, reference videos, logos).
Daily reports live in `daily_reports`; a Markdown copy is written to `projects/<slug>/reports/`.

## 7. Topic lifecycle
```
pending → script_ready → approved → rendering → rendered → scheduled → publishing → published → expired
            (skipped when approval = auto)              (skipped when auto-upload = off until operator acts)
pending ⇄ needs_discussion   Claude asked a question; operator answers; next run continues
scheduled = waiting for publish_at · published = live, insights fetched at 24 h then daily
expired   = 7 days after publishing: video deleted from Storage + local, fetching stops, data kept
scheduled → rendered (reason missed_slot) when publish_at is > 3 h past and the Mac was off
any step → failed (reason stored; "retry" resumes at the failed step) · discard → archived
```
Diagram: [docs/diagrams/topic-lifecycle.html](./diagrams/topic-lifecycle.html).

## 8. Non-functional
- **Speed:** a 45 s Reel renders in ≤ 5 min on Apple silicon; dashboard pages < 500 ms.
- **Reliability:** every status change is one transaction; failures isolated per topic.
- **Security:** Supabase RLS + single-user auth; `uploads` bucket private; IG tokens encrypted; service-role key only on the Mac.
- **Cost:** narration capped ~1,000 chars per Reel; TTS cached; uploads ≤ 100 MB (media) / 20 MB (knowledge).
- **Operability:** alerts per R12; retries per R6; `IMA_NOW` env override lets tests move the clock (24 h fetch, day-7 cleanup) without waiting.
- **Quotas:** Supabase free tier = 1 GB storage / 5 GB egress per month; `reels` bucket limit 200 MB per file; 7-day retention keeps usage inside the tier.
- **Compliance:** official Instagram APIs only; no scraping.

## 9. Done when (v1 acceptance)
1. Create a project (manual approval, auto-upload off), set rules, upload one knowledge file, add 3 topics (one with a reference video and an attached image) → next cycle shows 3 scripts to review; the script for the referenced topic follows the reference's pacing.
2. Ask Claude a question via Reject-with-note; and have one topic land in `needs_discussion`, answer it, and see it continue next run.
3. Approve one → next cycle produces a 1080×1920 MP4 using the chosen theme and the attached image per its usage mode, playable in the dashboard.
4. Switch to auto-accept + auto-upload, add a topic with a publish time → within two cycles it is `scheduled`; at the time it becomes `published` with a permalink.
5. 24 h later the post has a stored insights row and comments; the daily report shows it; "Add what worked" creates a learned note; on day 7 the video is deleted and status becomes `expired`.
6. Killing a render mid-way leaves the topic `failed` with a reason; "retry" finishes it from cached files.
7. Killing a publish after the container is created and retrying produces exactly one Instagram post.
8. With `IMA_NOW` moved 8 days ahead, the daily task fetches insights, deletes the video and marks `expired` in one run.
9. A failed run and a new `needs_discussion` question each produce a notification; the Overview banner appears when the last run is > 2 h old.

**Phase 0 (walking skeleton) exit:** one hard-coded topic → script → ElevenLabs → templated composition → MP4 → published on a test account, driven by the `ima` CLI with no dashboard.

## 10. Decisions so far
- Narration: **ElevenLabs**. Visuals: **theme-driven motion graphics plus optional operator media** (images / clips as background, B-roll or last scene). Videos: **saved locally + Supabase Storage**, **auto-deleted 7 days after posting**. Meta app: **setup guide ships with the code**. Scripts and compositions written by **Claude Code CLI started by launchd** (no API key). Database: **13 tables, 2 buckets**. Each topic carries its own **`publish_at`**, theme, media and auto-upload override. Screens follow the **Design canvas**.
- Build order: **Phase 0 walking skeleton** (CLI-only, end to end) before any dashboard screen. Themes are **slot-based templates** Claude fills, with a validator + preview render before the full render. Missed posts: **3 h grace window**. Publishing is **idempotent** on `ig_container_id`. **Alerts** on failures, questions, missed slots and a 2 h heartbeat. Dashboard "Run now" = **run at next tick** via `run_requests`. Daily reports in **`daily_reports`** (+ local copy). Knowledge text is extracted **in the Next.js upload route**. Transcription: **local Whisper (whisper.cpp)**. Music: **operator files + a small bundled CC0 pack**. Hosting: **local first**; move to Vercel/ngrok only if Instagram OAuth rejects `http://localhost`. IG tokens encrypted **app-side (AES-256-GCM, key in `.env`)**.

## 11. Open questions
- Does Instagram Login accept `http://localhost:3000/api/instagram/callback` as a redirect URI? Verify in the Meta App Dashboard during Phase 0; if not, use ngrok locally or deploy to Vercel.
- Resolved (see §10): music → operator files + CC0 pack; transcription → local Whisper; hosting → local first.
