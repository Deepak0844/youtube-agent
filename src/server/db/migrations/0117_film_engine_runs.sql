-- A third kind of engine run: the video engine's film run (lemo engine plan, Part 2). Widens one check. Safe to run twice.
alter table engine_runs drop constraint if exists engine_runs_kind_check;
alter table engine_runs add constraint engine_runs_kind_check check (kind in ('research', 'build', 'film'));
