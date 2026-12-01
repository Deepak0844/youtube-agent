-- Overnight drafting was removed, so its notification can never be sent. Its saved switches go; past notices are kept.
update settings set value = value - 'drafting_paused' where key = 'notify.events' and value ? 'drafting_paused';
