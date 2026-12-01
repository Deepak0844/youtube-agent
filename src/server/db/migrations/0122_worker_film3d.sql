-- One row: whether the worker last saw that this computer can draw 3D films (the Mac render helper with Blender). The web
-- app cannot reach the helper and does not hold its token, so the New video form reads this instead.
create table if not exists worker_film3d (
  id boolean primary key default true check (id),
  problem text,
  at timestamptz not null
);
revoke delete, truncate on worker_film3d from ytstudio_app;
