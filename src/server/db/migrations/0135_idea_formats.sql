-- Idea formats. extra holds what only some formats carry (riddle answer, story theme, series part list); it is untrusted text,
-- cleaned before it is stored. series_id is the series a series idea was turned into.
alter table ideas add column if not exists format text not null default 'explainer' check (format in ('explainer', 'riddle', 'story', 'series'));
alter table ideas add column if not exists extra jsonb not null default '{}'::jsonb check (jsonb_typeof(extra) = 'object');
alter table ideas add column if not exists series_id uuid references series (id) on delete set null;
