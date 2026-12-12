-- Family Wish List — Web Push subscriptions
--
-- Run this once in the Supabase SQL editor, after 0014_wish_needed_by.sql.
-- It creates one table and changes nothing that exists.
--
-- One row per browser that asked for notifications. `endpoint` is unique
-- because a browser has exactly one, and whoever is signed in on that browser
-- now owns the row: every app load re-sends the subscription and the upsert
-- moves `user_id` to the current caller, so a shared device cannot go on
-- receiving a previous account's pushes. docs/decisions/push-notifications.md
--
-- `locale` is the language this browser reads in, so a push is worded the way
-- the bell would be on that device.
--
-- Deliberately no policies, exactly as everywhere else. See 0001_init.sql.

begin;

create table if not exists push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references app_users (id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  locale     text not null default 'sk' check (locale in ('sk', 'en')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_id_idx
  on push_subscriptions (user_id);

alter table push_subscriptions enable row level security;

commit;
