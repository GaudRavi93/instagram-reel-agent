-- 0007 — Meta webhook inbox (E9): every Instagram webhook delivery (comments, messages) is stored here by
-- /api/instagram/webhook, then handled by `ima webhook:handle --event <id>` (spawned by the route).
-- The hourly cycle stays the safety net, so a missed delivery is caught by the next poll.

create table if not exists webhook_events (
  id            bigserial primary key,
  received_at   timestamptz not null default now(),
  object        text,            -- "instagram"
  field         text,            -- comments | messages | …
  entry_id      text,            -- the Instagram user id the event belongs to
  payload       jsonb not null,
  processed_at  timestamptz,
  result        text             -- short outcome / error
);
create index if not exists webhook_events_pending_idx on webhook_events (received_at) where processed_at is null;

alter table webhook_events enable row level security;
create policy "operators read webhook_events" on webhook_events for select to authenticated using (true);

notify pgrst, 'reload schema';
