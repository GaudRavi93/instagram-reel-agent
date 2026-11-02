# Database Schema — Instagram Marketing Agent

Version 0.4 · 2026-10-28 · Supabase Postgres · aligned to the Design canvas
SQL: [`supabase/migrations/0001_init.sql`](../supabase/migrations/0001_init.sql) + [`0002_ops.sql`](../supabase/migrations/0002_ops.sql) (run_requests, daily_reports, banned_words, bucket limit) · Seed: [`supabase/seed.sql`](../supabase/seed.sql) (4 built-in themes + demo project)
ERD: [docs/diagrams/database-schema.html](./diagrams/database-schema.html) (PNG: `diagrams/database-schema.png`)

**13 tables · 2 storage buckets · 2 views.** Tested on Postgres 16.

## How the tables relate
```
themes (global) ◄── projects.default_theme_id
                ◄── topics.theme_id
projects 1 ──< topics 1 ──< topic_discussion     (questions + per-scene comments)
         1 ──< media_files 1 ──< topic_media >── 1 topics   (which files a topic uses)
         1 ──< knowledge_files                   topics.reference_media_id ──► media_files
         1 ──< learned_insights                  themes.reference_media_id ──► media_files
topics   1 ──< post_insights
         1 ──< post_comments
run_logs (standalone) · run_requests (standalone) · projects 1 ──< daily_reports
```

## Brand setup

### 1. `projects` — one row per brand / Instagram account
| Settings screen | Columns |
|---|---|
| General · product content | `name`, `tagline`, `website_url`, `default_cta`, `logo_path`, `visual_identity` (json: colours, font), `default_theme_id`, `voice_id` (ElevenLabs), `music` |
| General · automation | `approval_mode` (manual/auto), `auto_upload`, `posting_times` (json HH:MM list), `timezone`, `max_posts_per_day`, `scripts_per_run`, `renders_per_run`, `keep_local_video` |
| General · Live site capture (C16, 0012) | `site_url`, `site_login_path`, `site_pages` (text[]), `site_viewport`, `site_clip_seconds`, `site_auto_capture`, `site_email`, `site_password_ciphertext` (app-encrypted, never sent to the browser) |
| General · Instagram | `ig_user_id`, `ig_username`, `ig_token_ciphertext` (encrypted by the app), `ig_token_expires_at`, `ig_connected_at` |
| Rules & instructions | `rules` (≤ 20,000 chars, CLAUDE.md-style), `instructions` (json `{common, draft, video}`, ≤ 2,000 each), `learned_enabled`, `banned_words` (text[] — checked by the script validator) |
| Identity | `id`, `slug` (folder name), `status` (active/paused/archived), `language`, `created_at`, `updated_at` |

### 2. `themes` — global Reel themes (shared by all projects)
`id`, `name` (unique), `prompt` (≤ 4,000 chars: how the Reel looks and moves), `source` (written / video), `reference_media_id` (the video it was generated from), `is_builtin`, timestamps.
Seeded: **Bold Type, Clean Minimal, Neon Night, Paper Notes.**

### 3. `knowledge_files` — Settings · Knowledge base
`project_id`, `name`, `kind` (pdf/docx/md/txt/csv/image), `storage_path` (bucket `uploads`), `size_bytes`, `description`, **`use_in_scripts`**, **`extracted_text`** (filled by the agent so Claude can read it), `created_at`.

### 4. `learned_insights` — "Learned from reports"
`project_id`, `text`, `source_report_date`, `enabled`, `created_at`. Created by the "Add what worked" button on a daily report; used only when `projects.learned_enabled` is on.

## Topic pipeline

### 5. `topics` — one row per Reel, whole pipeline
| Group | Columns | Set by |
|---|---|---|
| Operator input | `title`, `description`, `priority` (low/normal/high), **`publish_at`**, `theme_id` (null = project default), `reference_media_id` (reference video), `media_usage` (auto / background / broll / last_scene), `auto_upload` (null = project setting) | Add / Bulk add / Edit popups |
| State | `status`, `status_reason` (e.g. `missed_slot` when `publish_at` was > 3 h past and the Mac was off) | Every step |
| Script | `script` (json: title, hook, scenes[{on_screen, narration, seconds, style}], caption, hashtags[], cta), `script_version`, `script_history`, `approved_at`, `approved_by` | Claude + approval |
| Reel | `composition_path`, `video_local_path`, `video_storage_path`, `video_url` (public), `cover_url`, `duration_s`, `rendered_at` | Reel pipeline |
| Post | `caption_final`, `ig_container_id` (stored **before** polling — a retry resumes it, never creates a second container), `ig_media_id` (unique), `permalink`, `published_at`, **`video_deleted_at`** | Publisher, cleanup |

`status`: `pending`, `needs_discussion`, `script_ready`, `approved`, `rendering`, `rendered`, `scheduled`, `publishing`, `published`, `expired`, `failed`, `archived`.

`comment_automation` (json, E8: `{enabled, mode: reply|dm, reply_text, dm_text, dm_public_reply, require_follow, follow_text}`, `{}` = off — set in the Publish popup).

### 6. `topic_media` — which Collection files a topic uses
`topic_id` + `media_id` (composite key), `position`. The *how* (background / B-roll / last scene / auto) is `topics.media_usage`.

### 7. `topic_discussion` — Claude ↔ operator thread
`topic_id`, `author` (claude / operator), `scene_index` (null = topic-level question; n = comment on scene n in Script review), `text`, `resolved`, `created_at`.
An unresolved Claude message puts the topic in `needs_discussion`; the operator's reply resolves it and the next run continues.

