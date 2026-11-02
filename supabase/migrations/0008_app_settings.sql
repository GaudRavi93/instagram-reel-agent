-- 0008 — app-wide settings (G1b): the agent cycle interval is chosen in the dashboard (Logs page).
-- The launchd job ticks every 5 minutes; each tick asks `ima run:due` whether the interval has elapsed
-- (or "Run now" was pressed) before starting a Claude Code cycle. Run in the Supabase SQL editor.

create table if not exists app_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);
insert into app_settings (key, value) values ('cycle_interval_min', '60'::jsonb) on conflict (key) do nothing;

alter table app_settings enable row level security;
create policy "operators read app_settings"   on app_settings for select to authenticated using (true);
create policy "operators write app_settings"  on app_settings for insert to authenticated with check (true);
create policy "operators update app_settings" on app_settings for update to authenticated using (true) with check (true);

notify pgrst, 'reload schema';
