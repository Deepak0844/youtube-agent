-- Posting times: the owner's niche search words and the last ranked time blocks (totals only, no video or channel data).
insert into settings (key, value, updated_by) values
  ('posting.search_words', '[]', 'system'),
  ('posting.times', 'null', 'system')
on conflict (key) do nothing;
