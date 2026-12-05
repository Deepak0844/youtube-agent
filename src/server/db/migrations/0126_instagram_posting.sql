-- Posting Shorts to Instagram as Reels (spec 2026-12-05-instagram-auto-post). Login keys and the Meta app secret live only
-- in the vault: these tables hold vault entry names, never secrets. Table grants come from the default privileges (0004).

-- The owner's Meta developer app. At most one row. ig_app_id: the separate Instagram app id Meta shows for Instagram login.
create table if not exists meta_apps (
  id uuid primary key default gen_random_uuid(),
  one_row boolean not null default true unique check (one_row),
  app_id text not null check (app_id ~ '^[0-9]{10,20}$'),
  ig_app_id text check (ig_app_id ~ '^[0-9]{10,20}$'),
  updated_at timestamptz not null default now()
);

-- A connected Instagram account. way: facebook = linked to a Facebook Page (file sent from this computer);
-- instagram = Instagram login (Instagram fetches the file from a short-lived public link).
create table if not exists instagram_accounts (
  id uuid primary key default gen_random_uuid(),
  ig_user_id text not null unique,
  username text not null,
  way text not null check (way in ('facebook', 'instagram')),
  page_id text,
  token_secret_name text not null,
  token_expires_at timestamptz not null,
  status text not null default 'ok' check (status in ('ok', 'reconnect', 'disconnected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One Reel post, now or scheduled. Every post is public on Instagram; only the owner's click or saved schedule makes a row.
-- publish_sent_at is set BEFORE the publish call: a row with it and no media_id is never retried (check_instagram).
create table if not exists instagram_posts (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references videos (id) on delete cascade,
  account_id uuid not null references instagram_accounts (id),
  due_at timestamptz not null,
  kind text not null check (kind in ('now', 'scheduled')),
  state text not null check (state in ('scheduled', 'posting', 'posted', 'failed', 'missed', 'blocked', 'cancelled', 'check_instagram')),
  file_sha256 text not null,
  caption text not null,
  cover_path text, -- storage-relative JPEG the owner made on the tab; null = Instagram's first frame
  container_id text,
  publish_sent_at timestamptz,
  media_id text,
  permalink text,
  reason text,
  attempt_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One video can be waiting or posting to one account only once at a time.
create unique index if not exists instagram_posts_one_live on instagram_posts (video_id, account_id) where state in ('scheduled', 'posting');
create index if not exists instagram_posts_due on instagram_posts (due_at) where state = 'scheduled';
