-- 0006 — per-post comment automation (E8 / B2f): each Reel carries its own auto-reply settings
-- (reply publicly, or send a DM — optionally only after the commenter follows the account).
-- post_comments records what the agent did with each comment. Run in the Supabase SQL editor.

alter table topics add column if not exists comment_automation jsonb not null default '{}'::jsonb;
comment on column topics.comment_automation is
  '{enabled, mode: reply|dm, reply_text, dm_text, dm_public_reply, require_follow, follow_text} — set in the Publish popup; {} = off';

alter table post_comments add column if not exists ig_user_id  text;         -- commenter id as the comments API returns it
alter table post_comments add column if not exists auto_action text;         -- reply | dm | follow_gate | skipped | failed
alter table post_comments add column if not exists auto_at     timestamptz;
alter table post_comments add column if not exists dm_status   text;         -- sent | follow_pending | failed
alter table post_comments add column if not exists dm_igsid    text;         -- messaging-scoped id once a conversation exists
alter table post_comments add column if not exists auto_error  text;
create index if not exists post_comments_auto_idx on post_comments (topic_id) where auto_action is null;
create index if not exists post_comments_follow_pending_idx on post_comments (auto_at) where dm_status = 'follow_pending';

notify pgrst, 'reload schema';
