-- 0002_ops.sql — operability additions from the 2026-10-28 plan review
-- · run_requests  : dashboard "Run at next tick" (the dashboard cannot start a Claude Desktop task)
-- · daily_reports : daily report stored in the DB so the Report page works off the Mac
-- · banned_words  : per-project list checked by the script validator
-- · reels bucket  : 200 MB / file (free tier is 1 GB storage total)
-- Safe to run after 0001_init.sql.

-- ---------------------------------------------------------------
-- projects.banned_words
-- ---------------------------------------------------------------
alter table projects
  add column if not exists banned_words text[] not null default '{}';

-- ---------------------------------------------------------------
-- run_requests — "Run at next tick"
-- ---------------------------------------------------------------
create type request_kind as enum ('hourly', 'daily');

create table run_requests (
  id                   bigint generated always as identity primary key,
  kind                 request_kind not null default 'hourly',
  project_id           uuid references projects (id) on delete cascade,   -- null = all projects
  requested_at         timestamptz not null default now(),
  consumed_by_run_id   bigint references run_logs (id) on delete set null,
  consumed_at          timestamptz
);
create index run_requests_open_idx on run_requests (kind) where consumed_at is null;

-- ---------------------------------------------------------------
-- daily_reports — one Markdown report per project per day
-- ---------------------------------------------------------------
create table daily_reports (
  id                   bigint generated always as identity primary key,
  project_id           uuid not null references projects (id) on delete cascade,
  report_date          date not null,
  body_md              text not null,
  summary              jsonb not null default '{}'::jsonb,   -- {new_posts, views_24h, expired, what_worked[]}
  created_at           timestamptz not null default now(),
  unique (project_id, report_date)
);
create index daily_reports_project_date_idx on daily_reports (project_id, report_date desc);

-- ---------------------------------------------------------------
-- RLS (same single-operator policy as 0001)
-- ---------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['run_requests', 'daily_reports']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy "operator full access" on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- ---------------------------------------------------------------
-- Realtime: Logs page sees a request get consumed
-- ---------------------------------------------------------------
alter publication supabase_realtime add table run_requests;

-- ---------------------------------------------------------------
-- Storage: reels bucket limit 1 GB → 200 MB per file
-- ---------------------------------------------------------------
update storage.buckets set file_size_limit = 209715200 where id = 'reels';
