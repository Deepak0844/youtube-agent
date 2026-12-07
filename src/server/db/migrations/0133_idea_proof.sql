-- Ideas backed by evidence. The channel type decides which idea rules apply; 'owner' choices are never overwritten.
-- idea_evidence holds public YouTube numbers and web links an idea cites: deleted after 30 days (YouTube's retention rule),
-- and the idea is then marked proof_expired.
alter table youtube_channels add column if not exists channel_type text not null default '' check (char_length(channel_type) <= 40);
alter table youtube_channels add column if not exists channel_type_by text not null default 'auto' check (channel_type_by in ('auto', 'owner'));
alter table youtube_channels add column if not exists yt_topics jsonb not null default '[]'::jsonb check (jsonb_typeof(yt_topics) = 'array');

alter table ideas add column if not exists tag text check (tag in ('feed', 'search', 'timely'));
alter table ideas add column if not exists proof_score integer check (proof_score between 0 and 100);
alter table ideas add column if not exists score_parts jsonb;
alter table ideas add column if not exists proof_expired boolean not null default false;

create table if not exists idea_evidence (
  idea_id    uuid not null references ideas (id) on delete cascade,
  n          integer not null,
  kind       text not null check (kind in ('video', 'web')),
  url        text not null check (url ~ '^https://' and char_length(url) <= 2000),
  title      text not null default '' check (char_length(title) <= 300),
  views      bigint,
  subs       bigint,
  age_days   integer,
  fetched_at timestamptz not null default now(),
  primary key (idea_id, n)
);
