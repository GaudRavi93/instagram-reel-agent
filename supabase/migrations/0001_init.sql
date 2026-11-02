-- Instagram Marketing Agent — initial schema (v0.3, aligned to the Design canvas)
-- Run in the Supabase SQL editor or via `supabase db push`.
-- 11 tables · 2 storage buckets · 2 views (0002_ops.sql adds run_requests + daily_reports → 13 tables)

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------
create type project_status as enum ('active', 'paused', 'archived');
create type approval_mode  as enum ('manual', 'auto');
create type topic_status   as enum (
  'pending',          -- topic added, no script yet
  'needs_discussion', -- Claude asked a question; waiting for the operator
  'script_ready',     -- script written, waiting for approval (manual mode)
  'approved',         -- approved (manual) or auto-accepted
  'rendering',        -- TTS + composition + render in progress
  'rendered',         -- mp4 saved locally + uploaded to Storage
  'scheduled',        -- waiting for publish_at
  'publishing',       -- container created, polling Instagram
  'published',        -- live on Instagram
  'expired',          -- 7 days after publishing: video deleted, data kept
  'failed',           -- a step failed; status_reason explains; retry resumes
  'archived'          -- discarded by operator
);
create type topic_priority as enum ('low', 'normal', 'high');
create type approved_by    as enum ('operator', 'auto');
create type media_kind     as enum ('image', 'clip', 'reference_video', 'logo');
create type media_usage    as enum ('auto', 'background', 'broll', 'last_scene');
create type knowledge_kind as enum ('pdf', 'docx', 'md', 'txt', 'csv', 'image');
create type theme_source   as enum ('written', 'video');
create type discussion_author as enum ('claude', 'operator');
create type run_kind       as enum ('hourly', 'daily', 'manual');
create type run_status     as enum ('running', 'success', 'partial', 'failed', 'skipped');

