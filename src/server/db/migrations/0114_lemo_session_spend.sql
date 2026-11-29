-- What the app itself has seen a lemo film's Claude session use (US dollars, list price, in millionths) and which session that was.
-- The helper reads the cost from files the session can change or that can be cleaned away: the app keeps the highest figure.
alter table lemo_films add column if not exists session_id text;
alter table lemo_films add column if not exists session_usd_micro bigint not null default 0 check (session_usd_micro >= 0);
