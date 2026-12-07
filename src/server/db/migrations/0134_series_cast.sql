-- A 2D series keeps one genre, and (from Part 1) one set of film settings and one saved cast.
alter table series add column if not exists genre text check (genre is null or genre in ('horror', 'mystery', 'folk', 'comedy', 'drama'));
alter table series add column if not exists locked jsonb check (locked is null or jsonb_typeof(locked) = 'object');
alter table series add column if not exists cast_saved_at timestamptz;
alter table series add column if not exists cast_problem text check (cast_problem is null or char_length(cast_problem) <= 500);
