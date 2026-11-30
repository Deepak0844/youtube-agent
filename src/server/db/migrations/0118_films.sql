-- A Mango film made from the app: its progress and its money (plan 2026-11-30 Part 2B). Only the New video form makes a
-- row, and only a video with a row is ever worked on: films made earlier by the terminal command have none.
-- live_usd is what a run has used so far; it stays above state.spentUsd only when a run ended without saving (a crash).
create table if not exists films (
  video_id uuid primary key references videos (id) on delete cascade,
  brief jsonb not null,
  state jsonb not null,
  request_id uuid not null unique,
  limit_inr int not null check (limit_inr between 50 and 5000),
  live_usd numeric not null default 0 check (live_usd >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- The rupee limit new films get (registry: src/server/core/settings-registry.ts). Reseeding never overwrites an edit.
insert into settings (key, value, updated_by) values ('film.stop_inr', '400', 'system')
on conflict (key) do nothing;
