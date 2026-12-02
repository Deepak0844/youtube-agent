-- A channel's watermark: the picture laid on every new film made for it. Typed text is kept as a picture too (drawn in
-- the browser). Table grants already cover new columns.
alter table youtube_channels
  add column if not exists watermark_kind   text check (watermark_kind in ('text', 'logo')),
  add column if not exists watermark_corner text check (watermark_corner in ('top-right', 'top-left', 'bottom-right', 'bottom-left')),
  add column if not exists watermark_text   text check (char_length(watermark_text) <= 40),
  add column if not exists watermark_png    bytea check (octet_length(watermark_png) <= 1048576);
alter table youtube_channels
  add constraint youtube_channels_watermark_whole check (num_nulls(watermark_kind, watermark_corner, watermark_text, watermark_png) in (0, 4));
