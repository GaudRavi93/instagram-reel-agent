-- 0009 — live comment tags: the Published popup subscribes to post_comments so a webhook-driven reply / DM
-- shows up the moment the agent records it (no reload). Run in the Supabase SQL editor.
alter publication supabase_realtime add table post_comments;
