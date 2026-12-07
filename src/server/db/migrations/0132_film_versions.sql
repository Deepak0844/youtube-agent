-- The same film in another language: a language version is its own film row, linked to the film it was made from.
-- source_video_id is that film; also is what the main film asked for (the other language and its channel); seed is the
-- snapshot of the main film's approved plan that a language version starts from. One version per language per film.
alter table films add column if not exists source_video_id uuid references videos (id) on delete set null;
alter table films add column if not exists also jsonb not null default '[]';
alter table films add column if not exists seed jsonb;
create unique index if not exists films_version_uq on films (source_video_id, (brief ->> 'lang')) where source_video_id is not null;