### 8. `media_files` — the Collection
`project_id` (null for global theme reference videos), `kind` (image / clip / reference_video / logo), `name`, `storage_path` (bucket `uploads`) or `source_url` (linked video), `mime_type`, `size_bytes`, `duration_s`, `width`, `height`, `created_at`.

## Post data (7-day life of each video)

### 9. `post_insights` — one snapshot per post per fetch
`topic_id`, `captured_at`, `views`, `reach`, `likes`, `comments`, `shares`, `saves`, `total_interactions`, `avg_watch_time_s`, `total_watch_time_s`, `raw`.
First row 24 h after `published_at`, then daily until `video_deleted_at` is set.

### 10. `post_comments` — one row per Instagram comment
Automation columns (E8): `ig_user_id`, `auto_action` (reply / dm / follow_gate / skipped / failed), `auto_at`, `dm_status` (sent / follow_pending / follow_reminded / failed), `dm_igsid` (messaging-scoped id once a conversation exists), `auto_error`.
`topic_id`, `ig_comment_id` (unique), `username`, `text`, `commented_at`, `hidden`, `replied`, `suggested_reply`, `reply_text`, `fetched_at`.

## Operations

### 11. `run_logs` — one row per agent run
`kind` (hourly / daily / manual), `status` (running / success / partial / failed / skipped), `started_at`, `ended_at`, `summary` (json counts), **`log_text`** (the step lines shown in the Logs page), `error`. Locks are per `kind`, so the 08:30 daily run never blocks the hourly one.

### 12. `run_requests` — "Run at next tick" from the dashboard
`id`, `kind` (hourly / daily), `project_id` (null = all), `requested_at`, `consumed_by_run_id` (→ `run_logs`), `consumed_at`. The dashboard cannot start a Claude Desktop task; the next scheduled run consumes any open request and links it to its `run_logs` row.

### 13. `daily_reports` — one report per project per day
`project_id`, `report_date` (unique with project), `body_md` (the Markdown report), `summary` (json: new posts, 24 h views, expired, what-worked candidates), `created_at`. Written by the daily task; a `.md` copy is also saved to `projects/<slug>/reports/`. The Report page reads this table, so the dashboard works even when it is not running on the Mac.

### 14. `webhook_events` — Meta webhook inbox (E9)
`id`, `received_at`, `object` (instagram), `field` (comments / messages), `entry_id` (Instagram user id), `payload` (json, the delivery as sent), `processed_at`, `result` (short outcome). Written by `/api/instagram/webhook` with the service key; read-only for operators (RLS). Rows with `processed_at` null are picked up by `ima webhook:handle --pending`.

### 15. `app_settings` — app-wide key/value (G1b)
`key` (pk), `value` (json), `updated_at`. Today one key: `cycle_interval_min` (5 / 10 / 15 / 30 / 60) set on the Logs page and read by `ima run:due` on every 5-minute launchd tick. Operators can read and write (RLS).

### Multi-user (0011)
`projects.owner_id`, `themes.owner_id` (null = built-in, shared) and `media_files.owner_id` reference `auth.users`; `app_admins(email)` lists admins. Helper functions `is_admin()`, `owns_project(uuid)`, `owns_topic(uuid)` (security definer) back the policies: users see and edit only their own projects and everything under them; built-in themes are shared; `run_logs`, `app_settings` and `webhook_events` are admin-only; `run_requests` may be queued for a project you own; the view `run_log_status` (id, kind, status, started_at, ended_at) is readable by everyone so the board can show "cycle running". `v_topic_board` / `v_post_latest_insights` are `security_invoker` views. Storage: a user may only touch `uploads/<own slug>/…`, `uploads/themes/…` and `reels/<own slug>/…`. The first user that signed up owns the pre-existing rows and is the first admin; add more with `insert into app_admins (email) values ('…')`.

## Views
| View | What it gives |
|---|---|
| `v_post_latest_insights` | Newest snapshot per topic |
| `v_topic_board` | Topic + project slug + **effective** theme and auto-upload (topic override or project default) + open question count + media count + latest numbers — the Dashboard and Overview read this |

## Storage buckets
| Bucket | Public | Holds | Limit |
|---|---|---|---|
| `reels` | yes | `<slug>/<topic id>.mp4` + `.jpg` — deleted on day 7 | 200 MB / file, MP4/JPEG/PNG (free tier: 1 GB storage, 5 GB egress / month) |
| `uploads` | no | `<slug>/collection/…`, `<slug>/knowledge/…`, `<slug>/brand/logo`, `themes/<id>/reference` | 100 MB / file |

## Security & realtime
- RLS on every table; any signed-in user (the single operator) has full access; agent scripts use the service-role key.
- Instagram tokens are encrypted by the app before insert (AES-256-GCM, `IG_TOKEN_KEY` in `.env`); no pgsodium / Vault.
- `topics`, `topic_discussion`, `run_logs`, `run_requests`, `themes`, `post_comments` (0009) and `post_insights` (0010) are in the Realtime publication → live board, live questions, live run status, live comment tags. Browser subscriptions go through `subscribeLive()` so the user's JWT is on the socket (RLS applies to Realtime).

## Enums
| Enum | Values |
|---|---|
| `project_status` | active, paused, archived |
| `approval_mode` | manual, auto |
| `topic_status` | pending, needs_discussion, script_ready, approved, rendering, rendered, scheduled, publishing, published, expired, failed, archived |
| `topic_priority` | low, normal, high |
| `approved_by` | operator, auto |
| `media_kind` | image, clip, reference_video, logo |
| `media_usage` | auto, background, broll, last_scene |
| `knowledge_kind` | pdf, docx, md, txt, csv, image |
| `theme_source` | written, video |
| `discussion_author` | claude, operator |
| `run_kind` | hourly, daily, manual |
| `request_kind` | hourly, daily |
| `run_status` | running, success, partial, failed, skipped |
