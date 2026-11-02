-- 0004 — Collection descriptions (B8): one line per media file that Claude reads in the script brief
-- to pick the right image / clip for a scene. Run in the Supabase SQL editor.
alter table media_files add column if not exists description text;
comment on column media_files.description is 'What this file shows — read by the script-writer to attach media per scene';
notify pgrst, 'reload schema';