-- ---------------------------------------------------------------
-- updated_at helper
-- ---------------------------------------------------------------
create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------------
-- 1. themes — GLOBAL Reel themes (shared by all projects)
-- ---------------------------------------------------------------
create table themes (
  id                   uuid primary key default gen_random_uuid(),
  name                 text not null unique,
  prompt               text not null check (char_length(prompt) <= 4000),  -- how the Reel should look and move
  source               theme_source not null default 'written',
  reference_media_id   uuid,                                             -- fk to media_files added below
  is_builtin           boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create trigger themes_updated_at before update on themes
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------
-- 2. projects — one row per brand / Instagram account
-- ---------------------------------------------------------------
create table projects (
  id                   uuid primary key default gen_random_uuid(),
  slug                 text not null unique,                      -- folder name: projects/<slug>/
  name                 text not null,                             -- brand / product name
  status               project_status not null default 'active',
  language             text not null default 'en',

  -- Settings · General — product content
  tagline              text,
  website_url          text,                                      -- website / CTA link
  default_cta          text,                                      -- default CTA line
  logo_path            text,                                      -- uploads/<slug>/brand/logo.(svg|png)
  visual_identity      jsonb not null default '{}'::jsonb,        -- {primary_color, secondary_color, font}
  default_theme_id     uuid references themes(id) on delete set null,
  voice_id             text,                                      -- ElevenLabs voice
  music                text,                                      -- file in projects/<slug>/music/

  -- Settings · Rules & instructions
  rules                text check (char_length(rules) <= 20000),  -- CLAUDE.md-style project rules
  instructions         jsonb not null default '{"common":"","draft":"","video":""}'::jsonb, -- ≤ 2000 chars each
  learned_enabled      boolean not null default false,            -- use "learned from reports" notes

  -- Automation
  approval_mode        approval_mode not null default 'manual',
  auto_upload          boolean not null default false,
  posting_times        jsonb not null default '["18:00"]'::jsonb, -- default daily slots (HH:MM)
  timezone             text not null default 'Asia/Kolkata',
  max_posts_per_day    integer not null default 1 check (max_posts_per_day between 1 and 25),
  scripts_per_run      integer not null default 3,
  renders_per_run      integer not null default 1,
  keep_local_video     boolean not null default false,

  -- Instagram connection (token encrypted by the app before insert)
  ig_user_id           text,
  ig_username          text,
  ig_token_ciphertext  text,
  ig_token_expires_at  timestamptz,
  ig_connected_at      timestamptz,

  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create trigger projects_updated_at before update on projects
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------
-- 3. media_files — the Collection: every uploaded image / clip / reference video
-- ---------------------------------------------------------------
create table media_files (
  id                   uuid primary key default gen_random_uuid(),
  project_id           uuid references projects(id) on delete cascade,  -- null = global (theme reference videos)
  kind                 media_kind not null,
  name                 text not null,
  storage_path         text,                                      -- uploads/<slug>/collection/<file>
  source_url           text,                                      -- for linked (not uploaded) reference videos
  mime_type            text,
  size_bytes           bigint,
  duration_s           numeric(8,2),
  width                integer,
  height               integer,
  created_at           timestamptz not null default now()
);
create index media_files_project_idx on media_files (project_id, created_at desc);
alter table themes add constraint themes_reference_media_fk
  foreign key (reference_media_id) references media_files(id) on delete set null;

-- ---------------------------------------------------------------
-- 4. knowledge_files — Settings · Knowledge base
-- ---------------------------------------------------------------
create table knowledge_files (
  id                   uuid primary key default gen_random_uuid(),
  project_id           uuid not null references projects(id) on delete cascade,
  name                 text not null,
  kind                 knowledge_kind not null,
  storage_path         text not null,                             -- uploads/<slug>/knowledge/<file>
  size_bytes           bigint,
  description          text,
  use_in_scripts       boolean not null default true,
  extracted_text       text,                                      -- filled by the agent after upload
  created_at           timestamptz not null default now()
);
create index knowledge_files_project_idx on knowledge_files (project_id);

-- ---------------------------------------------------------------
-- 5. learned_insights — "what worked", added from daily reports
-- ---------------------------------------------------------------
create table learned_insights (
  id                   uuid primary key default gen_random_uuid(),
  project_id           uuid not null references projects(id) on delete cascade,
  text                 text not null,
  source_report_date   date,
  enabled              boolean not null default true,
  created_at           timestamptz not null default now()
);
create index learned_insights_project_idx on learned_insights (project_id);

-- ---------------------------------------------------------------
-- 6. topics — one row per Reel, whole pipeline
-- ---------------------------------------------------------------
create table topics (
  id                   uuid primary key default gen_random_uuid(),
  project_id           uuid not null references projects(id) on delete cascade,

  -- input from the operator (Add topic / Bulk add / Edit)
  title                text not null,
  description          text,                                      -- read with the rules when writing the script
  priority             topic_priority not null default 'normal',
  publish_at           timestamptz,                               -- when to auto-post once the video exists; null = next default slot
  theme_id             uuid references themes(id) on delete set null, -- null = project default
  reference_media_id   uuid references media_files(id) on delete set null, -- reference video (pacing / structure)
  media_usage          media_usage not null default 'auto',       -- how attached media are used
  auto_upload          boolean,                                   -- per-topic override; null = project setting

  -- pipeline state
  status               topic_status not null default 'pending',
  status_reason        text,                                      -- error text when failed; note when rejected

  -- script
  script               jsonb,                                     -- {title, hook, scenes[{on_screen, narration, seconds, style}], caption, hashtags[], cta}
  script_version       integer not null default 0,
  script_history       jsonb not null default '[]'::jsonb,
  approved_at          timestamptz,
  approved_by          approved_by,

  -- reel
  composition_path     text,                                      -- projects/<slug>/work/<id>/composition.html
  video_local_path     text,
  video_storage_path   text,                                      -- reels/<slug>/<id>.mp4
  video_url            text,                                      -- public URL given to Instagram
  cover_url            text,
  duration_s           numeric(6,2),
  rendered_at          timestamptz,

  -- post
  caption_final        text,
  ig_container_id      text,
  ig_media_id          text,
  permalink            text,
  published_at         timestamptz,
  video_deleted_at     timestamptz,

  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index topics_project_status_idx on topics (project_id, status);
create index topics_status_publish_at_idx on topics (status, publish_at);
create index topics_published_at_idx on topics (published_at) where published_at is not null;
create unique index topics_ig_media_id_idx on topics (ig_media_id) where ig_media_id is not null;
create trigger topics_updated_at before update on topics
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------
-- 7. topic_media — which collection files a topic uses
-- ---------------------------------------------------------------
create table topic_media (
  topic_id             uuid not null references topics(id) on delete cascade,
  media_id             uuid not null references media_files(id) on delete cascade,
  position             integer not null default 0,
  primary key (topic_id, media_id)
);

-- ---------------------------------------------------------------
-- 8. topic_discussion — Claude ↔ operator thread (questions + per-scene comments)
-- ---------------------------------------------------------------
create table topic_discussion (
  id                   bigint generated always as identity primary key,
  topic_id             uuid not null references topics(id) on delete cascade,
  author               discussion_author not null,
  scene_index          integer,                                   -- null = topic-level; n = comment on scene n
  text                 text not null,
  resolved             boolean not null default false,
  created_at           timestamptz not null default now()
);
create index topic_discussion_topic_idx on topic_discussion (topic_id, created_at);

-- ---------------------------------------------------------------
-- 9. post_insights — one snapshot per post per fetch (24 h, then daily ≤ 7 d)
-- ---------------------------------------------------------------
create table post_insights (
  id                   bigint generated always as identity primary key,
  topic_id             uuid not null references topics(id) on delete cascade,
  captured_at          timestamptz not null default now(),
  views                integer,
  reach                integer,
  likes                integer,
  comments             integer,
  shares               integer,
  saves                integer,
  total_interactions   integer,
  avg_watch_time_s     numeric(8,2),
  total_watch_time_s   numeric(12,2),
  raw                  jsonb
);
create index post_insights_topic_captured_idx on post_insights (topic_id, captured_at desc);

-- ---------------------------------------------------------------
-- 10. post_comments — comments fetched daily while the video exists
-- ---------------------------------------------------------------
create table post_comments (
  id                   bigint generated always as identity primary key,
  topic_id             uuid not null references topics(id) on delete cascade,
  ig_comment_id        text not null unique,
  username             text,
  text                 text,
  commented_at         timestamptz,
  hidden               boolean not null default false,
  replied              boolean not null default false,
  suggested_reply      text,
  reply_text           text,
  fetched_at           timestamptz not null default now()
);
create index post_comments_topic_idx on post_comments (topic_id, commented_at desc);

-- ---------------------------------------------------------------
-- 11. run_logs — one row per hourly / daily / manual run
-- ---------------------------------------------------------------
create table run_logs (
  id                   bigint generated always as identity primary key,
  kind                 run_kind not null,
  status               run_status not null default 'running',
  started_at           timestamptz not null default now(),
  ended_at             timestamptz,
  summary              jsonb not null default '{}'::jsonb,        -- {scripts_written, reels_rendered, posts_published, insights_fetched, videos_deleted, errors[]}
  log_text             text,                                      -- step lines shown in the Logs page
  error                text
);
create index run_logs_started_idx on run_logs (started_at desc);

-- ---------------------------------------------------------------
-- Views used by the dashboard
-- ---------------------------------------------------------------
create view v_post_latest_insights as
select distinct on (topic_id)
  topic_id, captured_at, views, reach, likes, comments, shares, saves,
  total_interactions, avg_watch_time_s, total_watch_time_s
from post_insights
order by topic_id, captured_at desc;

create view v_topic_board as
select
  t.id, t.project_id, p.slug as project_slug, t.title, t.priority, t.publish_at,
  coalesce(t.auto_upload, p.auto_upload) as auto_upload_effective,
  coalesce(t.theme_id, p.default_theme_id) as theme_id_effective,
  t.status, t.status_reason, t.script_version, t.approved_at, t.approved_by,
  t.video_url, t.cover_url, t.duration_s, t.rendered_at,
  t.ig_media_id, t.permalink, t.published_at, t.video_deleted_at,
  (select count(*) from topic_discussion d where d.topic_id = t.id and not d.resolved) as open_questions,
  (select count(*) from topic_media m where m.topic_id = t.id) as media_count,
  i.views, i.reach, i.likes, i.comments, i.shares, i.saves, i.captured_at as insights_at,
  t.created_at, t.updated_at
from topics t
join projects p on p.id = t.project_id
left join v_post_latest_insights i on i.topic_id = t.id;

-- ---------------------------------------------------------------
-- Row Level Security (single operator; agent scripts use the service-role key)
-- ---------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['themes','projects','media_files','knowledge_files','learned_insights',
                           'topics','topic_media','topic_discussion','post_insights','post_comments','run_logs']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy "operator full access" on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- ---------------------------------------------------------------
-- Realtime: live board, discussion and run updates
-- ---------------------------------------------------------------
alter publication supabase_realtime add table topics;
alter publication supabase_realtime add table topic_discussion;
alter publication supabase_realtime add table run_logs;

-- ---------------------------------------------------------------
-- Storage buckets
-- ---------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('reels',   'reels',   true,  1073741824, array['video/mp4', 'image/jpeg', 'image/png']),
  ('uploads', 'uploads', false, 104857600,  null)
on conflict (id) do nothing;

create policy "public read reels" on storage.objects
  for select using (bucket_id = 'reels');
create policy "operator write reels" on storage.objects
  for all to authenticated using (bucket_id = 'reels') with check (bucket_id = 'reels');
create policy "operator rw uploads" on storage.objects
  for all to authenticated using (bucket_id = 'uploads') with check (bucket_id = 'uploads');
