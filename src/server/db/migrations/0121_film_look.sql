-- 3D films (Plan B): the test pictures are a step the owner approves before the long render. Widens two check constraints
-- with the gate `look` and the content kind `look_frames`; no rows change and no right is granted or revoked.
alter table approvals drop constraint if exists approvals_gate_check;
alter table approvals add constraint approvals_gate_check
  check (gate in ('outline','script','look','cost','chapter','video','thumbnail','evidence','publish','comment_reply','allow_public','live_title'));
alter table video_content drop constraint if exists video_content_kind_check;
alter table video_content add constraint video_content_kind_check
  check (kind in ('script', 'beats', 'evidence', 'cost_plan', 'video', 'metadata', 'titles', 'narration', 'captions', 'scenes', 'tsx', 'frame_review', 'outline', 'thumbnail', 'clips', 'clip_batch', 'chapter_scene', 'footage', 'look_frames'));
