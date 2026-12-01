-- 3D films (Plan B): the render step's own time limit, and the switches of one new notification ("test pictures ready").
insert into settings (key, value, updated_by) values ('engine.film3d_render_timeout_s', '25200', 'system') on conflict (key) do nothing;
update settings set value = value || '{"look_review":{"in_app":true,"desktop":true,"webhook":false}}'::jsonb
 where key = 'notify.events' and not value ? 'look_review';
