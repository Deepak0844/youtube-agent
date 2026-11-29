-- The engine is now called mango in the app (owner 2026-11-30): the video kind and its spend-cap template. Safe to run twice.
alter table videos drop constraint if exists videos_kind_check;
update videos set kind = 'mango' where kind = 'lemo';
alter table videos add constraint videos_kind_check check (kind in ('scene_kit', 'tsx', 'collage', 'ai', 'montage', 'mango'));
update budgets set scope = 'video:mango' where scope = 'video:lemo' and not exists (select 1 from budgets where scope = 'video:mango');
delete from budgets where scope = 'video:lemo';
