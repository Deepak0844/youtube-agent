-- Owner decision 2026-12-06: only Mango films are made. Videos of any other kind (code scene, collage, AI, montage) are deleted
-- with the rows that block a delete (approvals restrict it, spend_intents and stage_runs have no cascade); every other per-video
-- table cascades or is set to null. A video of another kind that was ever uploaded makes this migration fail instead of deleting
-- upload history. Then the kind check narrows to mango, and what only the removed routes read goes: the code-scene fallback
-- marker, the channel default style, the old spend caps, the old model and media routes, the tracks switch and the Draft eval.
-- kind:ai media routes stay: the dormant AI video provider code reads them.
-- videos.style / caption_style and the content kinds stay (old rows keep their meaning). Append-only logs keep their rows.
do $$
begin
  if exists (select 1 from uploads u join videos v on v.id = u.video_id where v.kind <> 'mango') then
    raise exception 'a video that is not a Mango film has an upload row; refusing to delete it';
  end if;
end $$;

create temporary table gone_videos on commit drop as
  select id from videos where kind <> 'mango';

delete from spend_intents where stage_run_id in (select id from stage_runs where video_id in (select id from gone_videos));
update stage_runs set retry_of = null where video_id in (select id from gone_videos);
delete from stage_runs where video_id in (select id from gone_videos);
delete from approvals where video_id in (select id from gone_videos);
delete from notifications where video_id in (select id from gone_videos);
delete from videos where id in (select id from gone_videos);

alter table videos drop constraint if exists videos_kind_check;
alter table videos add constraint videos_kind_check check (kind in ('mango'));
alter table videos drop column if exists kind_origin;
alter table youtube_channels drop column if exists default_style;

delete from budgets where scope in ('video:tsx', 'video:collage', 'draft_run', 'eval');
delete from llm_routes where stage in ('outline', 'draft', 'build_scene_kit', 'build_tsx', 'review_frames');
update settings set value = value - 'outline' - 'draft' - 'build_scene_kit' - 'build_tsx' - 'review_frames'
  where key = 'ai.previous_routes' and jsonb_typeof(value) = 'object';
delete from settings where key = 'tracks.enabled';
delete from media_routes where scope in ('kind:tsx', 'kind:collage');

drop table if exists llm_eval_runs;
alter table llm_models drop constraint if exists llm_models_draft_mode_check;
alter table llm_models drop column if exists draft_mode;
