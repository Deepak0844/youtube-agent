-- The film's subject model, picked by the owner on the script step (Anything in 3D, kit 2). Written only by the app.
alter table films add column if not exists subject jsonb;
