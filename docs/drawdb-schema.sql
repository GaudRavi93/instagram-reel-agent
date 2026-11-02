-- Instagram Marketing Agent — schema for drawDB (https://www.drawdb.app)
-- Import: drawDB → File → Import from source → PostgreSQL → paste or upload this file.
-- 13 tables · mirrors supabase/migrations/0001_init.sql + 0002_ops.sql (v0.4, 2026-10-28).
-- Simplified for the diagram tool: enums are plain text with the values in a comment,
-- no triggers / RLS / check constraints / partial indexes (those stay in the migrations).

-- ---------------------------------------------------------------
-- 1. themes — GLOBAL Reel themes (shared by all projects)
-- ---------------------------------------------------------------
CREATE TABLE themes (
  id                   uuid PRIMARY KEY,
  name                 text NOT NULL UNIQUE,
  prompt               text NOT NULL,                     -- <= 4000 chars: how the Reel looks and moves
  source               text NOT NULL DEFAULT 'written',   -- enum theme_source: written | video
  reference_media_id   uuid,                              -- FK -> media_files.id (video the theme was generated from)
  is_builtin           boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL,
  updated_at           timestamptz NOT NULL
);

-- ---------------------------------------------------------------
-- 2. projects — one row per brand / Instagram account
-- ---------------------------------------------------------------
CREATE TABLE projects (
  id                   uuid PRIMARY KEY,
  slug                 text NOT NULL UNIQUE,              -- folder name: projects/<slug>/
  name                 text NOT NULL,
  status               text NOT NULL DEFAULT 'active',    -- enum project_status: active | paused | archived
  language             text NOT NULL DEFAULT 'en',
  tagline              text,
  website_url          text,
  default_cta          text,
  logo_path            text,
  visual_identity      jsonb NOT NULL,                    -- {primary_color, secondary_color, font}
  default_theme_id     uuid,                              -- FK -> themes.id
  voice_id             text,                              -- ElevenLabs voice
  music                text,
  rules                text,                              -- <= 20000 chars, CLAUDE.md-style
  instructions         jsonb NOT NULL,                    -- {common, draft, video} <= 2000 chars each
  learned_enabled      boolean NOT NULL DEFAULT false,
  banned_words         text[] NOT NULL,                   -- checked by the script validator (0002)
  approval_mode        text NOT NULL DEFAULT 'manual',    -- enum approval_mode: manual | auto
  auto_upload          boolean NOT NULL DEFAULT false,
  posting_times        jsonb NOT NULL,                    -- ["18:00", ...]
  timezone             text NOT NULL DEFAULT 'Asia/Kolkata',
  max_posts_per_day    integer NOT NULL DEFAULT 1,        -- 1..25
  scripts_per_run      integer NOT NULL DEFAULT 3,
  renders_per_run      integer NOT NULL DEFAULT 1,
  keep_local_video     boolean NOT NULL DEFAULT false,
  ig_user_id           text,
  ig_username          text,
  ig_token_ciphertext  text,                              -- AES-256-GCM, encrypted by the app
  ig_token_expires_at  timestamptz,
  ig_connected_at      timestamptz,
  created_at           timestamptz NOT NULL,
  updated_at           timestamptz NOT NULL,
  FOREIGN KEY (default_theme_id) REFERENCES themes (id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------
-- 3. media_files — the Collection: every uploaded image / clip / reference video
-- ---------------------------------------------------------------
CREATE TABLE media_files (
  id                   uuid PRIMARY KEY,
  project_id           uuid,                              -- FK -> projects.id; NULL = global (theme reference video)
  kind                 text NOT NULL,                     -- enum media_kind: image | clip | reference_video | logo
  name                 text NOT NULL,
  storage_path         text,                              -- uploads/<slug>/collection/<file>
  source_url           text,                              -- linked (not uploaded) reference video
  mime_type            text,
  size_bytes           bigint,
  duration_s           numeric(8,2),
  width                integer,
  height               integer,
  created_at           timestamptz NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE
);

ALTER TABLE themes ADD FOREIGN KEY (reference_media_id) REFERENCES media_files (id) ON DELETE SET NULL;

-- ---------------------------------------------------------------
-- 4. knowledge_files — Settings · Knowledge base
-- ---------------------------------------------------------------
CREATE TABLE knowledge_files (
  id                   uuid PRIMARY KEY,
  project_id           uuid NOT NULL,
  name                 text NOT NULL,
  kind                 text NOT NULL,                     -- enum knowledge_kind: pdf | docx | md | txt | csv | image
  storage_path         text NOT NULL,                     -- uploads/<slug>/knowledge/<file>
  size_bytes           bigint,
  description          text,
  use_in_scripts       boolean NOT NULL DEFAULT true,
  extracted_text       text,                              -- filled by the Next.js upload route
  created_at           timestamptz NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------
-- 5. learned_insights — "what worked", added from daily reports
-- ---------------------------------------------------------------
CREATE TABLE learned_insights (
  id                   uuid PRIMARY KEY,
  project_id           uuid NOT NULL,
  text                 text NOT NULL,
  source_report_date   date,
  enabled              boolean NOT NULL DEFAULT true,
  created_at           timestamptz NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------
-- 6. topics — one row per Reel, whole pipeline
-- ---------------------------------------------------------------
CREATE TABLE topics (
  id                   uuid PRIMARY KEY,
  project_id           uuid NOT NULL,
  title                text NOT NULL,
  description          text,
  priority             text NOT NULL DEFAULT 'normal',    -- enum topic_priority: low | normal | high
  publish_at           timestamptz,                       -- auto-post time once the video exists; NULL = next default slot
  theme_id             uuid,                              -- FK -> themes.id; NULL = project default
  reference_media_id   uuid,                              -- FK -> media_files.id (reference video)
  media_usage          text NOT NULL DEFAULT 'auto',      -- enum media_usage: auto | background | broll | last_scene
  auto_upload          boolean,                           -- per-topic override; NULL = project setting
  status               text NOT NULL DEFAULT 'pending',   -- enum topic_status: pending | needs_discussion | script_ready | approved | rendering | rendered | scheduled | publishing | published | expired | failed | archived
  status_reason        text,                              -- e.g. missed_slot, error text, reject note
  script               jsonb,                             -- {title, hook, scenes[], caption, hashtags[], cta}
  script_version       integer NOT NULL DEFAULT 0,
  script_history       jsonb NOT NULL,
  approved_at          timestamptz,
  approved_by          text,                              -- enum approved_by: operator | auto
  composition_path     text,
  video_local_path     text,
  video_storage_path   text,                              -- reels/<slug>/<id>.mp4
  video_url            text,                              -- public URL given to Instagram
  cover_url            text,
  duration_s           numeric(6,2),
  rendered_at          timestamptz,
  caption_final        text,
  ig_container_id      text,                              -- stored before polling; retry resumes it
  ig_media_id          text UNIQUE,
  permalink            text,
  published_at         timestamptz,
  video_deleted_at     timestamptz,                       -- set on day 7 by cleanup
  created_at           timestamptz NOT NULL,
  updated_at           timestamptz NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE,
  FOREIGN KEY (theme_id) REFERENCES themes (id) ON DELETE SET NULL,
  FOREIGN KEY (reference_media_id) REFERENCES media_files (id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------
-- 7. topic_media — which Collection files a topic uses
-- ---------------------------------------------------------------
CREATE TABLE topic_media (
  topic_id             uuid NOT NULL,
  media_id             uuid NOT NULL,
  position             integer NOT NULL DEFAULT 0,
  PRIMARY KEY (topic_id, media_id),
  FOREIGN KEY (topic_id) REFERENCES topics (id) ON DELETE CASCADE,
  FOREIGN KEY (media_id) REFERENCES media_files (id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------
-- 8. topic_discussion — Claude <-> operator thread (questions + per-scene comments)
-- ---------------------------------------------------------------
CREATE TABLE topic_discussion (
  id                   bigserial PRIMARY KEY,
  topic_id             uuid NOT NULL,
  author               text NOT NULL,                     -- enum discussion_author: claude | operator
  scene_index          integer,                           -- NULL = topic-level question; n = comment on scene n
  text                 text NOT NULL,
  resolved             boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL,
  FOREIGN KEY (topic_id) REFERENCES topics (id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------
-- 9. post_insights — one snapshot per post per fetch (24 h, then daily <= 7 d)
-- ---------------------------------------------------------------
CREATE TABLE post_insights (
  id                   bigserial PRIMARY KEY,
  topic_id             uuid NOT NULL,
  captured_at          timestamptz NOT NULL,
  views                integer,
  reach                integer,
  likes                integer,
  comments             integer,
  shares               integer,
  saves                integer,
  total_interactions   integer,
  avg_watch_time_s     numeric(8,2),
  total_watch_time_s   numeric(12,2),
  raw                  jsonb,
  FOREIGN KEY (topic_id) REFERENCES topics (id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------
-- 10. post_comments — comments fetched daily while the video exists
-- ---------------------------------------------------------------
CREATE TABLE post_comments (
  id                   bigserial PRIMARY KEY,
  topic_id             uuid NOT NULL,
  ig_comment_id        text NOT NULL UNIQUE,
  username             text,
  text                 text,
  commented_at         timestamptz,
  hidden               boolean NOT NULL DEFAULT false,
  replied              boolean NOT NULL DEFAULT false,
  suggested_reply      text,
  reply_text           text,
  fetched_at           timestamptz NOT NULL,
  FOREIGN KEY (topic_id) REFERENCES topics (id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------
-- 11. run_logs — one row per hourly / daily / manual run
-- ---------------------------------------------------------------
CREATE TABLE run_logs (
  id                   bigserial PRIMARY KEY,
  kind                 text NOT NULL,                     -- enum run_kind: hourly | daily | manual
  status               text NOT NULL DEFAULT 'running',   -- enum run_status: running | success | partial | failed | skipped
  started_at           timestamptz NOT NULL,
  ended_at             timestamptz,
  summary              jsonb NOT NULL,                    -- {scripts_written, reels_rendered, posts_published, ...}
  log_text             text,                              -- step lines shown in the Logs page
  error                text
);

-- ---------------------------------------------------------------
-- 12. run_requests — dashboard "Run at next tick" (0002)
-- ---------------------------------------------------------------
CREATE TABLE run_requests (
  id                   bigserial PRIMARY KEY,
  kind                 text NOT NULL DEFAULT 'hourly',    -- enum request_kind: hourly | daily
  project_id           uuid,                              -- NULL = all projects
  requested_at         timestamptz NOT NULL,
  consumed_by_run_id   bigint,                            -- FK -> run_logs.id
  consumed_at          timestamptz,
  FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE,
  FOREIGN KEY (consumed_by_run_id) REFERENCES run_logs (id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------
-- 13. daily_reports — one Markdown report per project per day (0002)
-- ---------------------------------------------------------------
CREATE TABLE daily_reports (
  id                   bigserial PRIMARY KEY,
  project_id           uuid NOT NULL,
  report_date          date NOT NULL,
  body_md              text NOT NULL,
  summary              jsonb NOT NULL,                    -- {new_posts, views_24h, expired, what_worked[]}
  created_at           timestamptz NOT NULL,
  UNIQUE (project_id, report_date),
  FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE
);
