-- 0003_themes.sql — Phase 3 (production)
-- · themes.template  : which code template (agent/themes/<folder>) a theme renders with; the prompt styles it
-- · themes.pending   : true while a "new theme from video" is waiting for the agent to analyse the reference
-- · themes.updated_at trigger already exists (0001)
-- · media_files.analysis : reference-video analysis (pacing stats, transcript, key frames) written by `ima theme:analyze`
-- Safe to run after 0002_ops.sql.

alter table themes
  add column if not exists template text not null default 'bold-type',
  add column if not exists pending  boolean not null default false;

update themes set template = case name
  when 'Bold Type'     then 'bold-type'
  when 'Clean Minimal' then 'clean-minimal'
  when 'Neon Night'    then 'neon-night'
  when 'Paper Notes'   then 'paper-notes'
  else template end
where is_builtin;

alter table media_files
  add column if not exists analysis jsonb;

-- themes are global and edited from the dashboard: keep realtime so the Themes page updates when the agent finishes an analysis
alter publication supabase_realtime add table themes;
