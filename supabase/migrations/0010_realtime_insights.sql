-- 0010 — live Report page: post_insights joins the Realtime publication so a new snapshot (daily run or the
-- Report page's "Refresh now") updates the numbers without a reload. Run in the Supabase SQL editor.
alter publication supabase_realtime add table post_insights;
