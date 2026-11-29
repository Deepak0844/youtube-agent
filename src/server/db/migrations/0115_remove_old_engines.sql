-- The old engines and the Lemo terminal tab are removed (owner 2026-11-29). This drops what only they read: two tables, the
-- Montage and Clip Factory columns of videos, two spend-cap templates and one notification switch. No other row changes.
drop table if exists lemo_films;
drop table if exists video_characters;
alter table videos drop constraint if exists videos_clip_marker_check;
alter table videos drop constraint if exists videos_clip_source_check;
alter table videos drop column if exists clip_of;
alter table videos drop column if exists clip_batch;
alter table videos drop column if exists clip_id;
alter table videos drop column if exists clip_start_ms;
alter table videos drop column if exists clip_end_ms;
alter table videos drop column if exists grade;
delete from budgets where scope in ('video:montage', 'video:ai');
update settings set value = value - 'lemo_needs_you' where key = 'notify.events' and value ? 'lemo_needs_you';
