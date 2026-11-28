-- Lemo films (owner 2026-11-28): how long a film may be, chosen on the form, because longer films cost more. Earlier films were asked for 3 minutes.
alter table lemo_films add column if not exists max_seconds integer not null default 180 check (max_seconds in (60, 90, 180));
