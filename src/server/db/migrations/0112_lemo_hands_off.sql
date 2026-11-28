-- Lemo hands-off (owner 2026-11-28): a film made from now on starts its session by itself and is brought in when it is finished.
-- Earlier films keep their buttons (false). Adds one column and the switches of one new notification; no row of any video changes.
alter table lemo_films add column if not exists hands_off boolean not null default false;
update settings set value = value || '{"lemo_needs_you":{"in_app":true,"desktop":true,"webhook":false}}'::jsonb
 where key = 'notify.events' and not value ? 'lemo_needs_you';
