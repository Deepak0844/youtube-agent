-- General trend lists (Hacker News, Wikipedia) are not about any one channel: each channel now opts in. Off by default.
alter table youtube_channels add column if not exists use_trends boolean not null default false;
-- One-off: drop waiting competitor suggestions that the tightened score rule (2 shared words and a recent upload) would refuse.
delete from research_candidates where status = 'suggested' and (reason like 'topic overlap 1 word%' or reason like '%; 0 upload(s) in 90 days%');
