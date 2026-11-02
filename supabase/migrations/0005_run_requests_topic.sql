-- 0005 — per-topic "Run now": a run request may name one topic; the run then handles only that topic
-- (writes its script when pending, renders it when approved). Run in the Supabase SQL editor.
alter table run_requests add column if not exists topic_id uuid references topics (id) on delete cascade;
create index if not exists run_requests_open_idx on run_requests (kind) where consumed_at is null;
notify pgrst, 'reload schema';
