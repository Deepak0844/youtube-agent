-- "You build" lemo films (owner 2026-11-29): a video type, the owner's two approvals (script and one sample picture), and a 70 second length.
-- An approval keeps the fingerprint of the exact file the owner saw. Adds columns and widens one check; no row of any video changes.
alter table lemo_films add column if not exists video_type text not null default 'normal' check (video_type in ('normal', 'you_build'));
alter table lemo_films add column if not exists script_sha256 text;
alter table lemo_films add column if not exists script_approved jsonb;
alter table lemo_films add column if not exists script_approved_at timestamptz;
alter table lemo_films add column if not exists still_sha256 text;
alter table lemo_films add column if not exists still_approved_at timestamptz;
alter table lemo_films drop constraint if exists lemo_films_max_seconds_check;
alter table lemo_films add constraint lemo_films_max_seconds_check check (max_seconds in (60, 70, 90, 180));
