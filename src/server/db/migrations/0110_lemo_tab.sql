-- Lemo tab (owner 2026-11-27): a `lemo` video is a film made by lemo-opuscar in a real Claude Code session on the owner's Mac.
-- Numbered 0110 because the owner's database already ran 0099-0109 from unmerged branches; this works on that one and on a fresh one.
-- Widens one check, adds one table, drops three leftover checks and five leftover settings. No row of any video changes.
alter table videos drop constraint if exists videos_kind_check;
alter table videos add constraint videos_kind_check check (kind in ('scene_kit', 'tsx', 'collage', 'ai', 'montage', 'lemo'));
alter table videos drop constraint if exists videos_lemo_check;
alter table videos drop constraint if exists videos_lemo_box_check;
alter table videos drop constraint if exists videos_skill_pack_check;
create table if not exists lemo_films (
  video_id uuid primary key references videos(id) on delete cascade,
  style text not null,
  shape text not null check (shape in ('tall', 'wide')),
  language text not null check (language in ('en', 'ta')),
  voice_provider text not null check (voice_provider in ('voicestudio', 'elevenlabs')),
  voice text not null,
  music text not null check (music in ('lemo', 'app')),
  model text not null check (model in ('claude-sonnet-5-5', 'claude-opus-5-5')),
  effort text not null check (effort in ('medium', 'high')),
  cap_inr integer not null default 300 check (cap_inr > 0),
  voice_micro_usd bigint not null default 0 check (voice_micro_usd >= 0),
  voice_token_hash bytea,
  film_sha256 text
);
insert into budgets (scope, cap_micro_usd) values ('video:lemo', 5000000) on conflict (scope) do nothing;
delete from settings where key in ('engine.lemo_enabled', 'engine.lemo_script_model', 'engine.lemo_model', 'engine.lemo_engine', 'engine.skill_cap_inr');
