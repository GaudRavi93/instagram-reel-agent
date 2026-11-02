-- 0011 — multi-user (A4b). Until now every table trusted any signed-in user ("operator full access").
-- From here on:
--   • projects (and everything under them) belong to the user who created them (projects.owner_id)
--   • themes: the 4 built-ins are shared; custom themes belong to their creator
--   • admins (table app_admins) see everything, the Logs page, the cycle interval and the webhook inbox
--   • everyone can still see whether a cycle is running (view run_log_status, no log text)
--   • storage: a user may only touch files under their own project folders (<slug>/…) or themes/…
-- The agent and the webhook route use the service-role key and are not affected.
-- Existing rows are assigned to the FIRST user that signed up (you), who also becomes the first admin.
-- Run in the Supabase SQL editor.

-- ---------------------------------------------------------------- owners
alter table projects add column if not exists owner_id uuid references auth.users(id) on delete cascade;
update projects set owner_id = (select id from auth.users order by created_at limit 1) where owner_id is null;
alter table projects alter column owner_id set default auth.uid();
alter table projects alter column owner_id set not null;
create index if not exists projects_owner_idx on projects (owner_id);

alter table themes add column if not exists owner_id uuid references auth.users(id) on delete cascade default auth.uid();
update themes set owner_id = null where is_builtin;
update themes set owner_id = (select id from auth.users order by created_at limit 1) where owner_id is null and not is_builtin;

-- media without a project (theme reference videos) need an owner too
alter table media_files add column if not exists owner_id uuid references auth.users(id) on delete cascade default auth.uid();
update media_files set owner_id = (select id from auth.users order by created_at limit 1) where owner_id is null;

-- ---------------------------------------------------------------- admins
create table if not exists app_admins (
  email     text primary key,
  added_at  timestamptz not null default now()
);
insert into app_admins (email) select email from auth.users where email is not null order by created_at limit 1 on conflict do nothing;
alter table app_admins enable row level security;
drop policy if exists "see own admin row" on app_admins;
create policy "see own admin row" on app_admins for select to authenticated using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_admins where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
$$;
create or replace function public.owns_project(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from projects where id = pid and owner_id = auth.uid())
$$;
create or replace function public.owns_topic(tid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from topics t join projects p on p.id = t.project_id where t.id = tid and p.owner_id = auth.uid())
$$;
grant execute on function public.is_admin(), public.owns_project(uuid), public.owns_topic(uuid) to authenticated;

-- ---------------------------------------------------------------- drop the single-operator policies
do $$
declare t text;
begin
  foreach t in array array['themes','projects','media_files','knowledge_files','learned_insights','topics','topic_media',
                           'topic_discussion','post_insights','post_comments','run_logs','run_requests','daily_reports']
  loop
    execute format('drop policy if exists "operator full access" on %I', t);
  end loop;
end $$;
drop policy if exists "operators read webhook_events" on webhook_events;
drop policy if exists "operators read app_settings"   on app_settings;
drop policy if exists "operators write app_settings"  on app_settings;
drop policy if exists "operators update app_settings" on app_settings;

-- ---------------------------------------------------------------- owner-scoped policies
create policy "own projects" on projects for all to authenticated
  using (owner_id = auth.uid() or is_admin()) with check (owner_id = auth.uid() or is_admin());

create policy "own project rows" on topics for all to authenticated
  using (owns_project(project_id) or is_admin()) with check (owns_project(project_id) or is_admin());
create policy "own project rows" on knowledge_files for all to authenticated
  using (owns_project(project_id) or is_admin()) with check (owns_project(project_id) or is_admin());
create policy "own project rows" on learned_insights for all to authenticated
  using (owns_project(project_id) or is_admin()) with check (owns_project(project_id) or is_admin());
create policy "own project rows" on daily_reports for all to authenticated
  using (owns_project(project_id) or is_admin()) with check (owns_project(project_id) or is_admin());
create policy "own media" on media_files for all to authenticated
  using (owner_id = auth.uid() or owns_project(project_id) or is_admin())
  with check (owner_id = auth.uid() or owns_project(project_id) or is_admin());

create policy "own topic rows" on topic_media for all to authenticated
  using (owns_topic(topic_id) or is_admin()) with check (owns_topic(topic_id) or is_admin());
create policy "own topic rows" on topic_discussion for all to authenticated
  using (owns_topic(topic_id) or is_admin()) with check (owns_topic(topic_id) or is_admin());
create policy "own topic rows" on post_insights for all to authenticated
  using (owns_topic(topic_id) or is_admin()) with check (owns_topic(topic_id) or is_admin());
create policy "own topic rows" on post_comments for all to authenticated
  using (owns_topic(topic_id) or is_admin()) with check (owns_topic(topic_id) or is_admin());

create policy "builtin or own themes" on themes for select to authenticated using (is_builtin or owner_id = auth.uid() or is_admin());
create policy "create own themes"     on themes for insert to authenticated with check (owner_id = auth.uid() or is_admin());
create policy "edit own themes"       on themes for update to authenticated using (owner_id = auth.uid() or is_admin()) with check (owner_id = auth.uid() or is_admin());
create policy "delete own themes"     on themes for delete to authenticated using (owner_id = auth.uid() or is_admin());

-- run requests: anyone may ask for a run of their own project; project-wide (null) requests are admin-only
create policy "see own run requests"  on run_requests for select to authenticated using (is_admin() or owns_project(project_id));
create policy "queue own run"         on run_requests for insert to authenticated with check (is_admin() or owns_project(project_id));
create policy "admin edits requests"  on run_requests for update to authenticated using (is_admin()) with check (is_admin());
create policy "admin deletes requests" on run_requests for delete to authenticated using (is_admin());

-- operational tables: admins only (the agent writes them with the service key)
create policy "admin run_logs"       on run_logs       for all to authenticated using (is_admin()) with check (is_admin());
create policy "admin app_settings"   on app_settings   for all to authenticated using (is_admin()) with check (is_admin());
create policy "admin webhook_events" on webhook_events for all to authenticated using (is_admin()) with check (is_admin());

-- everyone may know whether a cycle is running (no log text, no summaries)
create or replace view run_log_status as
  select id, kind, status, started_at, ended_at from run_logs;
grant select on run_log_status to authenticated;

-- the two board views must respect RLS (they used to run with the owner's rights and would leak across users)
alter view v_topic_board set (security_invoker = true);
alter view v_post_latest_insights set (security_invoker = true);

-- ---------------------------------------------------------------- storage
drop policy if exists "operator write reels" on storage.objects;
drop policy if exists "operator rw uploads"  on storage.objects;
create policy "own folders in uploads" on storage.objects for all to authenticated
  using (
    bucket_id = 'uploads' and (
      is_admin()
      or (storage.foldername(name))[1] = 'themes'
      or exists (select 1 from projects p where p.slug = (storage.foldername(name))[1] and p.owner_id = auth.uid())
    )
  )
  with check (
    bucket_id = 'uploads' and (
      is_admin()
      or (storage.foldername(name))[1] = 'themes'
      or exists (select 1 from projects p where p.slug = (storage.foldername(name))[1] and p.owner_id = auth.uid())
    )
  );
create policy "own folders in reels" on storage.objects for all to authenticated
  using (bucket_id = 'reels' and (is_admin() or exists (select 1 from projects p where p.slug = (storage.foldername(name))[1] and p.owner_id = auth.uid())))
  with check (bucket_id = 'reels' and (is_admin() or exists (select 1 from projects p where p.slug = (storage.foldername(name))[1] and p.owner_id = auth.uid())));

notify pgrst, 'reload schema';
