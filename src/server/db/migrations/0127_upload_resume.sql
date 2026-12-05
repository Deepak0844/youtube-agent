-- YouTube upload resume (spec 2026-12-05-youtube-upload-resume). Speed is counted from speed_from_bytes at speed_from_at
-- (reset whenever sending restarts after a wait); retry_until says until when an upload keeps trying after a drop.
-- continue_attempts: attempts that continued a saved YouTube session (no new videos.insert), left out of the quota count.
alter table uploads add column if not exists speed_from_bytes bigint;
alter table uploads add column if not exists speed_from_at timestamptz;
alter table uploads add column if not exists retry_until timestamptz;
alter table uploads add column if not exists continue_attempts integer not null default 0;
