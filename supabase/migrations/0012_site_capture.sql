-- 0012 — live site capture settings per project (C16). Was .env-only; with several projects / users each brand
-- has its own app, pages and demo login. The password is stored encrypted with IG_TOKEN_KEY (app-side
-- AES-256-GCM, like Instagram tokens). Run in the Supabase SQL editor.
alter table projects add column if not exists site_url                 text;
alter table projects add column if not exists site_login_path          text not null default '/login';
alter table projects add column if not exists site_pages               text[] not null default '{/}';
alter table projects add column if not exists site_viewport            text not null default 'mobile';   -- mobile | desktop
alter table projects add column if not exists site_clip_seconds        integer not null default 6;
alter table projects add column if not exists site_auto_capture        boolean not null default true;
alter table projects add column if not exists site_email               text;
alter table projects add column if not exists site_password_ciphertext text;
comment on column projects.site_password_ciphertext is 'AES-256-GCM with IG_TOKEN_KEY; set from Settings → Live site capture, never shown again';
notify pgrst, 'reload schema';
