-- Overnight drafting was removed (it made a removed video type). Its seeded settings go; the rest of the schedule is kept.
update settings set value = value - 'enabled' - 'hour' - 'max_drafts' - 'max_pending' - 'tracks' where key = 'scheduler';
delete from settings where key in ('targets.pause_n', 'targets.pause_fired');
